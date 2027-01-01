import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  if (req.user) { next(); return; } // already checked on this request
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty token' });
    return;
  }

  try {
    req.user = await adminAuth.verifyIdToken(token);
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid token' });
    return;
  }

  // A deactivated or deleted account is locked out immediately, even while its token is still valid.
  try {
    const row = (await db.select({ status: users.status }).from(users).where(eq(users.uid, req.user.uid)))[0];
    if (row && row.status !== 'active') {
      res.status(403).json({ error: 'This account has been deactivated. Contact your administrator.', code: 'ACCOUNT_DISABLED' });
      return;
    }
  } catch (error) {
    console.error('Account status check failed:', error);
    res.status(503).json({ error: 'Service temporarily unavailable.' });
    return;
  }
  next();
};
