import express from "express";
import { rates } from "../state";
import { appConfig } from "../config";
import { serverStartTime, getAppBuildSignature } from "../utils/version";
import { logErrorArabic } from "../services/db.service";
import { clientErrorRateLimited } from "../services/alert.service";
import { getOrInitTelegramManager } from "../services/social.service";
// Note: activeClient (GramJS) is no longer managed by the Web Server.
// Telegram connections are handled exclusively by the Worker Server.


const router = express.Router();

router.get("/version", (req: express.Request, res: express.Response) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  const buildSignature = getAppBuildSignature();

  res.json({
    version: buildSignature,
    serverTime: Date.now(),
    startTime: serverStartTime.getTime()
  });
});

router.get(["/ping"], (req: express.Request, res: express.Response) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.status(200).json({
    status: "pong",
    alive: true,
    uptime: Math.round((Date.now() - serverStartTime.getTime()) / 1000),
    timestamp: new Date().toISOString()
  });
});

router.get("/health", async (req: express.Request, res: express.Response) => {
  res.json({
    status: "online",
    uptime: Math.round((new Date().getTime() - serverStartTime.getTime()) / 1000),
    telegram: false, // Telegram is managed by the Worker Server, not the Web Server
    timestamp: new Date().toISOString()
  });
});

router.get("/status", (req: express.Request, res: express.Response) => {
  res.json({
    status: "online",
    uptime: Math.round((Date.now() - serverStartTime.getTime()) / 1000),
    telegramConnected: false, // Telegram is managed by the Worker Server
    timestamp: new Date().toISOString(),
    lastUpdated: rates?.lastUpdated || null
  });
});


router.get("/telegram/status", (req: express.Request, res: express.Response) => {
  const tgMgr = getOrInitTelegramManager();
  // GramJS (MTProto) client is managed exclusively by the Worker Server.
  // Web Server only exposes Bot Token connectivity status.
  const hasBotToken = !!((tgMgr && tgMgr.botToken) || appConfig.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN);
  res.json({
    isConnected: false,
    botConfigured: hasBotToken,
    isAuthRevoked: tgMgr ? tgMgr.isAuthRevoked : false,
    lastError: tgMgr ? tgMgr.lastError : "",
    hasBotToken,
    lastFetchTime: tgMgr ? tgMgr.lastFetchTime : 0,
    note: "GramJS MTProto connection is managed by the Worker Server"
  });
});


router.post("/logs/error", async (req: express.Request, res: express.Response) => {
  // Public endpoint: bound every field before it reaches Supabase/alerts,
  // and never crash on non-string payloads.
  const bounded = (value: unknown, max: number) => typeof value === 'string' ? value.slice(0, max) : '';
  const message = bounded(req.body?.message, 500);
  const stack = bounded(req.body?.stack, 4000);
  const context = bounded(req.body?.context, 200);
  const url = bounded(req.body?.url, 500);
  const userAgent = bounded(req.body?.userAgent, 500);
  if (!message) return res.status(400).json({ success: false, error: 'message is required' });
  // Public endpoint: cap one source so a flood cannot fill error_logs or
  // manufacture repeated admin alerts. Real visitors report rarely.
  if (clientErrorRateLimited(req.ip || '')) {
    return res.status(429).json({ success: false, error: 'تقارير أخطاء كثيرة من هذا المصدر؛ أعد المحاولة لاحقاً.' });
  }
  
  let arabicMessage = message;
  if (message?.includes("Failed to fetch")) arabicMessage = "فشل في جلب البيانات من السيرفر (مشكلة اتصال)";
  if (message?.includes("Unexpected token")) arabicMessage = "خطأ في معالجة البيانات المستلمة من السيرفر";
  if (message?.includes("NetworkError")) arabicMessage = "خطأ في الشبكة - تعذر الاتصال";

  console.error("\n[CLIENT ERROR LOG]");
  console.error(`Time: ${new Date().toISOString()}`);
  console.error(`Message: ${message}`);
  console.error(`Context: ${context}`);
  console.error(`URL: ${url}`);
  console.error(`User Agent: ${userAgent}`);
  if (stack) console.error(`Stack: ${stack}`);
  console.error("-------------------\n");

  await logErrorArabic(arabicMessage || message, context || "تطبيق العميل", stack, url, 'client', req.ip || undefined);
  if (res.headersSent || res.destroyed) return;
  res.status(200).json({ success: true });
});


export default router;
