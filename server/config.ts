import { AppConfig } from './types';
import { TelegramManager } from '../telegramClient';
import { db, supabase, supabaseAnonKey } from './db';
import { encodeConfigSecrets, decodeConfigSecrets } from './services/secret-store';

export let appConfig: AppConfig = {
  channels: ["dollarr_ly", "musheermarket", "lydollar", "suqalmushir"],
  telegramPostChannel: "lydollar",
  telegramAutoPost: false,
  telegramTemplateStyle: "classic",
  enableHttpScraper: true,
  enableUserTracking: true,
  apiConfig: {
    enabled: true,
    rateLimitWindowMs: 60000,
    rateLimitMaxRequests: 5,
    banDurationMinutes: 5,
  },
  terms: [
    { id: "USD", name: "دولار أمريكي", regex: "(?:USD|usd|الدولار|دولار|دولاى|الخضراء|خضراء|كاش|💵|🇺🇸)(?![^\\d]*?(?:صك|شيك|بصك|حوال|دبي|تركي|صين|فضة))[^\\d]{0,40}(\\d{1,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{1,2}(?:[\\.,]\\d{1,4})?))?", min: 5.0, max: 25.0, isInverse: false, flag: "us" },
    { id: "EUR", name: "يورو", regex: "(?:EUR|eur|يورو|اليورو|💶|🇪🇺)(?![^\\d]*?(?:صك|شيك|بصك|حوال))[^\\d]{0,40}(\\d{1,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{1,2}(?:[\\.,]\\d{1,4})?))?", min: 5.0, max: 25.0, isInverse: false, flag: "eu" },
    { id: "GBP", name: "جنيه إسترليني", regex: "(?:GBP|gbp|باوند|استرليني|الباوند|جنيه\\s*(?:[إاأ]?ست|تست)|💷|🇬🇧)(?![^\\d]*?(?:صك|شيك|بصك|حوال))[^\\d]{0,40}(\\d{1,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{1,2}(?:[\\.,]\\d{1,4})?))?", min: 5.0, max: 25.0, isInverse: false, flag: "gb" },
    { id: "TND", name: "دينار تونسي", regex: "(?:TND|tnd|تونسي|تونس(?![ا-ي])|🇹🇳)[^\\d]{0,40}?(?:100|1)?\\s*(?:=|ب|\\-)?\\s*(?<!\\d)((?!(?:100|1)\\s*(?:=|ب|دينار|ليبي|\\-))\\d{1,3}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,30}(?<!\\d)((?!(?:100|1)\\s*(?:=|ب|دينار|ليبي|\\-))\\d{1,3}(?:[\\.,]\\d{1,4})?))?", min: 2.5, max: 3.8, isInverse: false, flag: "tn" },
    { id: "EGP", name: "جنيه مصري", regex: "(?:EGP|egp|مصري|مصر(?![ا-ي])|🇪🇬)[^\\d]{0,40}?(?:100|1)?\\s*(?:=|ب|\\-)?\\s*(?<!\\d)((?!(?:100|1)\\s*(?:=|ب|دينار|ليبي|\\-))\\d{1,3}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,30}(?<!\\d)((?!(?:100|1)\\s*(?:=|ب|دينار|ليبي|\\-))\\d{1,3}(?:[\\.,]\\d{1,4})?))?", min: 0.13, max: 0.28, isInverse: false, flag: "eg" },
    { id: "TRY", name: "ليرة تركية", regex: "(?:TRY|try|ليرة(?!\\s*ذهب)|(?<!حوالة\\s*)(?<!حوالات\\s*)تركي(?![ا-ي])|🇹🇷)[^\\d]{0,40}?(?:100|1)?\\s*(?:=|ب|\\-)?\\s*(?<!\\d)((?!(?:100|1)\\s*(?:=|ب|دينار|ليبي|\\-))\\d{1,3}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,30}(?<!\\d)((?!(?:100|1)\\s*(?:=|ب|دينار|ليبي|\\-))\\d{1,3}(?:[\\.,]\\d{1,4})?))?", min: 0.01, max: 5.0, isInverse: false, flag: "tr" },
    { id: "JOD", name: "دينار أردني", regex: "(?:JOD|jod|أردني|🇯🇴)[^\\d]{0,40}(\\d{1,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{1,2}(?:[\\.,]\\d{1,4})?))?", min: 5.0, max: 30.0, isInverse: false, flag: "jo" },
    { id: "BHD", name: "دينار بحريني", regex: "(?:BHD|bhd|بحريني|🇧🇭)[^\\d]{0,40}(\\d{1,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{1,2}(?:[\\.,]\\d{1,4})?))?", min: 10.0, max: 50.0, isInverse: false, flag: "bh" },
    { id: "KWD", name: "دينار كويتي", regex: "(?:KWD|kwd|كويتي|🇰🇼)[^\\d]{0,40}(\\d{1,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{1,2}(?:[\\.,]\\d{1,4})?))?", min: 10.0, max: 60.0, isInverse: false, flag: "kw" },
    { id: "AED", name: "درهم إماراتي", regex: "(?:AED|aed|إماراتي|امارات|🇦🇪)[^\\d]{0,40}(\\d{0,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{0,2}(?:[\\.,]\\d{1,4})?))?", min: 0.5, max: 10.0, isInverse: false, flag: "ae" },
    { id: "SAR", name: "ريال سعودي", regex: "(?:SAR|sar|سعودي|ريال|🇸🇦)[^\\d]{0,40}(\\d{0,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{0,2}(?:[\\.,]\\d{1,4})?))?", min: 0.5, max: 10.0, isInverse: false, flag: "sa" },
    { id: "QAR", name: "ريال قطري", regex: "(?:QAR|qar|قطري|🇶🇦)[^\\d]{0,40}(\\d{0,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{0,2}(?:[\\.,]\\d{1,4})?))?", min: 0.5, max: 10.0, isInverse: false, flag: "qa" },
    { id: "USD_CHECKS", name: "دولار أمريكي (صكوك)", regex: "(?:(?:صكوك|شيكات|شيك|بصك|صك|🏦)(?![^\\d]*?(?:ال)?(?:جمهورية|تجاري|تجارة|أمان|امان|وحدة))[^\\d]{0,40}(\\d{1,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{1,2}(?:[\\.,]\\d{1,4})?))?)|(?:(\\d{1,2}(?:[\\.,]\\d{1,4})?)[^\\d\\n]{0,25}(?:صكوك|شيكات|شيك|بصك|صك)(?![^\\d]*?(?:ال)?(?:جمهورية|تجاري|تجارة|أمان|امان|وحدة)))", min: 5.0, max: 25.0, isInverse: false, flag: "us" },
    { id: "USD_JBANK", name: "صكوك الجمهورية", regex: "(?:jbank|(?:صكوك\\s+|بصك\\s+)?(?:ال)?جمهورية)[^\\d]{0,40}(\\d{1,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{1,2}(?:[\\.,]\\d{1,4})?))?", min: 5.0, max: 25.0, isInverse: false, flag: "us" },
    { id: "USD_BCD", name: "صكوك التجارة", regex: "(?:bcd|(?:صكوك\\s+|بصك\\s+)?(?:التجارة والتنمية|(?:ال)?تجارة))[^\\d]{0,40}(\\d{1,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{1,2}(?:[\\.,]\\d{1,4})?))?", min: 5.0, max: 25.0, isInverse: false, flag: "us" },
    { id: "USD_NCB", name: "صكوك التجاري", regex: "(?:NCB|التجاري الوطني|(?:صكوك\\s+|بصك\\s+)?(?:ال)?تجاري)[^\\d]{0,40}(\\d{1,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{1,2}(?:[\\.,]\\d{1,4})?))?", min: 5.0, max: 25.0, isInverse: false, flag: "us" },
    { id: "USD_AB", name: "صكوك الأمان", regex: "(?:AB|(?:صكوك\\s+|بصك\\s+)?(?:الأمان|الامان|أمان|امان))[^\\d]{0,40}(\\d{1,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{1,2}(?:[\\.,]\\d{1,4})?))?", min: 5.0, max: 25.0, isInverse: false, flag: "us" },
    { id: "USD_WB", name: "صكوك الوحدة", regex: "(?:WB|(?:صكوك\\s+|بصك\\s+)?(?:ال)?وحدة)[^\\d]{0,40}(\\d{1,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{1,2}(?:[\\.,]\\d{1,4})?))?", min: 5.0, max: 25.0, isInverse: false, flag: "us" },
    { id: "USD_AE", name: "حوالات دبي", regex: "(?:دبي|امارات|الإمارات|حوالة دبي|حوالات دبي|🇦🇪)[^\\d]{0,40}(\\d{1,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{1,2}(?:[\\.,]\\d{1,4})?))?", min: 5.0, max: 25.0, isInverse: false, flag: "ae" },
    { id: "USD_TR", name: "حوالات تركيا", regex: "(?:(?<!فضة\\s*)تركيا|(?<!فضة\\s*)تركي(?![ا-ي])|حوالة تركي[اة]|حوالات تركي[اة]|🇹🇷)[^\\d]{0,40}(\\d{1,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{1,2}(?:[\\.,]\\d{1,4})?))?", min: 5.0, max: 25.0, isInverse: false, flag: "tr" },
    { id: "USD_CN", name: "حوالات الصين", regex: "(?:الصين|صينية|حوالة الصين|حوالات الصين|🇨🇳)[^\\d]{0,40}(\\d{1,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{1,2}(?:[\\.,]\\d{1,4})?))?", min: 5.0, max: 25.0, isInverse: false, flag: "cn" },
    { id: "CNY", name: "يوان صيني", regex: "(?:CNY|cny|يوان|🇨🇳)[^\\d]{0,40}(\\d{1,2}(?:[\\.,]\\d{1,4})?)(?:\\s+(?:بيع|شراء)?[^\\d]{0,15}(\\d{1,2}(?:[\\.,]\\d{1,4})?))?", min: 0.5, max: 5.0, isInverse: false, flag: "cn" },
    { id: "GOLD_EXT_18", name: "ذهب خارجي 18", regex: "(?:ذهب\\s*خارجي\\s*18|خارجي\\s*18|عيار\\s*18\\s*خارجي|18\\s*خارجي)[^\\d\\n]{0,30}(\\d{1,5}(?:[\\.,]\\d+)?)(?:[^\\d\\n]{1,15}(\\d{1,5}(?:[\\.,]\\d+)?))?", min: 1, max: 10000, isInverse: false, flag: "gold" },
    { id: "GOLD_EXT_21", name: "ذهب خارجي 21", regex: "(?:ذهب\\s*خارجي\\s*21|خارجي\\s*21|عيار\\s*21\\s*خارجي|21\\s*خارجي)[^\\d\\n]{0,30}(\\d{1,5}(?:[\\.,]\\d+)?)(?:[^\\d\\n]{1,15}(\\d{1,5}(?:[\\.,]\\d+)?))?", min: 1, max: 10000, isInverse: false, flag: "gold" },
    { id: "GOLD_SCRAP_18", name: "ذهب كسر 18", regex: "(?:ذهب\\s*كسر\\s*18|كسر\\s*18|عيار\\s*18\\s*كسر|18\\s*كسر|كسر\\s*الذهب\\s*عيار\\s*18|كسر\\s*ذهب\\s*عيار\\s*18)[^\\d\\n]{0,30}(\\d{1,5}(?:[\\.,]\\d+)?)(?:[^\\d\\n]{1,15}(\\d{1,5}(?:[\\.,]\\d+)?))?", min: 1, max: 10000, isInverse: false, flag: "gold" },
    { id: "GOLD_SCRAP_21", name: "ذهب كسر 21", regex: "(?:ذهب\\s*كسر\\s*21|كسر\\s*21|عيار\\s*21\\s*كسر|21\\s*كسر|كسر\\s*الذهب\\s*عيار\\s*21|كسر\\s*ذهب\\s*عيار\\s*21)[^\\d\\n]{0,30}(\\d{1,5}(?:[\\.,]\\d+)?)(?:[^\\d\\n]{1,15}(\\d{1,5}(?:[\\.,]\\d+)?))?", min: 1, max: 10000, isInverse: false, flag: "gold" },
    { id: "GOLD_CAST_18", name: "ذهب مسبوك 18", regex: "(?:ذهب\\s*مسبوك\\s*18|مسبوك\\s*18|عيار\\s*18\\s*مسبوك|18\\s*مسبوك)[^\\d\\n]{0,30}(\\d{1,5}(?:[\\.,]\\d+)?)(?:[^\\d\\n]{1,15}(\\d{1,5}(?:[\\.,]\\d+)?))?", min: 1, max: 10000, isInverse: false, flag: "gold" },
    { id: "GOLD_CAST_24", name: "ذهب مسبوك 24", regex: "(?:ذهب\\s*مسبوك\\s*24|مسبوك\\s*24|عيار\\s*24\\s*مسبوك|24\\s*مسبوك)[^\\d\\n]{0,30}(\\d{1,5}(?:[\\.,]\\d+)?)(?:[^\\d\\n]{1,15}(\\d{1,5}(?:[\\.,]\\d+)?))?", min: 1, max: 10000, isInverse: false, flag: "gold" },
    { id: "GOLD_LIRA_8G", name: "ليرة ذهب 8 جرام", regex: "(?:ليرة\\s*(?:ذهب\\s*)?8(?:\\s*جرام|ج)?|ليرة\\s*8(?:\\s*جرام|ج)?)[^\\d\\n]{0,30}(\\d{1,5}(?:[\\.,]\\d+)?)(?:[^\\d\\n]{1,15}(\\d{1,5}(?:[\\.,]\\d+)?))?", min: 1, max: 30000, isInverse: false, flag: "gold" },
    { id: "GOLD_LIRA_14G", name: "ليرة ذهب 14 جرام", regex: "(?:ليرة\\s*(?:ذهب\\s*)?14(?:\\s*جرام|ج)?|ليرة\\s*14(?:\\s*جرام|ج)?)[^\\d\\n]{0,30}(\\d{1,5}(?:[\\.,]\\d+)?)(?:[^\\d\\n]{1,15}(\\d{1,5}(?:[\\.,]\\d+)?))?", min: 1, max: 40000, isInverse: false, flag: "gold" },
    { id: "GOLD_MUJARA_14G", name: "مجارة ذهب 14", regex: "(?:مجارة\\s*(?:ذهب\\s*)?14(?:\\s*جرام|ج)?|مجارة\\s*14(?:\\s*جرام|ج)?)[^\\d\\n]{0,30}(\\d{1,5}(?:[\\.,]\\d+)?)(?:[^\\d\\n]{1,15}(\\d{1,5}(?:[\\.,]\\d+)?))?", min: 1, max: 40000, isInverse: false, flag: "gold" },
    { id: "GOLD_OUNCE_24", name: "أوقية ذهب 24", regex: "(?:أوقية|اوقية|أونصة|اونصة)(?:\\s*ذهب)?\\s*(?:عيار\\s*)?24(?:\\s*وزن\\s*\\d+(?:[\\.,]\\d+)?\\s*(?:جرام|غرام|جم|ج)?)?[^\\d\\n]{0,30}(\\d{1,6}(?:[\\.,]\\d+)?)", min: 1000, max: 200000, isInverse: false, flag: "gold" },
    { id: "SILVER_CAST_1000", name: "مسبوك فضة", regex: "(?:مسبوك\\s*فضة(?:\\s*عيار\\s*1000|\\s*1000)?|فضة\\s*مسبوك)[^\\d\\n]{0,30}(\\d{1,5}(?:[\\.,]\\d+)?)(?:[^\\d\\n]{1,15}(\\d{1,5}(?:[\\.,]\\d+)?))?", min: 1, max: 1000, isInverse: false, flag: "silver" },
    { id: "SILVER_BAR", name: "سبائك فضة", regex: "(?:(?:سبائك|سبيكة)\\s*(?:ال)?فضة(?:\\s*\\([^)\\n]{1,30}\\))?|فضة\\s*(?:نادر\\s*التركية|سبائك|سبيكة))[^\\d\\n]{0,30}(\\d{1,5}(?:[\\.,]\\d+)?)(?:[^\\d\\n]{1,15}(\\d{1,5}(?:[\\.,]\\d+)?))?", min: 1, max: 1000, isInverse: false, flag: "silver" },
    { id: "OFFICIAL_USD", name: "الدولار الرسمي", regex: "(?:الرسمي|المركزي)[^\\d]{0,40}(\\d{1,2}(?:[\\.,]\\d{1,4})?)", min: 4.0, max: 6.0, isInverse: false, flag: "us" }
  ]
};

export function updateAppConfig(newConfig: Partial<AppConfig>) {
  const preservedTelegram = appConfig.telegramSessionString;
  const preservedTelegramApiId = appConfig.telegramApiId;
  const preservedTelegramApiHash = appConfig.telegramApiHash;
  const preservedTelegramBotToken = appConfig.telegramBotToken;
  const preservedFbToken = appConfig.facebookAccessToken;
  const preservedWhatsappAuth = appConfig.whatsappAuth;
  const preservedDeveloperApi = appConfig.developerApi;

  for (const key of Object.keys(appConfig)) {
    delete (appConfig as any)[key];
  }
  Object.assign(appConfig, newConfig);

  // Preserve critical authentication credentials only if omitted in newConfig
  if (newConfig.telegramSessionString === undefined && preservedTelegram) appConfig.telegramSessionString = preservedTelegram;
  if (newConfig.telegramApiId === undefined && preservedTelegramApiId) appConfig.telegramApiId = preservedTelegramApiId;
  if (newConfig.telegramApiHash === undefined && preservedTelegramApiHash) appConfig.telegramApiHash = preservedTelegramApiHash;
  if (newConfig.telegramBotToken === undefined && preservedTelegramBotToken) appConfig.telegramBotToken = preservedTelegramBotToken;
  if (newConfig.facebookAccessToken === undefined && preservedFbToken) appConfig.facebookAccessToken = preservedFbToken;
  if (newConfig.whatsappAuth === undefined && preservedWhatsappAuth) appConfig.whatsappAuth = preservedWhatsappAuth;
  if (newConfig.developerApi === undefined && preservedDeveloperApi) appConfig.developerApi = preservedDeveloperApi;
}

/** Return the configuration shape that is safe to expose to an authenticated browser. */
export function getAdminSafeConfig(): Omit<AppConfig, 'telegramApiId' | 'telegramApiHash' | 'telegramSessionString' | 'telegramBotToken' | 'facebookAccessToken' | 'whatsappAuth' | 'developerApi'> {
  const {
    telegramApiId,
    telegramApiHash,
    telegramSessionString,
    telegramBotToken,
    facebookAccessToken,
    whatsappAuth,
    developerApi,
    ...safeConfig
  } = appConfig;
  return safeConfig;
}

export let telegramManager: TelegramManager | null = null;

export function setTelegramManager(manager: TelegramManager | null) {
  telegramManager = manager;
}

// آخر نسخة إعدادات معروفة محفوظة/محملة: الحفظ يرسل المفاتيح العليا المتغيرة
// والمحذوفة فقط إلى patch_app_config لتدمج ذرياً في قاعدة البيانات، فلا يمسح
// حفظ خدمةٍ تعديلَ الخدمة الأخرى المتزامن كما كان يفعل upsert الصف الكامل.
let lastKnownConfig: Record<string, unknown> | null = null;
let remoteConfigKnown = false;
// قيمة مشفرة تعذر فكها (مفتاح غائب/خاطئ): يمنع الحفظ حتى لا تُكتب فوقها نسخة ناقصة.
let configSecretsUnreadable = false;
const cloneConfig = (config: object) => JSON.parse(JSON.stringify(config)) as Record<string, unknown>;

function rememberLoadedConfig(source: string, rawLoaded?: Record<string, unknown>) {
  // خط الأساس بصيغة التخزين (أسرار مشفرة) حتى يقارن الحفظ بها دون إعادة تشفير.
  if (source === 'Supabase' || !lastKnownConfig) {
    lastKnownConfig = encodeConfigSecrets(appConfig, rawLoaded ?? lastKnownConfig);
    // الأسرار القديمة النصية تبقى في خط الأساس كما هي مخزنة فعلاً، حتى يرسل
    // أول حفظ ترقيعاً يشفرها بدل اعتبارها محدثة وهي نصية في القاعدة.
    if (rawLoaded) for (const key of Object.keys(lastKnownConfig)) {
      if (key in rawLoaded && typeof rawLoaded[key] === 'string' && !rawLoaded[key].startsWith('enc:v1:')) lastKnownConfig[key] = rawLoaded[key];
      if (key in rawLoaded && rawLoaded[key] && typeof rawLoaded[key] === 'object') lastKnownConfig[key] = rawLoaded[key];
    }
  }
  if (source === 'Supabase') remoteConfigKnown = true;
}

async function saveConfigRemote(newConfig: AppConfig): Promise<boolean> {
  if (configSecretsUnreadable) {
    console.error('[Config] حفظ الإعدادات ممنوع: توجد بيانات اعتماد مشفرة تعذر فكها. تحقق من CREDENTIAL_ENCRYPTION_KEY.');
    return false;
  }
  const next = encodeConfigSecrets(newConfig, lastKnownConfig);
  let patch = next;
  let deleteKeys: string[] = [];
  if (remoteConfigKnown && lastKnownConfig) {
    patch = {};
    for (const [key, value] of Object.entries(next)) {
      if (JSON.stringify(lastKnownConfig[key]) !== JSON.stringify(value)) patch[key] = value;
    }
    deleteKeys = Object.keys(lastKnownConfig).filter(key => !(key in next));
    if (!Object.keys(patch).length && !deleteKeys.length) return true; // لا تغيّر: لا طلب بعيد
  }
  // إن لم تُحمَّل النسخة البعيدة بعد يُرسل الكل كترقيع دمج بلا حذف، حتى ينشأ
  // الصف كاملاً إن غاب ودون مسح مفاتيح لا تعرفها هذه الخدمة.
  const { error } = await supabase!.rpc('patch_app_config', { patch, delete_keys: deleteKeys });
  if (error && error.code !== 'PGRST202' && error.code !== '42883') {
    console.error('Error saving config to Supabase:', error);
    return false;
  }
  if (error) {
    console.warn('[Config] دالة patch_app_config غير موجودة في Supabase بعد؛ رجوع مؤقت للكتابة الكاملة. نفّذ supabase_app_config_patch.sql لتفعيل الحفظ الذري.');
    const { error: upsertError } = await supabase!.from('app_config').upsert({ id: 1, config: next });
    if (upsertError) {
      console.error('Error saving config to Supabase:', upsertError);
      return false;
    }
  }
  lastKnownConfig = next;
  remoteConfigKnown = true;
  return true;
}

export function applyLoadedConfig(loadedConfig: AppConfig, source: string) {
  const rawLoaded = cloneConfig(loadedConfig);
  try {
    loadedConfig = decodeConfigSecrets(loadedConfig) as unknown as AppConfig;
    configSecretsUnreadable = false;
  } catch {
    configSecretsUnreadable = true;
    console.error('[Config] تعذر فك بيانات اعتماد مشفرة في الإعدادات؛ تُحمَّل بقية الإعدادات ويُمنع الحفظ حتى يصح CREDENTIAL_ENCRYPTION_KEY.');
    for (const key of ['telegramApiHash', 'telegramSessionString', 'telegramBotToken', 'facebookAccessToken', 'whatsappAuth', 'adminPassword']) delete (loadedConfig as any)[key];
  }
  if (Array.isArray(loadedConfig.terms)) {
    loadedConfig.terms = loadedConfig.terms.flatMap(term => {
      if (!term || typeof term.id !== 'string' || term.id === 'OFFICIAL_USD') return [];
      const fallback = appConfig.terms.find(item => item.id === term.id);
      const regex = term.regex ?? fallback?.regex ?? '';
      const min = Number(term.min ?? fallback?.min ?? 0);
      const max = Number(term.max ?? fallback?.max ?? 10000);
      try {
        if (typeof regex !== 'string' || !regex || !Number.isFinite(min) || !Number.isFinite(max) || min < 0 || min > max) throw new Error('Invalid term');
        new RegExp(regex, 'i');
      } catch {
        console.warn('[Config] Skipping an invalid currency extraction rule.');
        return [];
      }
      return [{ id: term.id, name: term.name || fallback?.name || term.id, regex, min, max,
        isInverse: typeof term.isInverse === 'boolean' ? term.isInverse : fallback?.isInverse ?? false,
        flag: term.flag || fallback?.flag || 'ly' }];
    });
  } else loadedConfig.terms = appConfig.terms;

  if (!Array.isArray(loadedConfig.channels) || loadedConfig.channels.length === 0) {
    loadedConfig.channels = ["dollarr_ly", "musheermarket", "lydollar", "suqalmushir"];
  }

  if (loadedConfig.enableHttpScraper === undefined) {
    loadedConfig.enableHttpScraper = true;
  }
  if (loadedConfig.enableUserTracking === undefined) {
    loadedConfig.enableUserTracking = true;
  }
  if (!loadedConfig.telegramTemplateStyle) {
    loadedConfig.telegramTemplateStyle = "classic";
  }
  if (!loadedConfig.apiConfig) {
    loadedConfig.apiConfig = {
      enabled: true,
      rateLimitWindowMs: 60000,
      rateLimitMaxRequests: 5,
      banDurationMinutes: 5,
    };
  }

  updateAppConfig(loadedConfig);
  rememberLoadedConfig(source, rawLoaded);
  console.log(`[Config] Config loaded & applied successfully from ${source}`);
}

export function loadConfigFromStorage() {
  try {
    const stored = db.prepare('SELECT value FROM server_config WHERE key = ?').get('app_config') as any;
    if (stored && stored.value) {
      const parsedConfig = JSON.parse(stored.value) as AppConfig;
      if (parsedConfig && Array.isArray(parsedConfig.terms) && Array.isArray(parsedConfig.channels)) {
        applyLoadedConfig(parsedConfig, "SQLite");
      }
    }
  } catch (e) {
    console.error("[Storage] Failed to read config from SQLite:", e);
  }
}

export async function loadConfigFromSupabase() {
  loadConfigFromStorage();

  if (!supabase || !supabaseAnonKey || supabaseAnonKey.includes('dummy')) return;
  try {
    const { data, error } = await supabase
      .from('app_config')
      .select('config')
      .eq('id', 1)
      .single();
      
    if (error) {
      if (error.code === 'PGRST116') {
        const { error: insertError } = await supabase.from('app_config').insert([{ id: 1, config: encodeConfigSecrets(appConfig, lastKnownConfig) }]);
        if (!insertError) { lastKnownConfig = encodeConfigSecrets(appConfig, lastKnownConfig); remoteConfigKnown = true; }
      } else if (!error.message.includes('relation "app_config" does not exist')) {
        console.error("Error loading config from Supabase:", error);
      }
    } else if (data && data.config) {
      applyLoadedConfig(data.config as AppConfig, "Supabase");

      try {
        db.prepare(`
          INSERT INTO server_config (key, value) VALUES ('app_config', ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value
        `).run(JSON.stringify(encodeConfigSecrets(appConfig, lastKnownConfig)));
      } catch (e) {
        console.error("[Storage] Failed to sync Supabase config to SQLite:", e);
      }
    }
  } catch (err) {
    console.error("Failed to load/repair config from Supabase", err);
  }
}

// Call loadConfigFromStorage immediately so config and credentials are ready on startup
loadConfigFromStorage();

export async function saveConfigToSupabase(newConfig: AppConfig) {
  if (configSecretsUnreadable) {
    console.error('[Config] حفظ الإعدادات ممنوع: توجد بيانات اعتماد مشفرة تعذر فكها. تحقق من CREDENTIAL_ENCRYPTION_KEY.');
    return false;
  }
  try {
    db.prepare(`
      INSERT INTO server_config (key, value) VALUES ('app_config', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(JSON.stringify(encodeConfigSecrets(newConfig, lastKnownConfig)));
  } catch (e) {
    console.error("[Storage] Failed to save config to SQLite:", e);
  }

  if (!supabase || !supabaseAnonKey || supabaseAnonKey.includes('dummy')) return true;
  try {
    return await saveConfigRemote(newConfig);
  } catch (err) {
    console.error("Failed to save config to Supabase", err);
    return false;
  }
}
