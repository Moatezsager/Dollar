import React, { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "motion/react";
import { 
  Zap, 
  X, 
  RefreshCw, 
  DownloadCloud, 
  CheckCircle2, 
  Save, 
  ArrowUpRight, 
  ArrowDownRight, 
  Coins, 
  Banknote, 
  CheckSquare, 
  Square,
  Filter,
  AlertTriangle
} from 'lucide-react';
import { format } from "date-fns";

const GOLD_METAL_IDS = [
  "GOLD_CAST_18",
  "GOLD_EXT_18",
  "GOLD_EXT_21",
  "GOLD_SCRAP_18",
  "GOLD_SCRAP_21",
  "GOLD_CAST_24",
  "GOLD_LIRA_8G",
  "GOLD_LIRA_14G",
  "GOLD_MUJARA_14G",
  "GOLD_OUNCE_24",
  "SILVER_CAST_1000",
  "SILVER_BAR"
];

// Fallback metadata for all parallel currencies and instruments
const CURRENCY_METADATA: Record<string, { name: string; flag?: string }> = {
  USD: { name: "دولار أمريكي (كاش)", flag: "us" },
  USD_CHECKS: { name: "دولار أمريكي (صكوك)", flag: "us" },
  USD_JBANK: { name: "صكوك الجمهورية", flag: "us" },
  USD_BCD: { name: "صكوك التجارة", flag: "us" },
  USD_NCB: { name: "صكوك التجاري", flag: "us" },
  USD_AB: { name: "صكوك الأمان", flag: "us" },
  USD_WB: { name: "صكوك الوحدة", flag: "us" },
  EUR: { name: "يورو", flag: "eu" },
  GBP: { name: "جنيه إسترليني", flag: "gb" },
  TND: { name: "دينار تونسي", flag: "tn" },
  TRY: { name: "ليرة تركية", flag: "tr" },
  EGP: { name: "جنيه مصري", flag: "eg" },
  USD_TR: { name: "حوالات تركيا", flag: "tr" },
  USD_AE: { name: "حوالات دبي", flag: "ae" },
  USD_CN: { name: "حوالات الصين", flag: "cn" },
  AED: { name: "درهم إماراتي", flag: "ae" },
  SAR: { name: "ريال سعودي", flag: "sa" },
  QAR: { name: "ريال قطري", flag: "qa" },
  JOD: { name: "دينار أردني", flag: "jo" },
  BHD: { name: "دينار بحريني", flag: "bh" },
  KWD: { name: "دينار كويتي", flag: "kw" },
  CNY: { name: "يوان صيني", flag: "cn" },
  GOLD_EXT_18: { name: "ذهب خارجي 18", flag: "gold" },
  GOLD_EXT_21: { name: "ذهب خارجي 21", flag: "gold" },
  GOLD_SCRAP_18: { name: "ذهب كسر 18", flag: "gold" },
  GOLD_SCRAP_21: { name: "ذهب كسر 21", flag: "gold" },
  GOLD_CAST_18: { name: "ذهب مسبوك 18", flag: "gold" },
  GOLD_CAST_24: { name: "ذهب مسبوك 24", flag: "gold" },
  GOLD_LIRA_8G: { name: "ليرة ذهب 8 جرام", flag: "gold" },
  GOLD_LIRA_14G: { name: "ليرة ذهب 14 جرام", flag: "gold" },
  GOLD_MUJARA_14G: { name: "مجارة ذهب 14", flag: "gold" },
  GOLD_OUNCE_24: { name: "أوقية ذهب 24", flag: "gold" },
  SILVER_CAST_1000: { name: "مسبوك فضة", flag: "silver" },
  SILVER_BAR: { name: "سبائك فضة", flag: "silver" }
};

interface ExtractedRateDetail {
  priceType: 'buy' | 'single' | 'sell_fallback';
  buyPrice?: number;
  sellPrice?: number;
}

function formatAdminPrice(val: number): string {
  if (!Number.isFinite(val)) return '0';
  if (Number.isInteger(val)) return String(val);
  return String(Number(val.toFixed(4)));
}

interface AdminAIProps {
  token: string;
  config: any;
  setError: (msg: string) => void;
  setSuccess: (msg: string) => void;
  onSaved?: () => void;
  triggerRefresh?: () => void;
  decodeData: (data: string) => any;
}

export function AdminAI({ token, config, setError, setSuccess, onSaved, decodeData }: AdminAIProps) {
  const [aiText, setAiText] = useState("");
  const [extractedRates, setExtractedRates] = useState<Record<string, number> | null>(null);
  const [extractedDates, setExtractedDates] = useState<Record<string, string> | null>(null);
  const [extractedDetails, setExtractedDetails] = useState<Record<string, ExtractedRateDetail>>({});
  const [unmatchedLines, setUnmatchedLines] = useState<string[]>([]);
  const [duplicateCount, setDuplicateCount] = useState(0);
  const [draftInputs, setDraftInputs] = useState<Record<string, string>>({});
  const [currentRates, setCurrentRates] = useState<Record<string, number>>({});
  const [aiLoading, setAiLoading] = useState(false);
  const [filterTodayOnly, setFilterTodayOnly] = useState(true);
  const [publishToSocial, setPublishToSocial] = useState(false);
  const [activeCategory, setActiveCategory] = useState<'text' | 'currencies' | 'gold'>('text');
  const tableRef = useRef<HTMLElement | null>(null);

  // Auto-fetch latest rates on mount
  useEffect(() => {
    fetchCurrentRates().catch(() => {});
  }, []);

  const fetchCurrentRates = async (): Promise<Record<string, number>> => {
    try {
      const res = await fetch(`/api/rates?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        const data = typeof json === 'string' ? decodeData(json) : json;
        if (data && (data.parallel || data.rates)) {
          const parallelRates = data.parallel || data.rates || {};
          setCurrentRates(parallelRates);
          return parallelRates;
        }
      }
    } catch (err) {
      console.error("Failed to fetch current rates", err);
    }
    return currentRates;
  };

  const scrollToTable = () => {
    setTimeout(() => {
      if (tableRef.current) {
        tableRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 150);
  };

  const processExtractedData = (rates: Record<string, number>, dates: Record<string, string> | undefined) => {
    // If user disabled date filter OR if extracted rates don't have explicit date stamps (like manual text paste)
    const hasAnyExplicitDate = dates && Object.values(dates).some(d => Boolean(d));
    if (!filterTodayOnly || !hasAnyExplicitDate) {
      setExtractedRates(rates);
      if (dates) setExtractedDates(dates);
      return true;
    }

    const filteredRates: Record<string, number> = {};
    const filteredDates: Record<string, string> = {};
    let hasAny = false;
    const today = new Date();
    
    Object.keys(rates).forEach(key => {
      const dateStr = dates?.[key];
      if (dateStr) {
        const date = new Date(dateStr);
        if (date.getDate() === today.getDate() &&
            date.getMonth() === today.getMonth() &&
            date.getFullYear() === today.getFullYear()) {
          filteredRates[key] = rates[key];
          filteredDates[key] = dateStr;
          hasAny = true;
        }
      } else {
        // If an item has no date, retain it
        filteredRates[key] = rates[key];
        hasAny = true;
      }
    });
    
    if (!hasAny) {
      return false;
    }
    setDraftInputs({});
    setExtractedRates(filteredRates);
    setExtractedDates(filteredDates);
    return true;
  };

  const handleAIExtract = async () => {
    if (!aiText.trim()) return;
    setAiLoading(true);
    setError("");
    setSuccess("");
    try {
      await fetchCurrentRates();
      const res = await fetch("/api/admin/extract", {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ text: aiText })
      });
      const data = await res.json();
      setUnmatchedLines(Array.isArray(data.unmatchedLines) ? data.unmatchedLines : []);
      setDuplicateCount(typeof data.duplicateCount === 'number' ? data.duplicateCount : 0);
      setExtractedDetails(data.extractedDetails && typeof data.extractedDetails === 'object' ? data.extractedDetails : {});

      if (data.success && data.extractedRates) {
        setDraftInputs({});
        const hasData = processExtractedData(data.extractedRates, data.extractedDates);
        if (hasData) {
          setActiveCategory('text');
          const count = Object.keys(data.extractedRates).length;
          setSuccess(`تم استخراج ${count} سعر بنجاح مع اعتماد أسعار الشراء`);
          scrollToTable();
        } else {
          setError("لم يتم العثور على أسعار مطابقة");
        }
      } else {
        setExtractedRates(null);
        setExtractedDates(null);
        setError(data.message || "فشل استخراج الأسعار");
      }
    } catch (err) {
      setError("خطأ في الاتصال بخادم الاستخراج");
    }
    setAiLoading(false);
  };

  const handleEssaleExtract = async () => {
    setAiLoading(true);
    setError("");
    setSuccess("");
    try {
      await fetchCurrentRates();
      const res = await fetch("/api/admin/fetch-essale", {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        }
      });
      const data = await res.json();
      setExtractedDetails({});
      setUnmatchedLines([]);
      setDuplicateCount(0);
      setDraftInputs({});
      if (data.success && data.extractedRates) {
        const hasData = processExtractedData(data.extractedRates, data.extractedDates);
        if (hasData) {
          setActiveCategory('text');
          setSuccess("تم جلب الأسعار من تطبيق الصراف بنجاح");
          scrollToTable();
        } else {
          setError("لم يتم العثور على أسعار بتاريخ اليوم");
        }
      } else {
        setError(data.message || "فشل جلب الأسعار");
      }
    } catch (err) {
      setError("خطأ في الاتصال بخادم الصراف");
    }
    setAiLoading(false);
  };

  // Load All Parallel Currencies for fast manual updating
  const handleLoadCurrencies = async () => {
    setAiLoading(true);
    setError("");
    setSuccess("");
    try {
      const liveRates = await fetchCurrentRates();
      const termsList = config?.terms && config.terms.length > 0 ? config.terms : [];
      const newRates: Record<string, number> = {};

      if (termsList.length > 0) {
        termsList.forEach((t: any) => {
          const isMetal = t.id === "GOLD" || t.id.startsWith("GOLD_") || t.id.startsWith("SILVER_") || t.flag === "gold" || t.flag === "silver";
          if (!isMetal && t.id !== "OFFICIAL_USD") {
            const val = liveRates[t.id] ?? currentRates[t.id] ?? 0;
            newRates[t.id] = typeof val === 'number' ? val : parseFloat(val) || 0;
          }
        });
      }

      // Also ensure standard currencies are always present even if config is empty
      const defaultCodes = [
        "USD", "EUR", "GBP", "TND", "TRY", "EGP", 
        "USD_CHECKS", "USD_JBANK", "USD_BCD", "USD_NCB", "USD_AB", "USD_WB",
        "USD_TR", "USD_AE", "USD_CN", "AED", "SAR", "QAR", "JOD", "BHD", "KWD", "CNY"
      ];
      defaultCodes.forEach(code => {
        if (newRates[code] === undefined) {
          const val = liveRates[code] ?? currentRates[code] ?? 0;
          newRates[code] = typeof val === 'number' ? val : parseFloat(val) || 0;
        }
      });

      const loadedEntriesCount = Object.keys(newRates).length;
      Object.entries(newRates).forEach(([code, val]) => {
        if (!Number.isFinite(val) || val <= 0) {
          (newRates as any)[`_skip_${code}`] = true;
        }
      });

      setExtractedRates(newRates);
      setExtractedDates(null);
      setExtractedDetails({});
      setUnmatchedLines([]);
      setDuplicateCount(0);
      setDraftInputs({});
      setPublishToSocial(false);
      setActiveCategory('currencies');
      setSuccess(`تم عرض جميع أسعار العملات (${loadedEntriesCount} عملة) من قاعدة البيانات لتعديلها`);
      scrollToTable();
    } catch (err) {
      setError("فشل تحميل أسعار العملات الموازية");
    }
    setAiLoading(false);
  };

  // Load All Gold & Metals for fast manual updating
  const handleLoadGold = async () => {
    setAiLoading(true);
    setError("");
    setSuccess("");
    try {
      const liveRates = await fetchCurrentRates();
      const newRates: Record<string, number> = {};

      GOLD_METAL_IDS.forEach(id => {
        const val = liveRates[id] ?? currentRates[id] ?? 0;
        const parsed = typeof val === 'number' ? val : parseFloat(val) || 0;
        newRates[id] = parsed;
      });
      Object.entries(newRates).forEach(([code, val]) => {
        if (!Number.isFinite(val) || val <= 0) {
          (newRates as any)[`_skip_${code}`] = true;
        }
      });

      setExtractedRates(newRates);
      setExtractedDates(null);
      setExtractedDetails({});
      setUnmatchedLines([]);
      setDuplicateCount(0);
      setDraftInputs({});
      setPublishToSocial(false);
      setActiveCategory('gold');
      setSuccess(`تم عرض جميع أصناف الذهب والمعادن (${GOLD_METAL_IDS.length} أصناف) من قاعدة البيانات`);
      scrollToTable();
    } catch (err) {
      setError("فشل تحميل أصناف الذهب والمعادن");
    }
    setAiLoading(false);
  };

  const handleSelectAll = (select: boolean) => {
    if (!extractedRates) return;
    const newRates = { ...extractedRates };
    Object.keys(extractedRates).forEach(k => {
      if (!k.startsWith('_')) {
        if (select) {
          delete (newRates as any)[`_skip_${k}`];
        } else {
          (newRates as any)[`_skip_${k}`] = true;
        }
      }
    });
    setExtractedRates(newRates);
  };

  const handleAISave = async () => {
    if (!extractedRates) return;
    
    const updatesToSend: Record<string, number> = {};
    for (const [k, v] of Object.entries(extractedRates)) {
      if (k.startsWith('_') || (extractedRates as any)[`_skip_${k}`]) continue;
      const term = config?.terms?.find((t: any) => t.id === k);
      const displayName = term?.name || CURRENCY_METADATA[k]?.name || k;
      if (draftInputs[k] !== undefined) {
        const draftNum = parseFloat(draftInputs[k]);
        if (!draftInputs[k].trim() || !Number.isFinite(draftNum) || draftNum <= 0) {
          setError(`يرجى إدخال سعر صحيح أكبر من صفر للصنف: ${displayName}`);
          return;
        }
        updatesToSend[k] = draftNum;
      } else {
        const numVal = typeof v === 'number' ? v : parseFloat(String(v));
        if (!Number.isFinite(numVal) || numVal <= 0) {
          setError(`يرجى إدخال سعر صحيح أكبر من صفر للصنف: ${displayName}`);
          return;
        }
        updatesToSend[k] = numVal;
      }
    }

    if (Object.keys(updatesToSend).length === 0) {
      setError("لم يتم تحديد أي أسعار للتحديث، يرجى تحديد العملات المراد تعديلها");
      return;
    }

    setAiLoading(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/admin/rates", {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          updates: updatesToSend,
          isManual: true,
          publishToSocial,
          queueAfterSave: true
        })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setSuccess(
          data.message ||
          `تم حفظ ${Object.keys(updatesToSend).length} سعر في قاعدة البيانات وتحديث شاشات الزوار مباشرة`
        );
        setExtractedRates(null);
        setExtractedDates(null);
        setExtractedDetails({});
        setUnmatchedLines([]);
        setDuplicateCount(0);
        setDraftInputs({});
        setPublishToSocial(false);
        setAiText("");
        await fetchCurrentRates();
        onSaved?.();
      } else {
        setError(
          data?.message ||
          (res.status === 408
            ? "انتهت مهلة الحفظ، يرجى إعادة المحاولة"
            : "تعذر حفظ الأسعار في قاعدة البيانات")
        );
      }
    } catch (err) {
      setError("خطأ في الاتصال بالسيرفر أثناء الحفظ");
    }
    setAiLoading(false);
  };

  const handlePriceInputChange = (key: string, raw: string) => {
    const checkTrio = ['USD_CHECKS', 'USD_JBANK', 'USD_NCB'];
    setDraftInputs(prev => {
      const next = { ...prev, [key]: raw };
      if (checkTrio.includes(key)) {
        for (const sibling of checkTrio) {
          if (sibling !== key && extractedRates && extractedRates[sibling] !== undefined) {
            next[sibling] = raw;
          }
        }
      }
      return next;
    });
    const parsed = parseFloat(raw);
    if (!Number.isNaN(parsed) && Number.isFinite(parsed) && parsed >= 0) {
      const updated = { ...extractedRates, [key]: parsed };
      if (checkTrio.includes(key)) {
        for (const sibling of checkTrio) {
          if (updated[sibling] !== undefined) updated[sibling] = parsed;
        }
      }
      setExtractedRates(updated as Record<string, number>);
    }
  };

  const handleToggleItem = (key: string, checked: boolean) => {
    if (!extractedRates) return;
    const newRates = { ...extractedRates };
    if (!checked) (newRates as any)[`_skip_${key}`] = true;
    else delete (newRates as any)[`_skip_${key}`];
    setExtractedRates(newRates);
  };

  const selectedCount = extractedRates 
    ? Object.keys(extractedRates).filter(k => !k.startsWith('_') && !(extractedRates as any)[`_skip_${k}`]).length
    : 0;

  const totalCount = extractedRates 
    ? Object.keys(extractedRates).filter(k => !k.startsWith('_')).length
    : 0;

  const buyCount = extractedRates
    ? Object.keys(extractedRates).filter(k => !k.startsWith('_') && extractedDetails[k]?.priceType === 'buy').length
    : 0;

  return (
    <motion.div 
      key="ai"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      className="space-y-6"
    >
      {/* Quick Manual Update Bar: Currencies & Gold */}
      <section className="bg-white/[0.02] border border-slate-800/60 rounded-[2rem] p-6 md:p-8 relative overflow-hidden">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6">
          <div>
            <h2 className="text-xl md:text-2xl font-black text-white flex items-center gap-3">
              <Filter className="w-6 h-6 text-amber-400" />
              تحديث وإدخال الأسعار يدوياً
            </h2>
            <p className="text-sm text-slate-400 mt-1">
              اختر الفئة لعرض جميع أسعارها وتعديلها يدوياً مع إمكانية تحديد أو استثناء أي صنف قبل الحفظ:
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <button
            onClick={handleLoadCurrencies}
            disabled={aiLoading}
            className={`p-5 rounded-2xl border transition-all flex flex-col xl:flex-row items-start xl:items-center justify-between gap-4 group text-right ${
              activeCategory === 'currencies' && extractedRates
                ? 'bg-emerald-500/10 border-emerald-500/40 shadow-lg shadow-emerald-950/40'
                : 'bg-black/30 border-slate-700/50 hover:border-emerald-500/30 hover:bg-white/[0.03]'
            }`}
          >
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                <Banknote className="w-6 h-6" />
              </div>
              <div>
                <div className="font-black text-white text-base group-hover:text-emerald-300 transition-colors">
                  أسعار عملات موازي
                </div>
                <div className="text-xs text-slate-400 mt-0.5">
                  عرض جميع العملات الموازية، الصكوك والحوالات
                </div>
              </div>
            </div>
            <span className="shrink-0 text-xs font-bold px-3 py-1.5 rounded-xl bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
              عرض العملات
            </span>
          </button>

          <button
            onClick={handleLoadGold}
            disabled={aiLoading}
            className={`p-5 rounded-2xl border transition-all flex flex-col xl:flex-row items-start xl:items-center justify-between gap-4 group text-right ${
              activeCategory === 'gold' && extractedRates
                ? 'bg-amber-500/10 border-amber-500/40 shadow-lg shadow-amber-950/40'
                : 'bg-black/30 border-slate-700/50 hover:border-amber-500/30 hover:bg-white/[0.03]'
            }`}
          >
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                <Coins className="w-6 h-6" />
              </div>
              <div>
                <div className="font-black text-white text-base group-hover:text-amber-300 transition-colors">
                  أسعار الذهب والمعادن
                </div>
                <div className="text-xs text-slate-400 mt-0.5">
                  عرض كل الذهب (مسبوك، كسر، خارجي، ليرات، فضة)
                </div>
              </div>
            </div>
            <span className="shrink-0 text-xs font-bold px-3 py-1.5 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-500/30">
              عرض الذهب
            </span>
          </button>
        </div>
      </section>

      {/* Text Extractor Card */}
      <section className="bg-white/[0.02] border border-slate-800/60 rounded-[2rem] p-6 md:p-8 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-96 h-96 bg-emerald-500/5 blur-[100px] rounded-full pointer-events-none"></div>
        <div className="absolute bottom-0 left-0 w-64 h-64 bg-blue-500/5 blur-[80px] rounded-full pointer-events-none"></div>
        
        <div className="flex flex-col md:flex-row items-start md:items-center gap-6 mb-6 relative">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-emerald-500/20 to-blue-500/20 flex items-center justify-center border border-emerald-500/20 shrink-0">
            <Zap className="w-8 h-8 text-emerald-400" />
          </div>
          <div className="flex-1">
            <h2 className="text-2xl font-black text-white mb-1">استخراج الأسعار من النصوص</h2>
            <p className="text-sm text-slate-400 leading-relaxed">
              الصق نص أسعار السوق أو قائمة الذهب والفضة والحوالات، وسيتم التعرف على الأسعار المختصرة واختيار <span className="text-emerald-400 font-bold">سعر الشراء</span> تلقائياً عند وجود أسعار شراء وبيع.
            </p>
          </div>
        </div>

        <div className="relative">
          <textarea
            value={aiText}
            onChange={(e) => setAiText(e.target.value)}
            placeholder={`الصق النص هنا... مثال:\nأوقية 24 وزن 31.10 جرام = 44460\nسبائك فضة (نادر التركية) = 16.55\nذهب مسبوك 18 = 1050\nحوالة تركيا = شراء 11.62 | بيع 11.6175\nدولار أمريك... = شراء 11.53 | بيع 11.5275\nجنيه است... = شراء 14.75 | بيع 14.73`}
            className="w-full h-48 bg-black/40 border border-slate-700/50 rounded-2xl p-5 text-sm text-white focus:outline-none focus:border-emerald-500/40 focus:ring-1 focus:ring-emerald-500/20 transition-all resize-y font-mono leading-relaxed placeholder:text-zinc-600 placeholder:font-sans"
            dir="auto"
          />
          {aiText && (
            <button
              type="button"
              aria-label="مسح النص"
              onClick={() => { setAiText(''); setExtractedRates(null); setExtractedDetails({}); setUnmatchedLines([]); setDuplicateCount(0); setDraftInputs({}); setPublishToSocial(false); }}
              className="absolute top-3 left-3 w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 transition-all flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
          <button
            onClick={handleAIExtract}
            disabled={aiLoading || !aiText.trim()}
            className="w-full py-4 rounded-2xl bg-gradient-to-l from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 disabled:from-zinc-800 disabled:to-zinc-800 disabled:text-zinc-600 text-black font-black transition-all flex items-center justify-center gap-3 shadow-lg shadow-emerald-900/30 disabled:shadow-none active:scale-[0.98]"
          >
            {aiLoading && !extractedRates ? (
              <>
                <RefreshCw className="w-5 h-5 animate-spin" />
                <span>جاري التحليل والاستخراج...</span>
              </>
            ) : (
              <>
                <Zap className="w-5 h-5" />
                <span>استخراج الأسعار من النص</span>
              </>
            )}
          </button>
          <button
            onClick={handleEssaleExtract}
            disabled={aiLoading}
            className="w-full py-4 rounded-2xl bg-gradient-to-l from-blue-600 to-blue-500 hover:from-blue-500 hover:to-blue-400 disabled:from-zinc-800 disabled:to-zinc-800 disabled:text-zinc-600 text-white font-black transition-all flex items-center justify-center gap-3 shadow-lg shadow-blue-900/30 disabled:shadow-none active:scale-[0.98]"
          >
            {aiLoading && !extractedRates ? (
              <>
                <RefreshCw className="w-5 h-5 animate-spin" />
                <span>جاري الجلب...</span>
              </>
            ) : (
              <>
                <DownloadCloud className="w-5 h-5" />
                <span>جلب الأسعار من تطبيق الصراف</span>
              </>
            )}
          </button>
        </div>
        
        <label className="flex items-center gap-2 cursor-pointer text-sm text-slate-300 hover:text-white transition-colors mt-4">
          <input
            type="checkbox"
            className="w-4 h-4 rounded accent-emerald-500 cursor-pointer"
            checked={filterTodayOnly}
            onChange={(e) => setFilterTodayOnly(e.target.checked)}
          />
          استخراج وجلب أسعار اليوم فقط (عند توفر تواريخ في النص)
        </label>

        {unmatchedLines.length > 0 && (
          <div className="mt-4 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 text-xs text-amber-200/90 space-y-1.5">
            <div className="flex items-center gap-2 font-bold text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>سطور لم يتم التعرف عليها ({unmatchedLines.length}):</span>
            </div>
            <ul className="space-y-1 pr-6 list-disc font-mono text-[11px] text-amber-100/80" dir="auto">
              {unmatchedLines.slice(0, 8).map((line, idx) => (
                <li key={idx} className="truncate">{line}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Rates Table Section */}
      <AnimatePresence>
        {extractedRates && Object.keys(extractedRates).length > 0 && (
          <motion.section
            ref={tableRef as any}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="bg-white/[0.02] border border-slate-800/60 rounded-[2rem] overflow-hidden scroll-mt-6"
          >
            <div className="p-5 sm:p-6 border-b border-slate-800/60 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-lg font-black text-white flex items-center gap-2.5">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                  <span>
                    {activeCategory === 'currencies' && 'جدول أسعار العملات الموازية'}
                    {activeCategory === 'gold' && 'جدول أسعار الذهب والمعادن'}
                    {activeCategory === 'text' && 'الأسعار المستخرجة من النص'}
                  </span>
                </h3>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400 tabular-nums">
                  <span>تم تحديد {selectedCount} من {totalCount}</span>
                  {buyCount > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-emerald-400 font-semibold">أسعار شراء معتمدة: {buyCount}</span>
                    </>
                  )}
                  {duplicateCount > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>بنود مكررة مدمجة: {duplicateCount}</span>
                    </>
                  )}
                </div>
              </div>
              <div className="flex gap-2 items-center flex-wrap">
                <button
                  type="button"
                  onClick={() => handleSelectAll(true)}
                  className="flex items-center gap-1.5 min-h-[40px] text-xs text-emerald-400 hover:text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 px-3.5 py-2 rounded-xl border border-emerald-500/20 transition-all font-bold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  تحديد الكل
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectAll(false)}
                  className="flex items-center gap-1.5 min-h-[40px] text-xs text-slate-400 hover:text-white bg-white/5 hover:bg-white/10 px-3.5 py-2 rounded-xl border border-white/10 transition-all font-bold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  إلغاء تحديد الكل
                </button>
                <button
                  type="button"
                  onClick={() => { setExtractedRates(null); setExtractedDates(null); setExtractedDetails({}); setDraftInputs({}); setPublishToSocial(false); }}
                  className="min-h-[40px] text-xs text-rose-400 hover:text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 px-3.5 py-2 rounded-xl border border-rose-500/20 transition-all font-bold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  إغلاق الجدول
                </button>
              </div>
            </div>

            {/* Mobile Cards View */}
            <div className="md:hidden divide-y divide-white/[0.05]">
              {Object.entries(extractedRates)
                .filter(([k]) => !k.startsWith('_'))
                .map(([key, newValue]) => {
                  const numVal = newValue as number;
                  const currentVal = currentRates[key] || 0;
                  const diff = numVal - currentVal;
                  const isUp = diff > 0.0001;
                  const isDown = diff < -0.0001;
                  const isSkipped = !!(extractedRates as any)[`_skip_${key}`];
                  const term = config?.terms?.find((t: any) => t.id === key);
                  const meta = CURRENCY_METADATA[key];
                  const displayName = term ? term.name : (meta ? meta.name : key);
                  const detail = extractedDetails[key];
                  const inputValue = draftInputs[key] !== undefined ? draftInputs[key] : formatAdminPrice(numVal);

                  return (
                    <div
                      key={`mobile-${key}`}
                      className={`p-4 space-y-3 transition-opacity ${isSkipped ? 'opacity-40' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <label className="flex items-center gap-3 cursor-pointer min-w-0 flex-1">
                          <input
                            type="checkbox"
                            className="w-5 h-5 rounded accent-emerald-500 cursor-pointer shrink-0"
                            checked={!isSkipped}
                            onChange={(e) => handleToggleItem(key, e.target.checked)}
                          />
                          <div className="min-w-0">
                            <div className="font-bold text-white text-sm truncate">{displayName}</div>
                            <div className="text-[11px] text-zinc-500 font-mono">{key}</div>
                          </div>
                        </label>
                        {!isSkipped && Math.abs(diff) > 0.0001 && (
                          <div className={`inline-flex items-center gap-1 text-xs font-bold font-mono tabular-nums shrink-0 ${
                            isUp ? 'text-emerald-400' : 'text-rose-400'
                          }`}>
                            {isUp ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                            <span>{formatAdminPrice(Math.abs(diff))}</span>
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-3 items-center">
                        <div className="bg-black/30 border border-white/[0.05] rounded-xl px-3 py-2">
                          <div className="text-[11px] text-zinc-500 mb-0.5">السعر الحالي</div>
                          <div className="text-sm font-mono tabular-nums font-semibold text-zinc-300">
                            {currentVal > 0 ? formatAdminPrice(currentVal) : '—'}
                          </div>
                        </div>
                        <div>
                          <label className="sr-only" htmlFor={`mobile-price-${key}`}>{displayName}</label>
                          <input
                            id={`mobile-price-${key}`}
                            type="number"
                            step="any"
                            value={inputValue}
                            onChange={(e) => handlePriceInputChange(key, e.target.value)}
                            disabled={isSkipped}
                            className={`w-full min-h-[44px] text-center bg-black/50 border ${
                              isSkipped
                                ? 'border-transparent text-zinc-600'
                                : 'border-emerald-500/40 text-emerald-300 focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/20'
                            } rounded-xl px-3 py-2 text-sm font-black font-mono tabular-nums transition-all outline-none`}
                          />
                        </div>
                      </div>

                      {(detail?.priceType === 'buy' || detail?.priceType === 'sell_fallback' || (extractedDates && extractedDates[key])) && (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400 tabular-nums">
                          {detail?.priceType === 'buy' && (
                            <span className="text-emerald-400">
                              سعر الشراء{detail.sellPrice !== undefined ? ` · البيع ${formatAdminPrice(detail.sellPrice)}` : ''}
                            </span>
                          )}
                          {detail?.priceType === 'sell_fallback' && (
                            <span className="text-amber-400">سعر البيع (لم يتوفر شراء)</span>
                          )}
                          {extractedDates && extractedDates[key] && (
                            <span className="font-mono text-zinc-500">
                              {format(new Date(extractedDates[key]), "yyyy-MM-dd HH:mm")}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>

            {/* Desktop Table View */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-slate-800/60 text-[11px] text-zinc-500 font-black bg-black/20">
                    <th className="p-4 text-center w-12">تحديد</th>
                    <th className="p-4 text-right">العملة / الصنف</th>
                    <th className="p-4 text-center">السعر الحالي في النظام</th>
                    <th className="p-4 text-center">السعر الجديد (قابل للتعديل)</th>
                    <th className="p-4 text-center">تاريخ المصدر</th>
                    <th className="p-4 text-center">التغيير</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.03]">
                  {Object.entries(extractedRates)
                    .filter(([k]) => !k.startsWith('_'))
                    .map(([key, newValue]) => {
                      const numVal = newValue as number;
                      const currentVal = currentRates[key] || 0;
                      const diff = numVal - currentVal;
                      const isUp = diff > 0.0001;
                      const isDown = diff < -0.0001;
                      const isSkipped = !!(extractedRates as any)[`_skip_${key}`];
                      const term = config?.terms?.find((t: any) => t.id === key);
                      const meta = CURRENCY_METADATA[key];
                      const displayName = term ? term.name : (meta ? meta.name : key);
                      const detail = extractedDetails[key];
                      const inputValue = draftInputs[key] !== undefined ? draftInputs[key] : formatAdminPrice(numVal);

                      return (
                        <tr
                          key={key}
                          className={`transition-all ${isSkipped ? 'opacity-35 bg-white/[0.01]' : 'hover:bg-white/[0.02]'}`}
                        >
                          <td className="p-4 text-center">
                            <input
                              type="checkbox"
                              aria-label={`تحديد ${displayName}`}
                              className="w-4 h-4 rounded accent-emerald-500 cursor-pointer"
                              checked={!isSkipped}
                              onChange={(e) => handleToggleItem(key, e.target.checked)}
                            />
                          </td>
                          <td className="p-4">
                            <div className="flex items-center gap-3">
                              {term?.icon ? (
                                <img src={term.icon} className="w-6 h-6 rounded-full" alt={key} />
                              ) : (
                                <div className="w-6 h-6 rounded-full bg-slate-800 border border-slate-700/50 flex items-center justify-center text-[10px] text-emerald-400 font-bold">
                                  {key.substring(0, 2)}
                                </div>
                              )}
                              <div>
                                <div className="font-bold text-white text-sm">
                                  {displayName}
                                </div>
                                <div className="text-[11px] text-zinc-500 font-mono tracking-wider">{key}</div>
                              </div>
                            </div>
                          </td>
                          <td className="p-4 text-center">
                            <span className="text-zinc-400 font-mono tabular-nums text-sm font-semibold">
                              {currentVal > 0 ? formatAdminPrice(currentVal) : '—'}
                            </span>
                          </td>
                          <td className="p-4 text-center">
                            <div className="flex flex-col items-center gap-1">
                              <input
                                type="number"
                                step="any"
                                value={inputValue}
                                onChange={(e) => handlePriceInputChange(key, e.target.value)}
                                disabled={isSkipped}
                                className={`w-36 text-center bg-black/50 border ${
                                  isSkipped 
                                    ? 'border-transparent text-zinc-600' 
                                    : 'border-emerald-500/40 text-emerald-300 focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/20'
                                } rounded-xl px-3 py-2 text-sm font-black font-mono tabular-nums transition-all outline-none`}
                              />
                              {detail?.priceType === 'buy' && (
                                <span className="text-[11px] text-emerald-400/90 tabular-nums">
                                  شراء{detail.sellPrice !== undefined ? ` · البيع ${formatAdminPrice(detail.sellPrice)}` : ''}
                                </span>
                              )}
                              {detail?.priceType === 'sell_fallback' && (
                                <span className="text-[11px] text-amber-400/90">
                                  بيع (لم يتوفر شراء)
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="p-4 text-center">
                            <div className="text-xs text-zinc-500 font-mono tabular-nums">
                              {extractedDates && extractedDates[key] 
                                ? format(new Date(extractedDates[key]), "yyyy-MM-dd HH:mm") 
                                : <span className="text-zinc-600">—</span>}
                            </div>
                          </td>
                          <td className="p-4 text-center">
                            {!isSkipped && Math.abs(diff) > 0.0001 ? (
                              <div className={`inline-flex items-center gap-1 text-xs font-bold tabular-nums ${
                                isUp ? 'text-emerald-400' : 'text-rose-400'
                              }`}>
                                {isUp ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                                <span className="font-mono">{formatAdminPrice(Math.abs(diff))}</span>
                              </div>
                            ) : (
                              <span className="text-zinc-600 text-xs font-mono">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>

            <div className="p-5 sm:p-6 border-t border-slate-800/60 bg-black/30 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex flex-col gap-3 text-sm text-slate-300">
                <div>
                  سيتم حفظ <span className="text-emerald-400 font-black tabular-nums">{selectedCount}</span> أسعار محددة في قاعدة البيانات وتحديث شاشات الزوار مباشرة
                  {!publishToSocial && <span className="text-slate-400"> (إضافة إلى طابور النشر)</span>}
                </div>
                <label className="inline-flex items-center gap-2.5 cursor-pointer select-none rounded-xl border border-slate-700/60 bg-black/40 px-3.5 py-2.5 text-xs text-slate-300 hover:border-slate-600 hover:text-white transition-colors w-fit">
                  <input
                    type="checkbox"
                    checked={publishToSocial}
                    onChange={(e) => setPublishToSocial(e.target.checked)}
                    disabled={aiLoading}
                    className="w-4 h-4 rounded accent-emerald-500 cursor-pointer shrink-0"
                  />
                  <span>نشر التحديثات المحددة على منصات التواصل (تيليجرام وفيسبوك)</span>
                </label>
              </div>
              <div className="flex gap-3 w-full lg:w-auto">
                <button
                  type="button"
                  onClick={handleAISave}
                  disabled={aiLoading || selectedCount === 0}
                  className="flex-1 lg:flex-none px-8 py-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-black transition-all flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 disabled:opacity-40 disabled:shadow-none cursor-pointer"
                >
                  {aiLoading ? (
                    <RefreshCw className="w-5 h-5 animate-spin" />
                  ) : (
                    <Save className="w-5 h-5" />
                  )}
                  اعتماد وحفظ الأسعار المحددة
                </button>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
