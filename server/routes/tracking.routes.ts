import express from "express";
import { rateLimit } from 'express-rate-limit';
import { recordPageview, recordEvents } from '../services/analytics-tracking';
import crypto from "crypto";
import path from "path";
import fs from "fs";
import { db, supabase, supabaseAnonKey } from "../db";
import { messageRateLimiter } from "../middleware/security";
import { forwardVisitorMessageToTelegram } from "../services/social.service";
import { visitorIp } from "../services/visitor-details.service";
import { appConfig } from "../config";

const router = express.Router();

// Public write endpoints get their own tight per-IP limits on top of the
// global API limiter: each accepted hit writes SQLite plus Supabase, so an
// unbounded loop would fill the free tiers. Legit use is one install event
// per device and an occasional Telegram click.
const installLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false });
const telegramClickLimiter = rateLimit({ windowMs: 60000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false });
const trackingOptedOut = (req: express.Request) =>
  appConfig.enableUserTracking === false || req.headers.dnt === '1' || req.headers['sec-gpc'] === '1';

const spamKeywords = ['casino', 'viagra', 'crypto', 'bitcoin', 'investment', 'lottery', 'winner', 'sex', 'porn', 'nude', 'http://', 'https://'];

// One counted visit per network address per five minutes: refreshing the
// Telegram landing page (or looping the click endpoint) must not inflate
// the counter or multiply Supabase writes. Bounded, pruned when full.
const recentTelegramVisits = new Map<string, number>();

// Stored IP fingerprints must not be reversible: a plain SHA-256 of an
// IPv4 address with a known salt is brute-forced in seconds, turning the
// "hash" columns back into a visitor IP list. HMAC keyed by a server
// secret (random per process when none is configured — fingerprints then
// simply do not compare across restarts, which nothing relies on).
const ipHashKey = process.env.WORKER_INTERNAL_SECRET || process.env.CRON_SECRET || crypto.randomBytes(32).toString('hex');
export const telegramIpHash = (ip: string) =>
  crypto.createHmac('sha256', ipHashKey).update(ip).digest('hex').slice(0, 16);

// Serialize the durable counter update within this process: the fallback
// read-modify-write lost increments whenever two visits raced.
let telegramSync: Promise<void> = Promise.resolve();
export async function trackTelegramVisit(info: { ipHash: string; ua: string; ref: string; isBot: number }) {
  const nowMs = Date.now();
  if ((recentTelegramVisits.get(info.ipHash) || 0) > nowMs) return;
  if (recentTelegramVisits.size >= 5000) {
    for (const [hash, expires] of recentTelegramVisits) if (expires <= nowMs) recentTelegramVisits.delete(hash);
    if (recentTelegramVisits.size >= 5000) return;
  }
  recentTelegramVisits.set(info.ipHash, nowMs + 5 * 60000);
  // 1. Update SQLite counter (for offline or local dev fallback)
  try {
    db.prepare(`UPDATE telegram_counter SET count = count + 1 WHERE id = 1`).run();
  } catch (e) {}

  try {
    db.prepare(`
      INSERT INTO telegram_visits (ip_hash, user_agent, referrer, is_bot)
      VALUES (?, ?, ?, ?)
    `).run(info.ipHash, info.ua.slice(0, 500), info.ref.slice(0, 500), info.isBot);
  } catch (e) {}

  // 2. Supabase single-row update (id = 0), serialized per process.
  telegramSync = telegramSync.then(async () => {
  if (supabase && supabaseAnonKey && !supabaseAnonKey.includes("dummy")) {
    try {
      const { error: rpcErr } = await supabase.rpc("increment_telegram_visits", {
        p_ip_hash: info.ipHash,
        p_user_agent: info.ua.slice(0, 250),
        p_referrer: info.ref.slice(0, 250)
      });

      if (!rpcErr) {
        return;
      }

      const { data: row } = await supabase
        .from("telegram_visits")
        .select("visits_count")
        .eq("id", 0)
        .maybeSingle();

      const currentCount = (row && typeof row.visits_count === "number") ? row.visits_count : 0;
      const nowIso = new Date().toISOString();

      await supabase.from("telegram_visits").upsert({
        id: 0,
        visits_count: currentCount + 1,
        last_entry_at: nowIso,
        last_ip_hash: info.ipHash,
        last_user_agent: info.ua.slice(0, 250),
        last_referrer: info.ref.slice(0, 250),
        updated_at: nowIso
      }, { onConflict: "id" });
    } catch (sbErr: any) {
      console.error("[Supabase] Telegram visit track error:", sbErr.message);
    }
  }
  });
  await telegramSync;
}

router.post("/messages", messageRateLimiter, async (req: express.Request, res: express.Response) => {
  try {
    const { name, email, phone, message } = req.body || {};

    // Types and lengths are bounded before anything is stored locally,
    // synced to Supabase or forwarded: non-string fields used to crash
    // into a 500, and name/email/phone had no length cap at all.
    const field = (value: unknown, max: number) =>
      typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : null;
    const cleanEmail = field(email, 254), cleanPhone = field(phone, 40), cleanMessage = field(message, 1000);
    // Name is optional: the form always sends it, empty when left blank.
    const nameInvalid = name !== undefined && name !== null && !(typeof name === 'string' && name.length <= 100);
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || !cleanPhone || !cleanMessage || nameInvalid) {
      return res.status(400).json({ error: "جميع الحقول مطلوبة وبأطوال معقولة" });
    }

    // Basic spam protection
    const messageLower = cleanMessage.toLowerCase();
    const isSpam = spamKeywords.some(keyword => messageLower.includes(keyword));

    if (isSpam) {
      return res.status(400).json({ error: "تم رفض الرسالة بسبب محتواها أو طولها." });
    }

    const visitorName = typeof name === 'string' && name.trim() ? name.trim() : 'زائر';
    
    let messageId: number | bigint = 0;
    try {
      const stmt = db.prepare('INSERT INTO messages (name, email, phone, message) VALUES (?, ?, ?, ?)');
      const info = stmt.run(visitorName, cleanEmail, cleanPhone, cleanMessage);
      messageId = info.lastInsertRowid;
    } catch (dbErr) {
      const fallbackStmt = db.prepare('INSERT INTO messages (email, phone, message) VALUES (?, ?, ?)');
      const info = fallbackStmt.run(cleanEmail, cleanPhone, cleanMessage);
      messageId = info.lastInsertRowid;
    }

    const ip = visitorIp(req.headers, req.socket.remoteAddress);
    const userAgent = String(req.headers['user-agent'] || '').slice(0, 500);
    const referrer = String(req.headers['referer'] || req.headers['referrer'] || '').slice(0, 500);
    
    // Supabase Sync
    if (supabase) {
      supabase.from('visitor_messages').insert([{
        name: visitorName,
        email: cleanEmail,
        phone: cleanPhone,
        message: cleanMessage,
        ip,
        user_agent: userAgent,
        status: 'new'
      }]).then(({ error }) => {
        // No fallback insert: visitor_logs has no retention and nothing
        // reads it, so it only grew. The local copy above remains.
        if (error) console.error('[Supabase] Visitor message sync error:', error.message);
      });
    }

    // Telegram forwarding
    forwardVisitorMessageToTelegram({
      id: messageId,
      name: visitorName,
      email: cleanEmail,
      phone: cleanPhone,
      message: cleanMessage,
      ip,
      userAgent,
      referrer
    }).then(delivered => {
      if (messageId) {
        try {
          db.prepare("UPDATE messages SET status = ? WHERE id = ?").run(delivered ? 'sent_to_telegram' : 'telegram_failed', messageId);
        } catch (e) {}
      }
    }).catch(err => {
      console.error("Failed to forward visitor message to Telegram Saved Messages:", err);
      if (messageId) {
        try {
          db.prepare("UPDATE messages SET status = 'telegram_failed' WHERE id = ?").run(messageId);
        } catch (e) {}
      }
    });
    
    res.json({ success: true, message: "تم إرسال رسالتك بنجاح. سنراجعها، وقد نتواصل معك عبر البيانات التي أرسلتها." });
  } catch (error: any) {
    console.error("Error saving message:", error);
    res.status(500).json({ error: "حدث خطأ أثناء حفظ الرسالة" });
  }
});

const analyticsCapacity = rateLimit({ windowMs: 60000, limit: 300, keyGenerator: () => 'analytics', standardHeaders: 'draft-8', legacyHeaders: false });
const analyticsPerIP = rateLimit({ windowMs: 60000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false });
router.post('/analytics/track', analyticsCapacity, analyticsPerIP, express.json({ limit: '4kb' }), recordPageview);
router.post('/analytics/events', analyticsCapacity, analyticsPerIP, express.json({ limit: '4kb' }), recordEvents);

router.post("/track/install", installLimiter, (req: express.Request, res: express.Response) => {
  try {
    if (trackingOptedOut(req)) return res.json({ success: true });
    // appinstalled only fires in a real browser; bot/automation user
    // agents posting here are not installs.
    if (/bot|crawler|spider|headless|preview/i.test(String(req.headers['user-agent'] || ''))) return res.json({ success: true });
    const rawPlatform = req.body?.platform;
    const platform = typeof rawPlatform === 'string' && /^[a-zA-Z0-9 _-]{1,40}$/.test(rawPlatform)
      ? rawPlatform : 'unknown';
    const userAgent = String(req.headers['user-agent'] || '').slice(0, 500);

    db.prepare('INSERT INTO installs (platform, user_agent) VALUES (?, ?)').run(platform, userAgent);

    if (supabase && supabaseAnonKey && !supabaseAnonKey.includes('dummy')) {
      supabase.from('installs').insert([{ platform, user_agent: userAgent }]).then(({ error }) => {
        if (error) console.error("[Supabase] Install sync error:", error.message);
      });
    }

    res.json({ success: true });
  } catch (err: any) {
    console.error("Error tracking install:", err);
    res.status(500).json({ success: false });
  }
});

router.post("/telegram-click", telegramClickLimiter, express.json(), express.text(), (req: express.Request, res: express.Response) => {
  try {
    if (trackingOptedOut(req)) return res.json({ success: true });
    const ua = String(req.headers['user-agent'] || '').slice(0, 500);
    const isBot = /bot|crawler|spider|facebookexternalhit|facebookcatalog|meta|twitter|whatsapp|telegram|preview/i.test(ua) ? 1 : 0;
    let ref = '';
    if (typeof req.body === 'string') {
      try { ref = String(JSON.parse(req.body)?.referrer || '').slice(0, 500); } catch (e) {}
    } else if (req.body && typeof req.body === 'object') {
      ref = typeof req.body.referrer === 'string' ? req.body.referrer.slice(0, 500) : '';
    }
    if (!ref) {
      ref = String(req.headers['referer'] || req.headers['referrer'] || '').slice(0, 500);
    }
    const ip = visitorIp(req.headers, req.socket?.remoteAddress);
    const ipHash = telegramIpHash(ip);

    if (!isBot) {
      trackTelegramVisit({ ipHash, ua, ref, isBot });
    }

    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ success: false });
  }
});

// Non-API Telegram page and banner handlers
export function handleTelegramPageRoute(req: express.Request, res: express.Response) {
  try {
    const ua = String(req.headers["user-agent"] || "").slice(0, 500);
    const isBot = /bot|crawler|spider|facebookexternalhit|facebookcatalog|meta|twitter|whatsapp|telegram|preview/i.test(ua) ? 1 : 0;
    const ref = String(req.headers["referer"] || req.headers["referrer"] || "").slice(0, 500);
    const ip = visitorIp(req.headers, req.socket?.remoteAddress);
    const ipHash = telegramIpHash(ip);

    const filePath = process.env.NODE_ENV === "production"
      ? path.join(process.cwd(), "dist", "telegram.html")
      : path.join(process.cwd(), "public", "telegram.html");
    const hasHtml = fs.existsSync(filePath);

    if (!hasHtml && !isBot && !trackingOptedOut(req)) {
      trackTelegramVisit({ ipHash, ua, ref, isBot });
    }
  } catch (dbErr) {
    console.error("[Telegram Visit Track Error]:", dbErr);
  }

  const filePath = process.env.NODE_ENV === "production"
    ? path.join(process.cwd(), "dist", "telegram.html")
    : path.join(process.cwd(), "public", "telegram.html");
  if (fs.existsSync(filePath)) {
    res.setHeader("Content-Type", "text/html; charset=UTF-8");
    return res.sendFile(filePath);
  }
  res.redirect("https://t.me/libya_index_dollar");
}

export function handleTelegramBannerRoute(req: express.Request, res: express.Response) {
  const bannerPath = process.env.NODE_ENV === "production"
    ? path.join(process.cwd(), "dist", "telegram-banner.png")
    : path.join(process.cwd(), "public", "telegram-banner.png");
  if (fs.existsSync(bannerPath)) {
    res.setHeader("Content-Type", "image/png");
    return res.sendFile(bannerPath);
  }
  res.status(404).send("Banner not found");
}

export default router;
