/**
 * routes/executorRoutes.ts
 *
 * POST /api/execute — runs user code in a Docker container. Requires a valid JWT.
 *
 * Two independent throttles guard this: the per-user rate limit below, and the global
 * in-flight cap inside the controller. They cover different failure modes — one user in a
 * loop, versus many users arriving at once.
 */

import { Router } from 'express';
import { executeCode } from '../controllers/executorController';
import { requireAuth } from '../middlewares/authMiddleware';
import { rateLimit } from '../middlewares/rateLimit';

const router = Router();

const executeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  message: 'Execution rate limit reached. Please wait a moment before running again.'
});

router.post('/', requireAuth, executeLimiter, executeCode);

export default router;
