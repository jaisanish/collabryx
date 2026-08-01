/**
 * controllers/workspaceController.ts
 *
 * Business logic for collaborative workspaces. Every handler here runs behind requireAuth,
 * so req.user is populated — but "authenticated" is not "authorised", and the difference
 * is what most of the checks below are about.
 */

import { Response } from 'express';
import { randomInt } from 'crypto';
import { AuthRequest } from '../middlewares/authMiddleware';
import { requireString, optionalString } from '../middlewares/validate';
import Workspace from '../models/Workspace';

const MAX_NAME_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 500;
const SUPPORTED_LANGUAGES = ['javascript', 'python', 'java', 'c++', 'text'];

// Ambiguous glyphs (0/O, 1/I) are excluded because join codes get read aloud and retyped.
const JOIN_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const JOIN_CODE_LENGTH = 6;

/**
 * Generate a join code using the CSPRNG.
 *
 * The previous implementation was Math.random().toString(36).substring(2, 8).toUpperCase(),
 * which had two defects: Math.random() is xorshift128+, so observing a few codes lets an
 * attacker recover the PRNG state and predict every future code; and toString(36) is
 * variable length, so the substring could return fewer than 6 characters.
 */
const generateJoinCode = (): string => {
  let code = '';
  for (let i = 0; i < JOIN_CODE_LENGTH; i++) {
    code += JOIN_CODE_ALPHABET[randomInt(JOIN_CODE_ALPHABET.length)];
  }
  return code;
};

/**
 * joinCode carries a unique index, so a collision throws E11000 — which previously
 * surfaced as an unexplained 500. Retry a few times, then fail loudly.
 */
const generateUniqueJoinCode = async (): Promise<string> => {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateJoinCode();
    const existing = await Workspace.exists({ joinCode: code });
    if (!existing) return code;
  }
  throw new Error('Could not allocate a unique join code after 5 attempts.');
};

/** Membership test used by every read/write path on a workspace. */
const isMember = (workspace: { members: unknown[] }, userId: string): boolean =>
  workspace.members.some((m) => String(m) === userId);

/**
 * POST /api/workspaces
 */
export const createWorkspace = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;

    const name = requireString(req.body?.name, MAX_NAME_LENGTH);
    if (!name) {
      res.status(400).json({ error: 'Workspace name is required (max 100 characters).' });
      return;
    }

    const description = optionalString(req.body?.description, MAX_DESCRIPTION_LENGTH);
    if (description === undefined) {
      res.status(400).json({ error: 'Description must be a string under 500 characters.' });
      return;
    }

    const requestedLanguage =
      typeof req.body?.language === 'string' ? req.body.language.toLowerCase() : 'javascript';
    if (!SUPPORTED_LANGUAGES.includes(requestedLanguage)) {
      res.status(400).json({ error: `Unsupported language: ${requestedLanguage}` });
      return;
    }

    const workspace = await Workspace.create({
      name,
      description,
      joinCode: await generateUniqueJoinCode(),
      language: requestedLanguage,
      code: '// Start coding here...',
      createdBy: userId,
      members: [userId]
    });

    res.status(201).json({ message: 'Workspace created successfully.', workspace });
  } catch (error) {
    console.error('Error creating workspace:', error);
    res.status(500).json({ error: 'Internal server error while creating workspace.' });
  }
};

/**
 * GET /api/workspaces/:id
 *
 * Membership is enforced here. Previously this route returned any workspace to any
 * authenticated user: an IDOR that leaked both the source code and the joinCode, and
 * handing over the joinCode meant the caller could then legitimately grant themselves
 * write access. Non-members now get 404 rather than 403, so the endpoint cannot be used
 * to enumerate which workspace ids exist.
 */
export const getWorkspace = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const workspace = await Workspace.findById(req.params.id);

    if (!workspace || !isMember(workspace, userId)) {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }

    res.status(200).json({ workspace });
  } catch (error) {
    // An unparseable ObjectId throws CastError; that is a bad request, not a server fault.
    if ((error as { name?: string }).name === 'CastError') {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }
    console.error('Error fetching workspace:', error);
    res.status(500).json({ error: 'Internal server error while fetching workspace.' });
  }
};

/**
 * POST /api/workspaces/join
 *
 * Uses $addToSet instead of read-check-push-save. The old version had a lost-update race:
 * two concurrent joins both read the pre-existing members array and the second save()
 * overwrote the first, silently dropping a member. $addToSet is a single atomic operation
 * and is idempotent, so it replaces the "already a member?" check as well.
 */
export const joinWorkspace = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;

    const joinCode = requireString(req.body?.joinCode, 32);
    if (!joinCode) {
      res.status(400).json({ error: 'Join code is required.' });
      return;
    }

    const workspace = await Workspace.findOneAndUpdate(
      { joinCode: joinCode.toUpperCase() },
      { $addToSet: { members: userId } },
      { new: true }
    );

    if (!workspace) {
      res.status(404).json({ error: 'Workspace not found or invalid join code.' });
      return;
    }

    res.status(200).json({ message: 'Successfully joined workspace.', workspace });
  } catch (error) {
    console.error('Error joining workspace:', error);
    res.status(500).json({ error: 'Internal server error while joining workspace.' });
  }
};

/**
 * GET /api/workspaces
 */
export const getUserWorkspaces = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;

    const workspaces = await Workspace.find({ members: userId }).sort({ createdAt: -1 });

    const formatted = workspaces.map((ws) => ({
      ...ws.toObject(),
      isCreator: String(ws.createdBy) === userId
    }));

    res.status(200).json({ workspaces: formatted });
  } catch (error) {
    console.error('Error fetching user workspaces:', error);
    res.status(500).json({ error: 'Internal server error while fetching user workspaces.' });
  }
};

/**
 * DELETE /api/workspaces/:id — creator only.
 */
export const deleteWorkspace = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const workspace = await Workspace.findById(req.params.id);

    if (!workspace || !isMember(workspace, userId)) {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }

    if (String(workspace.createdBy) !== userId) {
      res.status(403).json({ error: 'Only the creator can delete the workspace.' });
      return;
    }

    await Workspace.findByIdAndDelete(workspace._id);
    res.status(200).json({ message: 'Workspace deleted successfully.' });
  } catch (error) {
    console.error('Error deleting workspace:', error);
    res.status(500).json({ error: 'Internal server error while deleting workspace.' });
  }
};

/**
 * POST /api/workspaces/:id/leave
 *
 * A creator with other members must hand ownership to someone else first.
 */
export const leaveWorkspace = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const { newOwnerId } = req.body ?? {};

    const workspace = await Workspace.findById(req.params.id);
    if (!workspace || !isMember(workspace, userId)) {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }

    if (String(workspace.createdBy) === userId) {
      if (workspace.members.length <= 1) {
        await Workspace.findByIdAndDelete(workspace._id);
        res.status(200).json({ message: 'Workspace deleted as you were the only member.' });
        return;
      }

      if (typeof newOwnerId !== 'string' || newOwnerId.trim() === '') {
        res.status(400).json({
          error: 'You are the creator. You must transfer ownership to a member in order to leave.'
        });
        return;
      }

      // Transferring to yourself used to be allowed, which left the workspace with a
      // createdBy who was no longer in members: invisible on every dashboard (that query
      // filters by membership) and undeletable, since delete requires the creator.
      if (newOwnerId === userId) {
        res.status(400).json({ error: 'You cannot transfer ownership to yourself.' });
        return;
      }

      if (!isMember(workspace, newOwnerId)) {
        res.status(400).json({ error: 'New owner must be an existing workspace member.' });
        return;
      }

      workspace.set('createdBy', newOwnerId);
    }

    workspace.set(
      'members',
      workspace.members.filter((m) => String(m) !== userId)
    );
    await workspace.save();

    res.status(200).json({ message: 'Successfully left the workspace.', workspace });
  } catch (error) {
    console.error('Error leaving workspace:', error);
    res.status(500).json({ error: 'Internal server error while leaving workspace.' });
  }
};

/**
 * PATCH /api/workspaces/:id/regenerate-code — creator only.
 */
export const regenerateJoinCode = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const workspace = await Workspace.findById(req.params.id);

    if (!workspace || !isMember(workspace, userId)) {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }

    if (String(workspace.createdBy) !== userId) {
      res.status(403).json({ error: 'Only the creator can regenerate the join code.' });
      return;
    }

    const newJoinCode = await generateUniqueJoinCode();
    workspace.set('joinCode', newJoinCode);
    await workspace.save();

    res.status(200).json({
      message: 'Join code regenerated successfully.',
      joinCode: newJoinCode
    });
  } catch (error) {
    console.error('Error regenerating join code:', error);
    res.status(500).json({ error: 'Internal server error while regenerating join code.' });
  }
};
