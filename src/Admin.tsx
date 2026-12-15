import React, { useState, useEffect } from "react";
import "./styles/admin.css";
import { ThemeToggle } from './components/ui/ThemeToggle';
import { Eye, EyeOff, LogOut, Lock, AlertTriangle, RefreshCw, ArrowLeftRight, Send } from 'lucide-react';
import { safeStorage } from "./utils/storage";

const WORKER_DASHBOARD_URL = 'https://lyd-index-worker.onrender.com/';

/**
 * Administration moved to the Worker dashboard (batches 1-6).
 * This page remains only as a login shell pointing there until batch 7
 * removes it together with the Web admin authentication.
 */
export default function Admin() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [token, setToken] = useState(() => safeStorage.getItem("adminToken") || "");
  const [checkingSession, setCheckingSession] = useState(!!token);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token) { setCheckingSession(false); return; }
    let cancelled = false;
    setCheckingSession(true);
    fetch("/api/admin/config", {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
    }).then(res => {
      if (cancelled) return;
      if (res.ok) setIsLoggedIn(true);
      else { safeStorage.removeItem("adminToken"); setToken(""); }
    }).catch(() => {}).finally(() => { if (!cancelled) setCheckingSession(false); });
    return () => { cancelled = true; };
  }, [token]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json();
      if (res.ok && data.success && typeof data.token === "string" && data.token) {
        safeStorage.setItem("adminToken", data.token);
        setToken(data.token);
        setPassword("");
        setShowPassword(false);
        setIsLoggedIn(true);
      } else {
        setError(data.message || "تعذر تسجيل الدخول. أعد المحاولة.");
      }
    } catch {
      setError("تعذر الاتصال بالخادم. أعد المحاولة لاحقًا.");
    }
    setLoading(false);
  };

  const handleLogout = () => {
    safeStorage.removeItem("adminToken");
    setToken("");
    setIsLoggedIn(false);
    setPassword("");
    setShowPassword(false);
    setCheckingSession(false);
  };

  if (checkingSession) {
    return (
      <div className="admin-shell admin-login-shell" dir="rtl">
        <div className="admin-login-panel">
          <h1>لوحة الإدارة</h1>
          <p className="admin-muted" role="status">جارٍ التحقق من الجلسة…</p>
        </div>
      </div>
    );
  }

  if (!isLoggedIn) {
    return (
      <div className="admin-shell admin-login-shell" dir="rtl">
        <div className="admin-login-panel">
          <div className="admin-login-top">
            <a href="/" className="admin-text-button"><ArrowLeftRight size={17} />العودة للموقع</a>
            <ThemeToggle />
          </div>
          <div className="admin-login-brand"><img src="/logo.png" width="44" height="44" alt="" /><span>مؤشر الدينار</span></div>
          <h1>لوحة الإدارة</h1>
          <p className="admin-muted">انتقلت الإدارة إلى لوحة Worker. سجّل الدخول هنا للمتابعة إليها.</p>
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
              {loading ? 'جارٍ تسجيل الدخول…' : 'تسجيل الدخول'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-shell admin-login-shell" dir="rtl">
      <div className="admin-login-panel">
        <div className="admin-login-top">
          <a href="/" className="admin-text-button"><ArrowLeftRight size={17} />العودة للموقع</a>
          <ThemeToggle />
        </div>
        <div className="admin-login-brand"><img src="/logo.png" width="44" height="44" alt="" /><span>مؤشر الدينار</span></div>
        <h1>انتقلت الإدارة إلى Worker</h1>
        <p className="admin-muted">كل أقسام الإدارة صارت في لوحة Worker: الأسعار والمصادر والحسابات والزوار والسجلات والأدوات.</p>
        <div className="admin-login-links">
          <a href={WORKER_DASHBOARD_URL} target="_blank" rel="noopener noreferrer" className="admin-primary">
            <Send size={17} />فتح لوحة Worker
          </a>
          <button type="button" className="admin-secondary" onClick={handleLogout}>
            <LogOut size={17} />تسجيل الخروج
          </button>
        </div>
      </div>
    </div>
  );
}
