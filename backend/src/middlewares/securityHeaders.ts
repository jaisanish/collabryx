/**
 * middlewares/securityHeaders.ts
 *
 * The subset of helmet's defaults that is worth having here, without the dependency.
 *
 * Deliberately NOT setting Content-Security-Policy. Monaco is loaded from the jsDelivr CDN
 * by @monaco-editor/react and spawns its workers from blob: URLs, and the fonts come from
 * Google Fonts. A CSP that covers all of that correctly needs to be written against a real
 * browser and verified, and a CSP that is wrong silently breaks the editor. The honest fix
 * is to self-host Monaco (npm i monaco-editor + loader.config({ paths })) and THEN add a
 * strict CSP. Tracked, not done — see README "Known limitations".
 */

import { Request, Response, NextFunction } from 'express';

export const securityHeaders = (_req: Request, res: Response, next: NextFunction) => {
  // Stop browsers from MIME-sniffing a response into something executable.
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // This is a JSON API; it should never be framed.
  res.setHeader('X-Frame-Options', 'DENY');

  // Don't leak workspace URLs (which contain workspace ids) to third-party sites.
  res.setHeader('Referrer-Policy', 'no-referrer');

  // No API response here is ever cacheable — several return workspace source code.
  res.setHeader('Cache-Control', 'no-store');

  // Reduce fingerprinting surface; Express advertises itself by default.
  res.removeHeader('X-Powered-By');

  next();
};
