import type { Express, Response } from 'express';
import { coreMemberships, crmAccounts, opsAuditLogs, users } from '../db/schema.ts';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import { HttpError } from './money.ts';

export type Membership = typeof coreMemberships.$inferSelect & { caps: string[] };
export interface StaffCtx { user: typeof users.$inferSelect; active: Membership; scopeBranchId: number | null }
export interface Deps {
  ownAccount(uid: string): Promise<{ ctx: { user: typeof users.$inferSelect }; account: typeof crmAccounts.$inferSelect } | null>;
  /** Admin roles with MFA. Sends the error itself and returns null when refused. */
  requireAdmin(req: AuthRequest, res: Response, capability?: string): Promise<StaffCtx | null>;
  /** Coaches and admins. */
  requireStaff(req: AuthRequest, res: Response, capability: string): Promise<StaffCtx | null>;
  requireSuperadmin(req: AuthRequest, res: Response): Promise<{ user: typeof users.$inferSelect } | null>;
  auditRow(req: AuthRequest, email: string, action: string, type: string, id: string | number, details: string): typeof opsAuditLogs.$inferInsert;
  /** May this person approve what they proposed, or decide on their own family? */
  allowSelfApproval(active: { role: string }): boolean;
}
export const can = (m: Pick<Membership, 'role' | 'caps'>, capability: string) => m.role === 'superadmin' || m.caps.includes(capability);
export const inScope = (ctx: { scopeBranchId: number | null }, branchId: number | null) => ctx.scopeBranchId === null || ctx.scopeBranchId === branchId;

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
/** Signed-in route. HttpError messages reach the user; anything else is logged and hidden. */
export function route(app: Express, method: Method, path: string, failure: string, fn: (req: AuthRequest, res: Response) => Promise<unknown>) {
  app[method](path, requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
      // Two people acting at the same moment: the database refused the second one.
      const code = (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code;
      if (code === '23P01' || code === '23505' || code === '40P01') return res.status(409).json({ error: 'Someone else just changed this. Refresh and try again.' });
      console.error(`[API Error 500] ${failure}`, err);
      return res.status(500).json({ error: failure });
    }
  });
}
export const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const idOf = (v: unknown) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : 0; };
