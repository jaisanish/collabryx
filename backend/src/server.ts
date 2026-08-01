/**
 * server.ts
 *
 * Entry point: Express app, Socket.IO server, MongoDB connection.
 *
 * Socket.IO handlers are defined inline here rather than in a separate module, by
 * convention for this codebase — new real-time events belong alongside the three below,
 * and each mutating event must both broadcast to the room AND persist, because the socket
 * layer is only live propagation while MongoDB is the source of truth on reload.
 */

import express, { Application, Request, Response, NextFunction } from 'express';
import http from 'http';
import { Server, Socket } from 'socket.io';
import cors from 'cors';
import mongoose from 'mongoose';

import { env } from './config/env';
import { verifyToken } from './middlewares/authMiddleware';
import { securityHeaders } from './middlewares/securityHeaders';
import authRoutes from './routes/authRoutes';
import workspaceRoutes from './routes/workspaceRoutes';
import snapshotRoutes from './routes/snapshotRoutes';
import executorRoutes from './routes/executorRoutes';
import Workspace from './models/Workspace';

const app: Application = express();

// Socket.IO binds to a raw HTTP server, not to the Express app directly.
const server = http.createServer(app);

const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

app.use(securityHeaders);
app.use(cors());

// Bounded body size. The editor sends whole documents, but 1MB is far above any real one
// and stops a large payload from being an easy way to pressure the process.
app.use(express.json({ limit: '1mb' }));

// Behind Nginx, so trust one proxy hop — otherwise every client appears to come from
// 127.0.0.1 and the rate limiter buckets the entire internet together.
app.set('trust proxy', 1);

app.get('/api/health', (_req: Request, res: Response) => {
  res.status(200).json({ status: 'ok', message: 'Collabryx backend is running.' });
});

app.use('/api/auth', authRoutes);
app.use('/api/workspaces', workspaceRoutes);
app.use('/api/snapshots', snapshotRoutes);
app.use('/api/execute', executorRoutes);

/* ------------------------------------------------------------------------------------
 * Durable-write coalescing
 *
 * The editor emits the full document on every keystroke. Broadcasting that is cheap
 * (in-memory fan-out) and must stay immediate, or collaboration stops feeling live.
 * Persisting it was NOT cheap: the previous code issued one full-document
 * findByIdAndUpdate to Atlas per keystroke, so a 2,000-line file meant a complete
 * document write per character typed.
 *
 * The split: broadcast every event, but flush to MongoDB at most once per interval per
 * workspace, always writing the most recent content. Bounded write rate, and the only
 * cost is that a crash can lose up to PERSIST_INTERVAL_MS of typing.
 * ---------------------------------------------------------------------------------- */

const pendingCode = new Map<string, string>();
const pendingLanguage = new Map<string, string>();
const flushTimers = new Map<string, NodeJS.Timeout>();

const flushWorkspace = async (workspaceId: string): Promise<void> => {
  flushTimers.delete(workspaceId);

  const update: { code?: string; language?: string } = {};
  const code = pendingCode.get(workspaceId);
  const language = pendingLanguage.get(workspaceId);

  if (code !== undefined) {
    update.code = code;
    pendingCode.delete(workspaceId);
  }
  if (language !== undefined) {
    update.language = language;
    pendingLanguage.delete(workspaceId);
  }

  if (Object.keys(update).length === 0) return;

  try {
    await Workspace.findByIdAndUpdate(workspaceId, update);
  } catch (err) {
    console.error(`Failed to persist workspace ${workspaceId}:`, err);
  }
};

const scheduleFlush = (workspaceId: string): void => {
  if (flushTimers.has(workspaceId)) return; // a flush is already pending; it will pick up the latest
  flushTimers.set(
    workspaceId,
    setTimeout(() => void flushWorkspace(workspaceId), env.persistIntervalMs)
  );
};

/** Write everything still buffered. Used on shutdown so in-flight edits are not lost. */
const flushAllPending = async (): Promise<void> => {
  const ids = new Set([...pendingCode.keys(), ...pendingLanguage.keys()]);
  for (const timer of flushTimers.values()) clearTimeout(timer);
  flushTimers.clear();
  await Promise.all([...ids].map((id) => flushWorkspace(id)));
};

/* ------------------------------------------------------------------------------------
 * Socket.IO authentication
 *
 * Previously there was none at all: the connection handler accepted any client, and
 * `code-change` wrote straight to the database with no token and no membership check.
 * Anyone on the internet could join any workspace room by id to read every keystroke, or
 * overwrite any workspace's stored code — bypassing the entire REST auth layer via the
 * transport sitting next to it.
 *
 * Now: the handshake carries the same JWT the REST API uses and is rejected if invalid,
 * and `join-workspace` verifies membership against the database. After that, room
 * presence IS the authorisation record — subsequent events only need socket.rooms.has(),
 * which is an in-memory Set lookup rather than a database round trip per keystroke.
 * ---------------------------------------------------------------------------------- */

interface AuthedSocket extends Socket {
  data: { userId: string };
}

io.use((socket, next) => {
  const token =
    (socket.handshake.auth?.token as string | undefined) ||
    (socket.handshake.headers.authorization?.startsWith('Bearer ')
      ? socket.handshake.headers.authorization.slice('Bearer '.length)
      : undefined);

  const payload = verifyToken(token);
  if (!payload) {
    next(new Error('Unauthorized'));
    return;
  }

  socket.data.userId = payload.userId;
  next();
});

io.on('connection', (socket) => {
  const { userId } = (socket as AuthedSocket).data;

  socket.on('join-workspace', async (workspaceId: unknown) => {
    if (typeof workspaceId !== 'string') return;

    try {
      const workspace = await Workspace.findById(workspaceId).select('members');

      if (!workspace || !workspace.members.some((m) => String(m) === userId)) {
        socket.emit('workspace-error', 'You are not a member of this workspace.');
        return;
      }

      socket.join(workspaceId);
      socket.emit('workspace-joined', workspaceId);
    } catch (err) {
      console.error(`join-workspace failed for ${workspaceId}:`, err);
      socket.emit('workspace-error', 'Could not join workspace.');
    }
  });

  socket.on('code-change', (data: { workspaceId?: unknown; newCode?: unknown }) => {
    const { workspaceId, newCode } = data ?? {};
    if (typeof workspaceId !== 'string' || typeof newCode !== 'string') return;

    // Room membership was established by join-workspace, which checked the database.
    if (!socket.rooms.has(workspaceId)) return;

    socket.to(workspaceId).emit('code-change', newCode);

    pendingCode.set(workspaceId, newCode);
    scheduleFlush(workspaceId);
  });

  socket.on('language-change', (data: { workspaceId?: unknown; newLanguage?: unknown }) => {
    const { workspaceId, newLanguage } = data ?? {};
    if (typeof workspaceId !== 'string' || typeof newLanguage !== 'string') return;
    if (!socket.rooms.has(workspaceId)) return;

    socket.to(workspaceId).emit('language-change', newLanguage);

    pendingLanguage.set(workspaceId, newLanguage);
    scheduleFlush(workspaceId);
  });

  socket.on('disconnect', () => {
    // Rooms are cleaned up by Socket.IO. Pending writes are keyed by workspace, not by
    // socket, so they survive this and still flush.
  });
});

// 404 for unmatched API routes, so a typo'd endpoint returns JSON rather than falling
// through to the HTML that Nginx serves for everything else.
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'Not found' });
});

// Terminal error handler. Four arguments is what marks this as an error handler to Express.
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error('Unhandled error:', err.stack);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Internal Server Error' });
});

const startServer = async () => {
  try {
    if (env.mongoUri) {
      await mongoose.connect(env.mongoUri);
      console.log('Connected to MongoDB');
    } else {
      console.warn('MONGO_URI is missing or a placeholder. Starting WITHOUT a database.');
    }

    server.listen(env.port, () => {
      console.log(`Server running on port ${env.port} (${env.nodeEnv})`);
    });
  } catch (error) {
    console.error('Failed to start the server:', error);
    process.exit(1);
  }
};

/**
 * Graceful shutdown. PM2 sends SIGINT on restart; without this, whatever the coalescer is
 * holding at that moment is dropped, so a redeploy could silently discard the last couple
 * of seconds of everyone's typing.
 */
const shutdown = async (signal: string) => {
  console.log(`${signal} received, flushing pending writes...`);
  try {
    await flushAllPending();
    await mongoose.connection.close();
  } catch (err) {
    console.error('Error during shutdown:', err);
  } finally {
    server.close(() => process.exit(0));
    // Don't hang forever on lingering keep-alive connections.
    setTimeout(() => process.exit(0), 5000).unref();
  }
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

startServer();
