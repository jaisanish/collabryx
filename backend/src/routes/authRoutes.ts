/**
 * routes/authRoutes.ts
 *
 * Signup and login are the only unauthenticated endpoints in the application, which makes
 * them the only ones an anonymous attacker can hammer — hence the tighter rate limits.
 */

import { Router } from 'express';
import { signup, login, getMe, updateMe } from '../controllers/authController';
import { requireAuth } from '../middlewares/authMiddleware';
import { rateLimit } from '../middlewares/rateLimit';

const router = Router();

// Keyed by IP (no user id exists yet on these routes). Blunt, but it turns credential
// stuffing from "free" into "slow", which is the point.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many authentication attempts. Please try again later.'
});

router.post('/signup', authLimiter, signup);
router.post('/login', authLimiter, login);

router.get('/me', requireAuth, getMe);
router.patch('/me', requireAuth, updateMe);

export default router;
