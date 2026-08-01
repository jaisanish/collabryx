/**
 * config/env.ts
 *
 * Single place where environment variables are read and validated.
 *
 * Why this exists: JWT_SECRET was previously read inline in two places with two
 * DIFFERENT fallback values ('fallback_dev_secret' when signing, 'fallback_secret'
 * when verifying). With JWT_SECRET unset, login appeared to succeed and then every
 * authenticated request failed with 401 — a silent, confusing failure.
 *
 * There is no fallback secret any more. A missing JWT_SECRET is a hard boot failure,
 * because a guessable signing key means anyone can mint valid tokens.
 */

import dotenv from 'dotenv';

dotenv.config();

const required = (name: string): string => {
  const value = process.env[name];
  if (!value || value.trim() === '') {
    console.error(
      `FATAL: ${name} is not set. Copy .env.example to backend/.env and fill it in.`
    );
    process.exit(1);
  }
  return value;
};

// MONGO_URI stays optional so the server can boot for frontend-only work, but the
// placeholder value from .env.example is treated as "absent" rather than as a real URI.
const rawMongoUri = process.env.MONGO_URI;
const mongoUri =
  rawMongoUri && rawMongoUri !== 'your_mongodb_cluster_uri_here' ? rawMongoUri : null;

export const env = {
  jwtSecret: required('JWT_SECRET'),
  mongoUri,
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',

  // Token lifetime. Short-lived tokens limit the damage of a stolen token; there is no
  // refresh-token flow yet, so 1d is the compromise between that and re-login friction.
  // `as const` because @types/jsonwebtoken types expiresIn as a template-literal union,
  // which a widened `string` does not satisfy.
  jwtExpiresIn: '1d' as const,

  // Code execution tunables. Defaults are sized for a 1GB t2.micro; raise on a bigger box.
  dockerPath: process.env.DOCKER_PATH || '/usr/bin/docker',
  maxConcurrentExecutions: Number(process.env.MAX_CONCURRENT_EXECUTIONS) || 3,

  // How often the live editor document is flushed to MongoDB (ms). Socket broadcasts are
  // immediate; only the durable write is coalesced. See server.ts.
  persistIntervalMs: Number(process.env.PERSIST_INTERVAL_MS) || 2000
};
