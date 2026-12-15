import express from "express";
import { rates } from "../state";
import { appConfig } from "../config";
import { serverStartTime, getAppBuildSignature } from "../utils/version";
import { logErrorArabic } from "../services/db.service";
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
    lastUpdated: rates?.lastUpdated || new Date().toISOString()
  });
});


router.get("/telegram/status", (req: express.Request, res: express.Response) => {
  const tgMgr = getOrInitTelegramManager();
  // GramJS (MTProto) client is managed exclusively by the Worker Server.
  // Web Server only exposes Bot Token connectivity status.
  const hasBotToken = !!((tgMgr && tgMgr.botToken) || appConfig.telegramBotToken || process.env.TELEGRAM_BOT_TOKEN);
  res.json({
    isConnected: hasBotToken,
    isAuthRevoked: tgMgr ? tgMgr.isAuthRevoked : false,
    lastError: tgMgr ? tgMgr.lastError : "",
    hasBotToken,
    lastFetchTime: tgMgr ? tgMgr.lastFetchTime : 0,
    note: "GramJS MTProto connection is managed by the Worker Server"
  });
});


router.post("/logs/error", async (req: express.Request, res: express.Response) => {
  const { message, stack, context, url, userAgent } = req.body;
  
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

  await logErrorArabic(arabicMessage || message, context || "تطبيق العميل", stack, url, 'client');
  if (res.headersSent || res.destroyed) return;
  res.status(200).json({ success: true });
});


export default router;
