/**
 * routes/workspaceRoutes.ts
 *
 * requireAuth is applied at the router level rather than per-route, so a route added to
 * this file is protected by default and has to actively opt out of authentication.
 */

import { Router } from 'express';
import {
  createWorkspace,
  getWorkspace,
  joinWorkspace,
  getUserWorkspaces,
  deleteWorkspace,
  leaveWorkspace,
  regenerateJoinCode
} from '../controllers/workspaceController';
import { requireAuth } from '../middlewares/authMiddleware';
import { rateLimit } from '../middlewares/rateLimit';

const router = Router();

router.use(requireAuth);

// Join codes are 6 characters from a 32-symbol alphabet (~10^9 combinations). That is
// only meaningful protection if guesses are rate limited, so this is part of the entropy
// argument, not a separate concern.
const joinLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  message: 'Too many join attempts. Please try again later.'
});

const createLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 30 });

router.get('/', getUserWorkspaces);
router.post('/', createLimiter, createWorkspace);
router.post('/join', joinLimiter, joinWorkspace);
router.get('/:id', getWorkspace);
router.delete('/:id', deleteWorkspace);
router.post('/:id/leave', leaveWorkspace);
router.patch('/:id/regenerate-code', regenerateJoinCode);

export default router;
