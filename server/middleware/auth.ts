import express from 'express';
import crypto from 'crypto';

/** Internal Worker -> Web calls (admin data that lives in Web). Secret header only, never query. */
export function requireWorkerSecret(req: express.Request, res: express.Response, next: express.NextFunction) {
  const expected = (process.env.WORKER_INTERNAL_SECRET || '').trim();
  const given = String(req.headers['x-worker-secret'] || '').trim();
  if (!expected || !given) {
    res.status(401).json({ success: false, message: "غير مصرح" });
    return;
  }
  const a = crypto.createHash('sha256').update(expected).digest();
  const b = crypto.createHash('sha256').update(given).digest();
  if (!crypto.timingSafeEqual(a, b)) {
    res.status(403).json({ success: false, message: "غير مصرح" });
    return;
  }
  next();
}
