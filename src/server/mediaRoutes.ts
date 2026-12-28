import express, { type Express } from 'express';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { mediaFiles, opsAuditLogs } from '../db/schema.ts';
import { can, route, type Deps } from './deps.ts';
import { HttpError } from './money.ts';

const MAX_BYTES = 5 * 1024 * 1024;
/** What the file really is, from its first bytes. SVG and HTML are never accepted: they can run scripts. */
export function sniffMime(b: Buffer): string | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}

export function registerMediaRoutes(app: Express, d: Deps) {
  // Permission is checked before the body is read, so strangers cannot make the server buffer files.
  route(app, 'post', '/api/staff/media', 'Failed to upload the file.', async (req, res) => {
    const ctx = await d.requireAdmin(req, res);
    if (!ctx) return;
    if (!can(ctx.active, 'shop:manage_catalog') && !can(ctx.active, 'admin:events')) throw new HttpError(403, 'Your role does not have permission for this action.');
    await new Promise<void>((ok, bad) => express.raw({ type: () => true, limit: MAX_BYTES })(req, res, (e?: unknown) => (e ? bad(new HttpError(413, 'The file is too big. Use one under 5 MB.')) : ok())));
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const mime = sniffMime(data);
    if (!mime) throw new HttpError(400, 'Upload a JPG, PNG or WebP picture, or a PDF.');
    const key = randomBytes(16).toString('hex');
    await db.insert(mediaFiles).values({ key, mime, sizeBytes: data.length, dataBase64: data.toString('base64'), uploadedByEmail: ctx.user.email });
    await db.insert(opsAuditLogs).values(d.auditRow(req, ctx.user.email, 'MEDIA_UPLOADED', 'media_files', key, `${mime}, ${data.length} bytes`));
    res.status(201).json({ url: `/api/public/media/${key}`, mime });
  });

  app.get('/api/public/media/:key', async (req, res) => {
    try {
      const key = String(req.params['key']);
      const f = /^[a-f0-9]{32}$/.test(key) ? (await db.select().from(mediaFiles).where(eq(mediaFiles.key, key)))[0] : undefined;
      if (!f) return res.status(404).json({ error: 'Not found.' });
      res.setHeader('Content-Type', f.mime);
      res.setHeader('Content-Disposition', `inline; filename="orion-${key.slice(0, 8)}.${f.mime.split('/')[1]!.replace('jpeg', 'jpg')}"`);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin'); // the phone app loads from its own origin
      if (f.mime !== 'application/pdf') res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.send(Buffer.from(f.dataBase64, 'base64'));
    } catch (err) {
      console.error('[API Error 500] media', err);
      res.status(500).json({ error: 'Failed to load the file.' });
    }
  });
}
