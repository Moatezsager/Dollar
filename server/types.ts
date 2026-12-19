export interface RateMap {
  [key: string]: number;
}

export interface LastChangedMap {
  [key: string]: string;
}

export interface Rates {
  official: RateMap;
  parallel: RateMap;
  previousOfficial: RateMap;
  previousParallel: RateMap;
  lastUpdated: string;
  lastChanged: {
    official: LastChangedMap;
    parallel: LastChangedMap;
  };
}

export interface HistoryPoint {
  time: string;
  aggregation?: 'daily';
  observed?: { parallel: string[]; official: string[] };
  usdParallel: number;
  usdOfficial: number;
  ratesParallel?: RateMap;
  ratesOfficial?: RateMap;
}

export interface AppConfig {
  channels: string[];
  terms: {
    id: string;
    name: string;
    regex: string;
    min: number;
    max: number;
    isInverse: boolean;
    flag: string;
  }[];
  telegramApiId?: number;
  telegramApiHash?: string;
  telegramSessionString?: string;
  telegramBotToken?: string;
  telegramAdminChatId?: string;
  telegramPostChannel?: string;
  telegramAutoPost?: boolean;
  telegramTemplateStyle?: string;
  enableHttpScraper?: boolean;
  enableUserTracking?: boolean;
  facebookPageId?: string;
  facebookAccessToken?: string;
  facebookAutoPost?: boolean;
  whatsappAuth?: Record<string, string>;
  apiConfig?: {
    enabled: boolean;
    rateLimitWindowMs: number;
    rateLimitMaxRequests: number;
    banDurationMinutes: number;
  };
  // Developer-API keys/alerts. Keys are SHA-256 hashes only, never plaintext;
  // stripped from every admin-safe config response (see getAdminSafeConfig).
  developerApi?: {
    keys: {
      id: string; name: string; hash: string; scopes: string[];
      quotaPerMinute: number; expiresAt: string | null; createdAt: string;
      lastUsedAt: string | null; revokedAt: string | null; requestCount: number;
      expiryWarnedAt?: string | null;
    }[];
    alerts: { id: string; type: string; message: string; createdAt: string; acknowledged: boolean }[];
    alertConfig: { enabled: boolean; authFailureThreshold: number; quotaThreshold: number; expiryWarningDays: number };
  };
}

export interface PriceChangeLog {
  id: string;
  currencyCode: string;
  currencyName: string;
  oldPrice: number;
  newPrice: number;
  source: string;
  timestamp: string;
}

export interface CurrencyStat {
  high: number;
  low: number;
  sum: number;
  count: number;
  startPrice: number;
}

export interface ChannelStatusInfo {
  last_scrape_attempt: number;
  last_post_time: number;
  status: 'active' | 'stale' | 'error';
  messages_processed: number;
}

export interface LiveFeedMessage {
  id: string;
  channel: string;
  text: string;
  time: number;
  status: 'processed' | 'skipped' | 'error';
  extractedRates?: { code: string; value: number }[];
  error?: string;
}

export interface VisitorPageEntry {
  path: string;
  views: number;
  lastSeenAt: string;
}

/**
 * One record per validated client deviceId (see tracking/logs contract).
 * Timestamps are ISO strings; the `*At` twins are epoch milliseconds for
 * consumers that parse numbers. Location is the network's country from
 * the visitor IP, never GPS and never a city: `locationCity` and
 * `locationRegion` are retained for contract compatibility and are
 * always empty; `locationAccuracy` is 'country' on success.
 */
export interface DeviceLogEntry {
  id: string;
  deviceId: string;
  ip: string;
  userAgent: string;
  timestamp: string;
  deviceType: string;
  deviceName: string;
  deviceModel?: string;
  deviceVendor?: string;
  modelSource?: 'browser';
  location?: string;
  locationStatus?: 'pending' | 'approximate' | 'local' | 'unavailable' | 'limited';
  locationAccuracy?: 'city' | 'country' | 'local' | 'unavailable' | 'limited' | 'pending';
  locationCountry?: string;
  locationCountryCode?: string;
  locationRegion?: string;
  locationCity?: string;
  networkProvider?: string;
  networkAsn?: string;
  os?: string;
  osName?: string;
  osVersion?: string;
  browser?: string;
  browserName?: string;
  browserVersion?: string;
  language?: string;
  screenWidth?: number | null;
  screenHeight?: number | null;
  /** Socket connections (tabs/reconnects included). */
  connections?: number;
  /** Sessions: a connect after 30+ minutes away, or the first ever. */
  visits?: number;
  pageViews?: number;
  currentPage?: string | null;
  pages?: VisitorPageEntry[];
  firstVisit?: string;
  lastVisit?: string;
  isOnline?: boolean;
  activeSockets?: number;
  last_active?: string;
}
