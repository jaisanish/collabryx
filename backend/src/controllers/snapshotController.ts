/**
 * controllers/snapshotController.ts
 *
 * A snapshot is a frozen copy of workspace.code at a point in time — a full copy, not a
 * diff. At this scale that is the right call: restore is O(1) with no replay, and the
 * storage cost of a handful of manual save points is irrelevant. It would stop being the
 * right call if snapshots became automatic/high-frequency.
 *
 * Every operation resolves the snapshot to its parent workspace and checks membership
 * first, so a snapshot id alone is never enough to read or destroy anything.
 */

import { Response } from 'express';
import { AuthRequest } from '../middlewares/authMiddleware';
import { requireString } from '../middlewares/validate';
import Snapshot from '../models/Snapshot';
import Workspace from '../models/Workspace';

const MAX_SNAPSHOT_NAME_LENGTH = 100;

/** Cap on snapshots per workspace, so this cannot be used to store unbounded data. */
const MAX_SNAPSHOTS_PER_WORKSPACE = 50;

const isMember = (workspace: { members: unknown[] }, userId: string): boolean =>
  workspace.members.some((m) => String(m) === userId);

/**
 * POST /api/snapshots
 */
export const saveSnapshot = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const { workspaceId } = req.body ?? {};

    if (typeof workspaceId !== 'string') {
      res.status(400).json({ error: 'workspaceId is required.' });
      return;
    }

    const name = requireString(req.body?.name, MAX_SNAPSHOT_NAME_LENGTH) ?? 'Snapshot';

    const workspace = await Workspace.findById(workspaceId);
    if (!workspace || !isMember(workspace, userId)) {
      // 404 rather than 403, so this cannot confirm that a workspace id exists.
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }

    const existingCount = await Snapshot.countDocuments({ workspaceId });
    if (existingCount >= MAX_SNAPSHOTS_PER_WORKSPACE) {
      res.status(409).json({
        error: `This workspace has reached the limit of ${MAX_SNAPSHOTS_PER_WORKSPACE} snapshots. Delete one to continue.`
      });
      return;
    }

    const snapshot = await Snapshot.create({ workspaceId, name, code: workspace.code });

    res.status(201).json({ snapshot });
  } catch (error) {
    if ((error as { name?: string }).name === 'CastError') {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }
    console.error('Error saving snapshot:', error);
    res.status(500).json({ error: 'Server error saving snapshot.' });
  }
};

/**
 * GET /api/snapshots/:workspaceId
 */
export const getSnapshots = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const { workspaceId } = req.params;

    const workspace = await Workspace.findById(workspaceId).select('members');
    if (!workspace || !isMember(workspace, userId)) {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }

    const snapshots = await Snapshot.find({ workspaceId }).sort({ savedAt: -1 });
    res.status(200).json({ snapshots });
  } catch (error) {
    if ((error as { name?: string }).name === 'CastError') {
      res.status(404).json({ error: 'Workspace not found.' });
      return;
    }
    console.error('Error getting snapshots:', error);
    res.status(500).json({ error: 'Server error retrieving snapshots.' });
  }
};

/**
 * POST /api/snapshots/:snapshotId/restore
 *
 * Writes the frozen code back onto the workspace. Note the restored code is broadcast to
 * other collaborators by the restoring client over its socket, not from here — so the
 * server is authoritative for persistence, while live propagation stays on the socket
 * path that every other edit already uses.
 */
export const restoreSnapshot = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;

    const snapshot = await Snapshot.findById(req.params.snapshotId);
    if (!snapshot) {
      res.status(404).json({ error: 'Snapshot not found.' });
      return;
    }

    const workspace = await Workspace.findById(snapshot.workspaceId);
    if (!workspace || !isMember(workspace, userId)) {
      res.status(404).json({ error: 'Snapshot not found.' });
      return;
    }

    workspace.set('code', snapshot.code);
    await workspace.save();

    res.status(200).json({ workspace, restoredCode: snapshot.code });
  } catch (error) {
    if ((error as { name?: string }).name === 'CastError') {
      res.status(404).json({ error: 'Snapshot not found.' });
      return;
    }
    console.error('Error restoring snapshot:', error);
    res.status(500).json({ error: 'Server error restoring snapshot.' });
  }
};

/**
 * DELETE /api/snapshots/:snapshotId
 */
export const deleteSnapshot = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;

    const snapshot = await Snapshot.findById(req.params.snapshotId);
    if (!snapshot) {
      res.status(404).json({ error: 'Snapshot not found.' });
      return;
    }

    const workspace = await Workspace.findById(snapshot.workspaceId).select('members');
    if (!workspace || !isMember(workspace, userId)) {
      res.status(404).json({ error: 'Snapshot not found.' });
      return;
    }

    await Snapshot.findByIdAndDelete(snapshot._id);
    res.status(200).json({ message: 'Snapshot deleted successfully.' });
  } catch (error) {
    if ((error as { name?: string }).name === 'CastError') {
      res.status(404).json({ error: 'Snapshot not found.' });
      return;
    }
    console.error('Error deleting snapshot:', error);
    res.status(500).json({ error: 'Server error deleting snapshot.' });
  }
};
