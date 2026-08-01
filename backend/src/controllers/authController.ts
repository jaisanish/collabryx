/**
 * controllers/authController.ts
 *
 * Registration, login, and the current-user profile.
 *
 * Token strategy: stateless JWT, 1 day, no refresh token and no server-side revocation
 * list. That is a real limitation — logging out clears the client's copy but the token
 * stays valid until it expires. It is an accepted tradeoff for this app's threat model,
 * not an oversight; see README "Known limitations" for what fixing it properly requires.
 */

import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import { AuthRequest, signToken } from '../middlewares/authMiddleware';
import { isEmailShaped, requireString } from '../middlewares/validate';
import User from '../models/User';

/**
 * Cost 12 rather than 10: ~250ms per hash on the deployment hardware, which is the usual
 * target — slow enough to make offline cracking expensive, fast enough that login latency
 * is not noticeable. Re-measure if this ever moves to different hardware.
 */
const BCRYPT_COST = 12;

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 200; // bcrypt silently truncates past 72 bytes; reject early
const MAX_NAME_LENGTH = 80;

/**
 * POST /api/auth/signup
 */
export const signup = async (req: Request, res: Response): Promise<void> => {
  try {
    const name = requireString(req.body?.name, MAX_NAME_LENGTH);
    const { email, password } = req.body ?? {};

    if (!name) {
      res.status(400).json({ error: 'Name is required (max 80 characters).' });
      return;
    }

    // Explicit string checks, so a Mongo query operator object can never reach findOne().
    if (!isEmailShaped(email)) {
      res.status(400).json({ error: 'A valid email address is required.' });
      return;
    }

    if (
      typeof password !== 'string' ||
      password.length < MIN_PASSWORD_LENGTH ||
      password.length > MAX_PASSWORD_LENGTH
    ) {
      res.status(400).json({
        error: `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`
      });
      return;
    }

    const normalisedEmail = email.trim().toLowerCase();

    const existingUser = await User.findOne({ email: normalisedEmail });
    if (existingUser) {
      res.status(409).json({ error: 'A user with this email already exists.' });
      return;
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);

    const newUser = await User.create({ name, email: normalisedEmail, passwordHash });

    res.status(201).json({
      message: 'User created successfully.',
      token: signToken(String(newUser._id)),
      user: { id: newUser._id, name: newUser.name, email: newUser.email }
    });
  } catch (error) {
    // A concurrent signup for the same address loses the race on the unique index.
    if ((error as { code?: number }).code === 11000) {
      res.status(409).json({ error: 'A user with this email already exists.' });
      return;
    }
    console.error('Signup Error:', error);
    res.status(500).json({ error: 'Internal server error during signup.' });
  }
};

/**
 * POST /api/auth/login
 *
 * Both the "no such user" and "wrong password" branches return the same 401 body, so the
 * endpoint cannot be used to discover which email addresses are registered.
 */
export const login = async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, password } = req.body ?? {};

    if (typeof email !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Please provide email and password.' });
      return;
    }

    const submitted = email.trim();

    // New accounts are stored lowercased. Accounts created before that normalisation
    // existed may hold mixed case, so fall back to an exact match rather than locking
    // those users out. Remove the fallback once existing rows have been migrated.
    const user =
      (await User.findOne({ email: submitted.toLowerCase() })) ??
      (await User.findOne({ email: submitted }));

    if (!user) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
    if (!isPasswordValid) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    res.status(200).json({
      message: 'Login successful.',
      token: signToken(String(user._id)),
      user: { id: user._id, name: user.name, email: user.email }
    });
  } catch (error) {
    console.error('Login Error:', error);
    res.status(500).json({ error: 'Internal server error during login.' });
  }
};

/**
 * GET /api/auth/me
 *
 * Returns the persisted user record. This previously echoed the raw JWT payload back,
 * which meant it could not report the user's name and the client had no way to learn its
 * own id — so the frontend cached an email in localStorage and the editor's owner-only
 * controls compared against an id that was never set.
 */
export const getMe = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const user = await User.findById(req.user!.userId).select('-passwordHash');

    if (!user) {
      // Valid signature, but the account is gone (deleted between issuing and use).
      res.status(401).json({ error: 'Unauthorized: user no longer exists.' });
      return;
    }

    res.status(200).json({
      user: { id: user._id, name: user.name, email: user.email, createdAt: user.createdAt }
    });
  } catch (error) {
    console.error('Error loading current user:', error);
    res.status(500).json({ error: 'Internal server error while loading profile.' });
  }
};

/**
 * PATCH /api/auth/me
 *
 * Updates the display name. The settings drawer used to write this to localStorage and
 * show a fake 800ms spinner, so the change was invisible to every other user and lost on
 * a different device. Email and password changes are deliberately not supported yet —
 * both need a verification/re-authentication flow to be done safely.
 */
export const updateMe = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const name = requireString(req.body?.name, MAX_NAME_LENGTH);
    if (!name) {
      res.status(400).json({ error: 'Name is required (max 80 characters).' });
      return;
    }

    const user = await User.findByIdAndUpdate(
      req.user!.userId,
      { name },
      { new: true, runValidators: true }
    ).select('-passwordHash');

    if (!user) {
      res.status(401).json({ error: 'Unauthorized: user no longer exists.' });
      return;
    }

    res.status(200).json({
      message: 'Profile updated.',
      user: { id: user._id, name: user.name, email: user.email }
    });
  } catch (error) {
    console.error('Error updating profile:', error);
    res.status(500).json({ error: 'Internal server error while updating profile.' });
  }
};
