/**
 * controllers/executorController.ts
 *
 * Runs untrusted, user-submitted code in a throwaway Docker container.
 * This is the trust boundary of the application: everything here assumes the code being
 * run is hostile.
 *
 * Two properties do the heavy lifting:
 *
 *  1. Code never touches a host shell. spawn() is called with an argv ARRAY and no
 *     `shell: true`, so the source is a single argv element that the kernel hands to
 *     execve verbatim. There is nothing for a `;` or `$(...)` to escape out of. For the
 *     compiled languages the source travels in an environment variable instead, which the
 *     Docker daemon sets directly, and is dereferenced quoted ("$CODE") inside the guest.
 *
 *  2. The container is named, so it can be killed. The previous version called
 *     child.kill(), which sends SIGTERM to the `docker run` CLI, which forwards it to the
 *     container's PID 1 — where an unhandled SIGTERM is silently discarded by the kernel,
 *     because PID 1 does not get default signal dispositions. A `while(true){}` therefore
 *     survived the "timeout" and kept burning CPU forever, with no handle left to kill it.
 *     Now every run gets a UUID name and the timeout path issues `docker rm -f <name>`.
 */

import { Response } from 'express';
import { spawn } from 'child_process';
import { randomUUID } from 'crypto';
import { AuthRequest } from '../middlewares/authMiddleware';
import { env } from '../config/env';

const EXECUTION_TIMEOUT_MS = 10_000;

/** Bounded so a large paste cannot hit the OS argv/env size limit as an opaque E2BIG. */
const MAX_CODE_CHARS = 64 * 1024;
const MAX_INPUT_CHARS = 16 * 1024;

/** A program that prints forever would otherwise buffer into this process's heap. */
const MAX_OUTPUT_CHARS = 256 * 1024;

interface LanguageSpec {
  image: string;
  /** Per-language, because a JVM cannot start in the 64m that suits `node -e`. */
  memory: string;
  env: string[];
  cmd: string[];
}

/**
 * Derive the public class name from the source so the file can be named to match, which
 * javac requires. Falls back to Main.
 *
 * The previous version piped through awk with `|| echo 'Main'`, but awk exits 0 on empty
 * input, so the fallback never fired and CLASS_NAME came out empty — producing a file
 * literally called ".java" and an unexplained compile error.
 */
const JAVA_SCRIPT = [
  `CLASS_NAME=$(printf '%s' "$CODE" | grep -m1 -oE '(class|interface|enum)[[:space:]]+[A-Za-z_][A-Za-z0-9_]*' | awk '{print $2}')`,
  `[ -z "$CLASS_NAME" ] && CLASS_NAME=Main`,
  `printf '%s' "$CODE" > "$CLASS_NAME.java"`,
  `javac "$CLASS_NAME.java" && java "$CLASS_NAME"`
].join('; ');

const CPP_SCRIPT = `printf '%s' "$CODE" > main.cpp && g++ main.cpp -o main && ./main`;

const buildSpec = (language: string, code: string): LanguageSpec | null => {
  switch (language) {
    case 'javascript':
      return { image: 'node:18-alpine', memory: '128m', env: [], cmd: ['node', '-e', code] };
    case 'python':
      return { image: 'python:3-alpine', memory: '128m', env: [], cmd: ['python3', '-c', code] };
    case 'text':
      return { image: 'busybox', memory: '32m', env: [], cmd: ['echo', code] };
    case 'java':
      // 320m because javac + a JVM reliably OOMs under the 64m the old code applied to
      // every language uniformly. Temurin 17 is cgroup-aware and sizes its heap from this.
      return {
        image: 'eclipse-temurin:17-jdk-alpine',
        memory: '320m',
        env: [`CODE=${code}`],
        cmd: ['sh', '-c', JAVA_SCRIPT]
      };
    case 'c++':
      return {
        image: 'frolvlad/alpine-gxx',
        memory: '256m',
        env: [`CODE=${code}`],
        cmd: ['sh', '-c', CPP_SCRIPT]
      };
    default:
      return null;
  }
};

/**
 * In-process admission control. Each container reserves up to 320MB, so an unbounded
 * number of them will page a 1GB instance to death — previously any burst of requests
 * could do that, since nothing counted in-flight executions.
 *
 * Same single-process caveat as the rate limiter: correct at `instances: 1`, needs a
 * shared queue (or a dedicated execution service) before this scales out.
 */
let activeExecutions = 0;

export const executeCode = async (req: AuthRequest, res: Response): Promise<void> => {
  const { code, language, input } = req.body;

  // Type-check before calling string methods. `language` used to go straight into
  // .toLowerCase(), so a non-string turned into an unhandled TypeError.
  if (typeof code !== 'string' || typeof language !== 'string') {
    res.status(400).json({ error: 'Code and language are required, and both must be strings.' });
    return;
  }
  if (code.length === 0) {
    res.status(400).json({ error: 'Code is required.' });
    return;
  }
  if (code.length > MAX_CODE_CHARS) {
    res.status(413).json({ error: `Code exceeds the ${MAX_CODE_CHARS / 1024}KB limit.` });
    return;
  }
  if (input !== undefined && typeof input !== 'string') {
    res.status(400).json({ error: 'Input must be a string.' });
    return;
  }
  if (typeof input === 'string' && input.length > MAX_INPUT_CHARS) {
    res.status(413).json({ error: `Input exceeds the ${MAX_INPUT_CHARS / 1024}KB limit.` });
    return;
  }

  const spec = buildSpec(language.toLowerCase(), code);
  if (!spec) {
    res.status(400).json({ error: `Unsupported language: ${language}` });
    return;
  }

  if (activeExecutions >= env.maxConcurrentExecutions) {
    res.setHeader('Retry-After', '5');
    res.status(503).json({
      error: 'The execution engine is at capacity. Please retry in a few seconds.'
    });
    return;
  }

  activeExecutions += 1;

  const containerName = `collabryx-exec-${randomUUID()}`;
  const startTime = Date.now();

  const dockerArgs = [
    'run',
    '-i',
    '--rm',
    '--name', containerName,

    // --- resource limits: bound what a single run can consume ---
    `--memory=${spec.memory}`,
    '--memory-swap', spec.memory,  // equal to --memory => swap disabled, so the cap is real
    '--cpus=0.5',
    '--pids-limit=64',
    '--ulimit', 'fsize=33554432:33554432', // 32MB max file, blocks disk-filling writes

    // --- isolation ---
    '--network=none',                     // no exfiltration, no callbacks, no pulling tools
    '--cap-drop=ALL',                     // none of these languages need any capability
    '--security-opt=no-new-privileges',   // block setuid escalation inside the guest

    // Read-only root filesystem, with a small writable tmpfs for javac/g++ output.
    // `exec` is required on the tmpfs because the C++ path runs the binary it just built.
    '--read-only',
    '--tmpfs', '/tmp:rw,exec,size=32m',
    '--workdir', '/tmp'
  ];

  for (const envVar of spec.env) {
    dockerArgs.push('--env', envVar);
  }

  dockerArgs.push(spec.image, ...spec.cmd);

  let stdout = '';
  let stderr = '';
  let truncated = false;
  let settled = false;
  let released = false;

  const release = () => {
    if (released) return;
    released = true;
    activeExecutions -= 1;
  };

  /**
   * Actually destroy the container. `docker rm -f` goes to the daemon, which owns the
   * container's lifetime — unlike signalling the CLI, this does not depend on the guest
   * process cooperating with a signal.
   */
  const forceRemoveContainer = () => {
    const killer = spawn(env.dockerPath, ['rm', '-f', containerName], { stdio: 'ignore' });
    // The container may already be gone; that is a success, not an error worth logging.
    killer.on('error', () => undefined);
  };

  const child = spawn(env.dockerPath, dockerArgs);

  const timeout = setTimeout(() => {
    forceRemoveContainer();
    child.kill('SIGKILL'); // reap the CLI too, so 'close' fires and we release the slot

    if (settled) return;
    settled = true;
    release();
    res.status(400).json({
      error: `Execution timed out (${EXECUTION_TIMEOUT_MS / 1000}s limit exceeded)`,
      executionTime: Date.now() - startTime,
      output: stdout
    });
  }, EXECUTION_TIMEOUT_MS);

  // Docker itself failed to launch (not installed, socket permissions, daemon down).
  child.on('error', (err: Error) => {
    clearTimeout(timeout);
    forceRemoveContainer();
    if (settled) return;
    settled = true;
    release();
    console.error('Docker spawn error:', err);
    res.status(500).json({
      error:
        'Execution engine unavailable: the server could not start a Docker container. ' +
        'Check that Docker is running and the backend user is in the docker group.',
      details: err.message
    });
  });

  /**
   * Writing to a child's stdin after it has exited raises EPIPE on the stream. An
   * unhandled 'error' event on a stream is an uncaught exception, so this used to take
   * the whole backend down (PM2 then restarted it, which is why it looked intermittent).
   */
  child.stdin.on('error', () => undefined);

  if (typeof input === 'string' && input.length > 0) {
    child.stdin.write(input);
  }
  child.stdin.end();

  const collect = (chunk: Buffer, stream: 'stdout' | 'stderr') => {
    if (truncated) return;
    const text = chunk.toString();
    if (stream === 'stdout') stdout += text;
    else stderr += text;

    if (stdout.length + stderr.length > MAX_OUTPUT_CHARS) {
      truncated = true;
      stdout = stdout.slice(0, MAX_OUTPUT_CHARS);
      stderr = stderr.slice(0, MAX_OUTPUT_CHARS);
      // Stop the producer rather than just refusing to buffer it.
      forceRemoveContainer();
    }
  };

  child.stdout.on('data', (chunk: Buffer) => collect(chunk, 'stdout'));
  child.stderr.on('data', (chunk: Buffer) => collect(chunk, 'stderr'));

  child.on('close', (exitCode) => {
    clearTimeout(timeout);
    if (settled) return;
    settled = true;
    release();

    const executionTime = Date.now() - startTime;
    const note = truncated
      ? `\n\n[output truncated at ${MAX_OUTPUT_CHARS / 1024}KB]`
      : '';

    if (exitCode !== 0) {
      res.status(400).json({
        error: (stderr || `Execution failed with exit code ${exitCode}`) + note,
        executionTime,
        output: stdout
      });
      return;
    }

    res.status(200).json({
      output: stdout + note,
      executionTime,
      error: stderr || null
    });
  });
};
