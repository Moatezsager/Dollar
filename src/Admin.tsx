import React, { useState, useEffect, useRef } from "react";
import { AdminTelegramBot } from "./components/AdminTelegramBot";
import "./styles/admin.css";
import { ThemeToggle } from './components/ui/ThemeToggle';
import { useDialogAccessibility } from './hooks/useDialogAccessibility';
import { AdminAI } from "./components/AdminAI";
import { AdminAPI } from "./components/AdminAPI";
import { AdminReport } from "./components/AdminReport";
import { AdminTools } from "./components/AdminTools";

import { AdminWeeklyHarvest } from "./components/AdminWeeklyHarvest";
import { motion, AnimatePresence, MotionConfig } from "motion/react";
import { Eye, EyeOff, Edit2, Save, Trash2, ShieldCheck, LogOut, X, Lock, Users, Cpu, AlertTriangle, Terminal, ArrowLeftRight, CheckCircle2, RefreshCw, Globe, Zap, Search, Building2, Coins, Send, LayoutDashboard, Menu, BarChart3, Bell, Code2, Smartphone } from 'lucide-react';
import { format } from "date-fns";
import { ar } from "date-fns/locale";
import { logErrorToServer } from "./utils/logger";

import { safeStorage } from "./utils/storage";
import { decodeData } from "./utils/security";
import { io } from "socket.io-client";


interface Stats {
  onlineUsers: number;
  lastSuccessfulScrape: string | null;
  lastRateUpdate?: string | null;
  minutesSinceLastScrape: number | null;
  channelsCount: number;
  termsCount: number;
  serverUptime: number;
  serverStartTime: string;
  dbConnected?: boolean | null;
  memoryUsage: { rss: number; heapUsed: number; heapTotal: number };
  installs?: { total: number; today: number };
  telegramVisits?: { total: number; today: number };
  dbStats?: {
    parallelRatesCount: number;
    officialRatesCount: number;
    errorLogsCount: number;
    priceChangesCount: number;
  };
}




import { AdminCentralBank } from "./components/AdminCentralBank";

const formatAdminDate = (value?: string | null) => value && Number.isFinite(Date.parse(value))
  ? format(new Date(value), "dd MMM yyyy · HH:mm", { locale: ar }) : "غير متاح";

export default function Admin() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [token, setToken] = useState(() => {
    return safeStorage.getItem("adminToken") || "";
  });
  const [checkingSession, setCheckingSession] = useState(!!token);
  const [config, setConfig] = useState<any>(null);
  const [savedConfig, setSavedConfig] = useState('');
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [activeTab, setActiveTab] = useState<'dashboard' | 'bot' | 'cbl' | 'ai' | 'tools' | 'api' | 'report' | 'weekly-harvest'>('dashboard');
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const sidebarRef = useDialogAccessibility(isSidebarOpen, () => setIsSidebarOpen(false));


      
              
      

      
  
  

  useEffect(() => {
    if (!success) return;
    const timeout = setTimeout(() => setSuccess(""), 5000);
    return () => clearTimeout(timeout);
  }, [success]);

  
  
  
  const [connectionStatus, setConnectionStatus] = useState<'online' | 'offline' | 'checking'>('checking');

                    
  const fetchWithTimeout = async (resource: string, options: any = {}, timeout = 8000) => {
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(resource, {
        ...options,
        signal: controller.signal
      });
      clearTimeout(id);
      return response;
    } catch (error) {
      clearTimeout(id);
      throw error;
    }
  };

            
  useEffect(() => {
    if (!token) { setCheckingSession(false); return; }
    let cancelled = false;
    setCheckingSession(true);
    fetchData().catch(() => {}).finally(() => { if (!cancelled) setCheckingSession(false); });
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') fetchStats().catch(() => {});
    }, 30000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [token]);

  const navGroups = [
    { group: 'المتابعة', items: [
      { id: 'dashboard', label: 'نظرة عامة', icon: LayoutDashboard },
      { id: 'bot', label: 'البوت والتنبيهات', icon: Bell },
    ] },
    { group: 'الأسعار والمحتوى', items: [
      { id: 'cbl', label: 'المصرف المركزي', icon: Building2 },
      { id: 'weekly-harvest', label: 'حصاد الأسبوع', icon: BarChart3 },
    ] },
    { group: 'التكاملات', items: [
      { id: 'worker', label: 'لوحة Worker (الزوار والسجلات وواتساب وتلغرام)', icon: Send, href: 'https://lyd-index-worker.onrender.com/' },
      { id: 'ai', label: 'التحليل والاستخراج', icon: Zap },
      { id: 'api', label: 'واجهة API', icon: Code2 },
    ] },
    { group: 'الصيانة', items: [
      { id: 'report', label: 'تقرير Web', icon: Terminal },
      { id: 'tools', label: 'أدوات متقدمة', icon: Cpu },
    ] },
  ];
  const currentPage = navGroups.flatMap(group => group.items).find(item => item.id === activeTab)!;
  const [navSearch, setNavSearch] = useState('');
  const dirtyConfig = config !== null && JSON.stringify(config) !== savedConfig;
  const dirtyConfigRef = useRef(dirtyConfig);
  dirtyConfigRef.current = dirtyConfig;
  const renderNavigation = () => (
    <nav className="admin-navigation" aria-label="أقسام الإدارة">
      <label className="admin-nav-search">
        <Search size={17} aria-hidden="true" />
        <input aria-label="البحث في أقسام الإدارة" placeholder="ابحث عن قسم…" value={navSearch} onChange={event => setNavSearch(event.target.value)} />
      </label>
      {navGroups.map(group => {
        const items = group.items.filter(item => item.label.toLowerCase().includes(navSearch.trim().toLowerCase()));
        return items.length > 0 && (
          <div className="admin-nav-group" key={group.group}>
            <p>{group.group}</p>
            {items.map(item => (
              'href' in item && item.href ? (
                <a key={item.id} href={item.href} target="_blank" rel="noopener noreferrer" className="admin-nav-item">
                  <item.icon size={19} aria-hidden="true" /><span>{item.label}</span>
                </a>
              ) : (
              <button key={item.id} type="button" aria-current={activeTab === item.id ? 'page' : undefined}
                onClick={() => { setActiveTab(item.id as typeof activeTab); setIsSidebarOpen(false); }}
                className="admin-nav-item">
                <item.icon size={19} aria-hidden="true" /><span>{item.label}</span>
              </button>
              )
            ))}
          </div>
        );
      })}
    </nav>
  );

  useEffect(() => {
    if (!token) return;

    let socket: any = null;

    const connect = () => {
      try {
        socket = io('/', {
          auth: { token },
          transports: ['polling', 'websocket'],
          reconnectionAttempts: Infinity,
          reconnectionDelay: 2000,
          timeout: 15000
        });

        socket.emit('join_admin');

        socket.on('online_count', (data: any) => {
          setStats(prev => prev ? { ...prev, onlineUsers: data.count } : null);
        });

        
        socket.on('config_update', (data: any) => {
          if (data.config?.channels && !dirtyConfigRef.current) {
            setConfig(data.config);
            setSavedConfig(JSON.stringify(data.config));
          }
        });

        socket.on('admin_auth_error', handleLogout);

        socket.on('connect_error', (err: any) => {
          if (err?.message === 'ADMIN_UNAUTHORIZED') handleLogout();
          console.warn('Admin Socket.io connection notice:', err?.message || err);
        });

      } catch (err) {
        console.warn('Socket.io initialization notice:', err);
      }
    };

    connect();

    return () => {
      if (socket) {
        socket.removeAllListeners();
        socket.disconnect();
      }
    };
  }, [token]);

  const fetchData = async () => {
    setLoading(true);
    await Promise.all([fetchConfig(), fetchStats()]);
    setLoading(false);
  };



  const fetchConfig = async () => {
    try {
      const res = await fetchWithTimeout("/api/admin/config", {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        if (!dirtyConfigRef.current) {
          setConfig(data);
          setSavedConfig(JSON.stringify(data));
        }
        setIsLoggedIn(true);
      } else if (res.status === 401 || res.status === 403) {
        handleLogout();
      } else {
        setError("تعذر تحميل إعدادات الإدارة. أعد المحاولة دون تغيير بيانات الدخول.");
      }
    } catch (err) {
      setError("تعذر الاتصال لتحميل الإعدادات. أعد المحاولة لاحقًا.");
      logErrorToServer(err, "Admin.tsx: fetchConfig");
    }
  };

  const fetchStats = async () => {
    try {
      const res = await fetchWithTimeout("/api/admin/stats", {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setStats(data);
        setConnectionStatus('online');
      } else {
        if (res.status === 401 || res.status === 403) {
          handleLogout();
        }
        setConnectionStatus('offline');
      }
    } catch (err) {
      // Don't spam server logs for network failures
      if (err instanceof TypeError && err.message === 'Failed to fetch') {
        console.warn("Stats fetch failed: Network error");
      } else {
        console.warn("Stats fetch failed:", err);
        logErrorToServer(err, "Admin.tsx: fetchStats");
      }
      setConnectionStatus('offline');
    }
  };





  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await fetchWithTimeout("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password })
      }, 15000);
      const data = await res.json();
      if (res.ok && data.success && typeof data.token === "string" && data.token) {
        setToken(data.token);
        safeStorage.setItem("adminToken", data.token);
        setPassword("");
        setShowPassword(false);
        setIsLoggedIn(true);
      } else {
        setError(data.message || "تعذر تسجيل الدخول. أعد المحاولة.");
      }
    } catch (err) {
      setError("تعذر الاتصال بالخادم. أعد المحاولة لاحقًا.");
    }
    setLoading(false);
  };

  const handleSave = async () => {
    setLoading(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/admin/config", {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(config)
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setSuccess("تم حفظ الإعدادات بنجاح وتحديث السيرفر!");
        const safeConfig = data.config || config;
        setConfig(safeConfig);
        setSavedConfig(JSON.stringify(safeConfig));
        setLoading(false);
        return true;
      } else {
        setError(data.message || data.error || "تعذر حفظ الإعدادات.");
      }
    } catch (err) {
      setError("خطأ في عملية الحفظ");
    }
    setLoading(false);
    return false;
  };

  const triggerRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/admin/refresh", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (data.success) {
        setSuccess("قبل Worker طلب التحديث. ستظهر الأسعار عند اكتمال المعالجة والمزامنة.");
        fetchStats().catch(() => {});

      } else {
        setError(data.message);
      }
    } catch (err) {
      setError("فشل تحديث البيانات");
    }
    setRefreshing(false);
  };


  const [uptimeDisplay, setUptimeDisplay] = useState("");

  useEffect(() => {
    if (!stats?.serverStartTime) return;
    
    const updateUptime = () => {
      const start = new Date(stats.serverStartTime).getTime();
      const now = new Date().getTime();
      const diff = Math.floor((now - start) / 1000);
      
      const days = Math.floor(diff / (24 * 3600));
      const hours = Math.floor((diff % (24 * 3600)) / 3600);
      const minutes = Math.floor((diff % 3600) / 60);
      const seconds = diff % 60;
      
      let display = "";
      if (days > 0) display += `${days} يوم `;
      if (hours > 0 || days > 0) display += `${hours} ساعة `;
      display += `${minutes} دقيقة ${seconds} ثانية`;
      setUptimeDisplay(display);
    };
    
    updateUptime();
    const interval = setInterval(updateUptime, 1000);
    return () => clearInterval(interval);
  }, [stats?.serverStartTime]);
  const handleCleanup = async () => {
    if (!window.confirm("سيُحتفظ بقراءات آخر 30 يومًا وملخصات يومية لما قبلها حتى ستة أشهر. هل تريد تشغيل التنظيف؟")) return;
    setLoading(true);
    try {
      const res = await fetch("/api/admin/cleanup", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (data.success) {
        setSuccess(data.message || "أُرسلت مهمة تنظيف وأرشفة الأسعار. يمكنك متابعة نتيجتها في سجل Worker.");
        fetchStats().catch(() => {});


      } else {
        setError(data.message);
      }
    } catch (err) {
      setError("فشل تنظيف البيانات");
    }
    setLoading(false);
  };

  const handleLogout = () => {
    safeStorage.removeItem("adminToken");
    setToken("");
    setIsLoggedIn(false);
    setConfig(null);
    setSavedConfig('');
    setPassword('');
    setShowPassword(false);
    setCheckingSession(false);
    setIsSidebarOpen(false);
  };

  
  
  
  
  






  if (checkingSession || (isLoggedIn && !config)) {
    return (
      <div className="admin-shell admin-login-shell" dir="rtl">
        <div className="admin-login-panel">
          <h1>لوحة الإدارة</h1>
          <p className="admin-muted" role="status">{loading || checkingSession ? 'جارٍ التحقق من الجلسة…' : 'تعذر تحميل إعدادات الإدارة.'}</p>
          {error && <p className="admin-inline-error" role="alert">{error}</p>}
          <div className="admin-login-links">
            <a href="/" className="admin-secondary"><ArrowLeftRight size={17} />العودة للموقع</a>
            {!loading && !checkingSession && <button type="button" className="admin-primary" onClick={() => fetchData().catch(() => {})}><RefreshCw size={17} />إعادة المحاولة</button>}
          </div>
        </div>
      </div>
    );
  }

  if (!isLoggedIn) {
    return (
      <MotionConfig reducedMotion="user">
        <div className="admin-shell admin-login-shell" dir="rtl">
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="admin-login-panel">
            <div className="admin-login-top">
              <a href="/" className="admin-text-button"><ArrowLeftRight size={17} />العودة للموقع</a>
              <ThemeToggle />
            </div>
            <div className="admin-login-brand"><img src="/logo.png" width="44" height="44" alt="" /><span>مؤشر الدينار</span></div>
            <h1>لوحة الإدارة</h1>
            <p className="admin-muted">دخول خاص بإدارة المنصة</p>
            <form onSubmit={handleLogin} className="admin-login-form" aria-busy={loading}>
              <div className="admin-field">
                <label htmlFor="admin-password">كلمة مرور الإدارة</label>
                <div className="admin-password-input" dir="ltr">
                  <input id="admin-password" name="password" type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)}
                    placeholder="أدخل كلمة المرور" disabled={loading} required aria-describedby={error ? 'admin-login-error' : undefined} />
                  <button type="button" className="admin-password-toggle" disabled={loading}
                    aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'} title={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                    aria-pressed={showPassword} onClick={() => setShowPassword(previous => !previous)}>
                    {showPassword ? <EyeOff size={19} /> : <Eye size={19} />}
                  </button>
                </div>
              </div>
              {error && <p id="admin-login-error" className="admin-inline-error" role="alert"><AlertTriangle size={17} aria-hidden="true" />{error}</p>}
              <button type="submit" disabled={loading || !password.trim()} className="admin-primary admin-login-submit">
                {loading ? <RefreshCw size={18} className="animate-spin" aria-hidden="true" /> : <Lock size={18} aria-hidden="true" />}
                {loading ? 'جارٍ تسجيل الدخول…' : 'فتح لوحة التحكم'}
              </button>
            </form>
          </motion.div>
        </div>
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
    <div className="admin-shell min-h-screen bg-[#020617] text-white flex font-sans selection:bg-emerald-500/30 overflow-hidden" dir="rtl">
      {/* Sidebar - Desktop */}
      <aside className="admin-sidebar">
        <div className="admin-brand"><ShieldCheck size={25} aria-hidden="true" /><div><strong>Dollar Price</strong><span>لوحة الإدارة · Web</span></div></div>
        {renderNavigation()}
        <div className="admin-sidebar-footer">
          <span className="admin-connection" data-state={connectionStatus}><span />{connectionStatus === 'online' ? 'Web متصل' : connectionStatus === 'checking' ? 'جارٍ التحقق' : 'تعذر الاتصال بـ Web'}</span>
          <button type="button" className="admin-nav-item admin-danger" onClick={handleLogout}><LogOut size={18} aria-hidden="true" />تسجيل الخروج</button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-dvh overflow-hidden">
        {/* Top Header */}
        <header className="admin-header">
          <div className="admin-header-title">
            <button type="button" onClick={() => setIsSidebarOpen(true)} aria-label="فتح قائمة الإدارة" aria-expanded={isSidebarOpen} className="admin-icon-button lg:hidden"><Menu size={21} /></button>
            <div><span className="admin-muted">مركز الإدارة</span><h1>{currentPage.label}</h1></div>
          </div>
          <div className="admin-header-actions">
            <span className="admin-connection hidden sm:flex" data-state={connectionStatus}><span />{connectionStatus === 'online' ? 'Web متصل' : connectionStatus === 'checking' ? 'جارٍ التحقق' : 'غير متصل'}</span>
            <button type="button" className="admin-icon-button" aria-label="تحديث بيانات اللوحة" title="تحديث بيانات اللوحة" disabled={loading} onClick={() => fetchData().catch(() => {})}><RefreshCw size={18} className={loading ? 'animate-spin' : ''} /></button>
            <ThemeToggle />
            {dirtyConfig && <button type="button" onClick={handleSave} disabled={loading} className="admin-primary"><Save size={17} aria-hidden="true" /><span>حفظ</span></button>}
          </div>
        </header>

        <AnimatePresence>
          {isSidebarOpen && <>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => setIsSidebarOpen(false)} className="fixed inset-0 bg-black/70 z-[100] lg:hidden" />
            <motion.div ref={sidebarRef} role="dialog" aria-modal="true" aria-label="قائمة الإدارة" tabIndex={-1}
              initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
              className="admin-drawer lg:hidden">
              <div className="admin-brand"><ShieldCheck size={24} /><strong>Dollar Price</strong><button type="button" className="admin-icon-button" aria-label="إغلاق قائمة الإدارة" onClick={() => setIsSidebarOpen(false)}><X size={20} /></button></div>
              {renderNavigation()}
              <button type="button" className="admin-nav-item admin-danger" onClick={handleLogout}><LogOut size={18} />تسجيل الخروج</button>
            </motion.div>
          </>}
        </AnimatePresence>

        {/* Content Viewport */}
        <main id="admin-content" className="admin-content" tabIndex={-1}>
          {dirtyConfig && <div className="admin-draft-notice" role="status"><Edit2 size={16} aria-hidden="true" />توجد تغييرات لم تُحفظ بعد.</div>}
          <AnimatePresence mode="wait">
            {activeTab === 'api' && <AdminAPI token={token} config={config} setConfig={setConfig} />}
          {activeTab === 'bot' && <AdminTelegramBot token={token} config={config} setConfig={setConfig} handleSave={handleSave} loading={loading} dirty={dirtyConfig} setError={setError} setSuccess={setSuccess} />}
          {activeTab === 'dashboard' && (
            <motion.div key="dashboard" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="admin-overview">
              <section className="admin-section">
                <div className="admin-section-heading"><div><h2>ملخص التشغيل</h2><p className="admin-muted">Web · {connectionStatus === 'online' ? 'آخر اتصال ناجح' : 'بانتظار اتصال ناجح'}</p></div><a className="admin-secondary" href="/" target="_blank" rel="noopener noreferrer"><Globe size={17} />عرض الموقع</a></div>
                <div className="admin-metrics">
                  {[
                    { label: 'الزوار الآن', value: stats?.onlineUsers ?? '—', icon: Users },
                    { label: 'العملات والأصناف', value: stats?.termsCount ?? '—', icon: Coins },
                    { label: 'ذاكرة Web', value: stats?.memoryUsage ? `${Math.round(stats.memoryUsage.heapUsed / 1024 / 1024)} MB` : '—', icon: Cpu },
                    { label: 'تثبيت التطبيق اليوم', value: stats?.installs?.today ?? '—', icon: Smartphone },
                  ].map(item => <div className="admin-metric" key={item.label}><item.icon size={19} aria-hidden="true" /><span>{item.label}</span><strong dir="auto">{item.value}</strong></div>)}
                </div>
                <dl className="admin-status-list">
                  <div><dt>اتصال قاعدة البيانات</dt><dd className={stats?.dbConnected === false ? 'admin-danger' : ''}>{stats?.dbConnected === true ? 'تمت القراءة بنجاح' : stats?.dbConnected === false ? 'تعذر التحقق من القراءة' : 'غير متحقق'}</dd></div>
                  <div><dt>آخر بيانات أسعار متاحة</dt><dd>{stats?.lastRateUpdate || stats?.lastSuccessfulScrape ? formatAdminDate(stats.lastRateUpdate || stats.lastSuccessfulScrape) : 'غير متاح'}</dd></div>
                  <div><dt>مدة تشغيل Web</dt><dd>{uptimeDisplay || 'غير متاح'}</dd></div>
                  <div><dt>خدمة Worker</dt><dd>تُراقب من لوحة Worker المستقلة</dd></div>
                </dl>
              </section>
              <section className="admin-section">
                <div className="admin-section-heading"><h2>إجراءات التشغيل</h2></div>
                <div className="admin-quick-actions">
                  <button type="button" className="admin-secondary" disabled={refreshing} onClick={triggerRefresh}><RefreshCw size={18} className={refreshing ? 'animate-spin' : ''} />طلب تحديث من Worker</button>
                  <button type="button" className="admin-secondary" onClick={() => setActiveTab('cbl')}><Building2 size={18} />المصرف المركزي</button>
                  <button type="button" className="admin-secondary" onClick={() => setActiveTab('bot')}><Bell size={18} />البوت والتنبيهات</button>
                </div>
              </section>
              <section className="admin-section">
                <div className="admin-section-heading"><h2>سجلات البيانات</h2><button type="button" className="admin-text-button" onClick={() => setActiveTab('report')}>تقرير Web<ArrowLeftRight size={16} /></button></div>
                <div className="admin-metrics">
                  {[
                    { label: 'أسعار السوق الموازي', value: stats?.dbStats?.parallelRatesCount },
                    { label: 'الأسعار الرسمية', value: stats?.dbStats?.officialRatesCount },
                    { label: 'تغيرات الأسعار', value: stats?.dbStats?.priceChangesCount },
                    { label: 'سجل الأخطاء', value: stats?.dbStats?.errorLogsCount },
                  ].map(item => <div className="admin-metric" key={item.label}><span>{item.label}</span><strong>{item.value?.toLocaleString('ar-LY') ?? '—'}</strong></div>)}
                </div>
              </section>
              <details className="admin-advanced">
                <summary>صيانة البيانات</summary>
                <button type="button" className="admin-secondary admin-danger" disabled={loading} onClick={handleCleanup}><Trash2 size={17} />تنظيف السجلات القديمة</button>
              </details>
            </motion.div>
          )}


          {activeTab === 'cbl' && (
            <AdminCentralBank token={token} onError={setError} onSuccess={setSuccess} />
          )}

          {activeTab === 'weekly-harvest' && (
            <AdminWeeklyHarvest token={token} config={config} setError={setError} setSuccess={setSuccess} />
          )}
                    {activeTab === 'report' && <AdminReport token={token} />}
          {activeTab === 'ai' && <AdminAI token={token} config={config} setError={setError} setSuccess={setSuccess} onSaved={() => { fetchStats().catch(() => {}); }} decodeData={decodeData} />}

          {activeTab === 'tools' && <AdminTools token={token} setError={setError} setSuccess={setSuccess} />}

        </AnimatePresence>
      </main>

      <nav className="admin-bottom-nav lg:hidden" aria-label="التنقل السريع">
        {[
          { id: 'dashboard', icon: LayoutDashboard, label: 'الرئيسية' },
          { id: 'bot', icon: Bell, label: 'البوت' },
        ].map(item => (
          <button key={item.id} type="button" aria-current={activeTab === item.id ? 'page' : undefined}
            onClick={() => setActiveTab(item.id as typeof activeTab)}><item.icon size={20} aria-hidden="true" /><span>{item.label}</span></button>
        ))}
        <button type="button" aria-label="جميع أقسام الإدارة" aria-expanded={isSidebarOpen} onClick={() => setIsSidebarOpen(true)}><Menu size={20} aria-hidden="true" /><span>الأقسام</span></button>
      </nav>

      {/* Full-screen success/error messages over overlay */}
      <AnimatePresence>
        {(success || error) && (
          <motion.div 
            initial={{ opacity: 0, y: 50 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 50 }}
            className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[110] w-full max-w-md px-6"
          >
            <div className={`p-5 rounded-[2rem] border shadow-2xl backdrop-blur-2xl flex items-center justify-between gap-4 ${
              success 
                ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' 
                : 'bg-rose-500/10 border-rose-500/20 text-rose-400'
            }`}>
              <div className="flex items-center gap-4">
                <div className={`w-10 h-10 rounded-2xl flex items-center justify-center ${success ? 'bg-emerald-500/20' : 'bg-rose-500/20'}`}>
                   {success ? <CheckCircle2 className="w-6 h-6" /> : <AlertTriangle className="w-6 h-6" />}
                </div>
                <span role={error ? 'alert' : 'status'} className="font-bold text-sm tracking-tight">{error || success}</span>
              </div>
              <button 
                onClick={() => { setSuccess(""); setError(""); }}
                aria-label="إغلاق الإشعار"
                className="w-8 h-8 rounded-full bg-white/5 flex items-center justify-center hover:bg-white/10 transition-all"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  </div>
    </MotionConfig>
  );
}
