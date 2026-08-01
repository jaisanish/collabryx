/**
 * middlewares/validate.ts
 *
 * Minimal request-body type guards.
 *
 * Why: express.json() will happily hand Mongoose an object like {"email": {"$gt": ""}}.
 * On the current routes that is not exploitable — bcrypt.compare still gates login, and
 * everywhere else it surfaces as a CastError caught as a 500 — but "not exploitable today"
 * is not the same as "safe". Asserting that a field is actually a string closes the class
 * of bug rather than the one instance of it, and turns confusing 500s into honest 400s.
 *
 * This is deliberately not a schema library. If validation needs grow past a handful of
 * fields, replace this file with zod rather than extending it.
 */

/** True only for real strings, so Mongo query operator objects are rejected. */
export const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

export const isStringWithin = (value: unknown, maxLength: number): value is string =>
  typeof value === 'string' && value.length <= maxLength;

/**
 * Extracts a required string field, or returns null so the caller can 400.
 * Trims, because a whitespace-only workspace name is not a name.
 */
export const requireString = (
  value: unknown,
  maxLength: number
): string | null => {
  if (!isNonEmptyString(value)) return null;
  const trimmed = value.trim();
  return trimmed.length <= maxLength ? trimmed : null;
};

/**
 * Optional string field: absent/empty yields '', a valid value is trimmed, and anything
 * of the wrong type or over-length yields undefined so the caller can distinguish
 * "not provided" (usable) from "provided but invalid" (must 400).
 */
export const optionalString = (
  value: unknown,
  maxLength: number
): string | undefined => {
  if (value === undefined || value === null || value === '') return '';
  if (!isStringWithin(value, maxLength)) return undefined; // undefined signals "invalid"
  return value.trim();
};

/** Loose email shape check. Real validation is "can they receive mail", which we don't do. */
export const isEmailShaped = (value: unknown): value is string =>
  typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
