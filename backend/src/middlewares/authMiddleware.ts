/**
 * middlewares/authMiddleware.ts
 *
 * JWT verification for HTTP routes. The Socket.IO equivalent lives in server.ts and
 * shares the same secret and payload shape via verifyToken() below.
 */

import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';

// The only claim we put in a token. Typed so controllers stop doing `req.user as any`.
export interface TokenPayload {
  userId: string;
}

export interface AuthRequest extends Request {
  user?: TokenPayload;
}

/**
 * Verifies a token and returns its payload, or null if the token is missing,
 * expired, tampered with, or does not carry a userId.
 * Shared with the Socket.IO handshake so both transports authenticate identically.
 */
export const verifyToken = (token?: string): TokenPayload | null => {
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, env.jwtSecret);
    if (typeof decoded === 'string' || !decoded || typeof decoded.userId !== 'string') {
      return null;
    }
    return { userId: decoded.userId };
  } catch {
    return null;
  }
};

export const signToken = (userId: string): string =>
  jwt.sign({ userId }, env.jwtSecret, { expiresIn: env.jwtExpiresIn });

/**
 * requireAuth
 *
 * Rejects the request with 401 unless the Authorization header carries a valid
 * `Bearer <jwt>`. On success `req.user` is populated for downstream handlers.
 */
export const requireAuth = (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: No token provided' });
    return;
  }

  const payload = verifyToken(authHeader.slice('Bearer '.length).trim());

  if (!payload) {
    res.status(401).json({ error: 'Unauthorized: Invalid token' });
    return;
  }

  req.user = payload;
  next();
};
