import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Copy, ExternalLink, Play, Code2 } from 'lucide-react';
import { useI18n } from './i18n';
import { PUBLIC_RATES_PATH, PUBLIC_RATES_URL } from '../shared/developerApi';
import './styles/developer-api.css';

export const Developers = ({ onBack, onContact }: { onBack?: () => void; onContact?: () => void }) => {
  const { dir, t } = useI18n();
  const BackIcon = dir === 'rtl' ? ArrowRight : ArrowLeft;
  const ForwardIcon = dir === 'rtl' ? ArrowLeft : ArrowRight;
  const endpoint = PUBLIC_RATES_URL;
  const [language, setLanguage] = useState<'JavaScript' | 'Python' | 'cURL'>('JavaScript');
  const [feedback, setFeedback] = useState('');
  const [result, setResult] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [retryAt, setRetryAt] = useState(0);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); request.current = null; }, []);
  const examples = {
    JavaScript: `const response = await fetch(${JSON.stringify(endpoint)}, {
  headers: { 'User-Agent': 'MyRatesApp/1.0' }, // server-side only; browsers set their own
  cache: 'no-store',
  signal: AbortSignal.timeout(8000)
});
const result = await response.json();
if (!response.ok || !result.success || result.stale) {
  throw new Error(result.error || 'Rates unavailable');
}
console.log(result.data.USD, result.data.EUR);
console.log(result.lastUpdated);`,
    Python: `import requests

response = requests.get(
    ${JSON.stringify(endpoint)},
    headers={"User-Agent": "MyRatesApp/1.0"},
    timeout=8
)
response.raise_for_status()
result = response.json()
if not result["success"] or result["stale"]:
    raise ValueError("Rates unavailable")
print(result["data"]["USD"], result["data"]["EUR"])`,
    cURL: `curl --fail-with-body --max-time 8 \\\n  -H "Accept: application/json" \\\n  -H "User-Agent: MyRatesApp/1.0" \\\n  "${endpoint}"`,
  };
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); setFeedback('legal.dev.copied'); }
    catch { setFeedback('legal.dev.copyFailed'); }
  };
  const test = async () => {
    if (request.current) return;
    if (Date.now() < retryAt) { setFeedback('legal.dev.retryWait'); return; }
    const controller = new AbortController();
    request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 8000);
    setBusy(true); setFeedback('');
    try {
      const response = await fetch(PUBLIC_RATES_PATH, { cache: 'no-store', signal: controller.signal });
      const data = await response.json();
      if (controller.signal.aborted) return;
      setStatus(`HTTP ${response.status}`);
      setResult(JSON.stringify(data, null, 2));
      const retry = Number(response.headers.get('Retry-After'));
      setRetryAt(Date.now() + Math.max(60, Number.isFinite(retry) ? retry : 60) * 1000);
      if (!response.ok) setFeedback('legal.dev.serviceError');
    } catch {
      if (request.current) { setStatus('legal.dev.statusFailed'); setResult(''); setFeedback('legal.dev.connectionError'); }
    } finally { clearTimeout(timeout); if (request.current) { request.current = null; setBusy(false); } }
  };
  return <article className="content-page developer-api" dir={dir}>
    {onBack && <button className="api-action" onClick={onBack}><BackIcon size={18} aria-hidden="true" />{t('legal.dev.back')}</button>}
    <header className="api-heading"><img src="/icons/icon-96.png" alt="" width="48" height="48" /><div><h1>{t('legal.dev.title')}</h1><p>{t('legal.dev.subtitle')}</p></div></header>
    <p className="api-lead">{t('legal.dev.lead')}</p>
    <section aria-labelledby="api-endpoint-title">
      <h2 id="api-endpoint-title">{t('legal.dev.endpointTitle')}</h2>
      <div className="api-endpoint" dir="ltr"><strong>GET</strong><code>{endpoint}</code><button onClick={() => copy(endpoint)} title={t('legal.dev.copyLink')} aria-label={t('legal.dev.copyLink')}><Copy size={18} /></button><a href={endpoint} target="_blank" rel="noopener noreferrer" title={t('legal.dev.openApi')} aria-label={t('legal.dev.openApi')}><ExternalLink size={18} /></a></div>
      <p>{t('legal.dev.endpointNote')}</p>
    </section>
    <div className="api-columns">
      <section aria-labelledby="api-code-title"><h2 id="api-code-title"><Code2 size={20} aria-hidden="true" />{t('legal.dev.startTitle')}</h2>
        <div className="api-toolbar"><div role="group" aria-label={t('legal.dev.exampleLang')}>{(['JavaScript', 'Python', 'cURL'] as const).map(item => <button key={item} aria-pressed={language === item} onClick={() => setLanguage(item)}>{item}</button>)}</div><button title={t('legal.dev.copyExample')} aria-label={t('legal.dev.copyExample')} onClick={() => copy(examples[language])}><Copy size={18} /></button></div>
        <pre dir="ltr" tabIndex={0}><code>{examples[language]}</code></pre>
        <p>{t('legal.dev.userAgentNote')}</p>
      </section>
      <section aria-labelledby="api-test-title"><h2 id="api-test-title">{t('legal.dev.testTitle')}</h2>
        <div className="api-toolbar"><span dir="ltr" aria-live="polite">{status === null ? t('legal.dev.statusIdle') : status.startsWith('legal.dev.') ? t(status) : status}</span><button className="api-primary" disabled={busy} onClick={test}><Play size={16} aria-hidden="true" />{busy ? t('legal.dev.sending') : t('legal.dev.sendRequest')}</button></div>
        <pre dir="ltr" tabIndex={0} aria-label={t('legal.dev.responseLabel')}>{result || t('legal.dev.responsePlaceholder')}</pre>
        <p>{t('legal.dev.testNote')}</p>
      </section>
    </div>
    <p className="api-feedback" role="status">{feedback.startsWith('legal.dev.') ? t(feedback) : feedback}</p>
    <section><h2>{t('legal.dev.fieldsTitle')}</h2><dl className="api-fields">
      {[
        ['data.USD / data.EUR', t('legal.dev.fieldPrice')],
        ['lastUpdated', t('legal.dev.fieldLastUpdated')],
        ['lastChanged', t('legal.dev.fieldLastChanged')],
        ['success / stale', t('legal.dev.fieldSuccess')],
        ['market / quoteCurrency', t('legal.dev.fieldMarket')],
        ['error / warning', t('legal.dev.fieldError')],
      ].map(([key, label]) => <div key={key}><dt dir="ltr">{key}</dt><dd>{label}</dd></div>)}
    </dl></section>
    <div className="api-columns"><section><h2>{t('legal.dev.limitsTitle')}</h2><p>{t('legal.dev.limitsP1')}</p><p>{t('legal.dev.limitsP2')}</p></section>
    <section><h2>{t('legal.dev.statusTitle')}</h2><dl className="api-fields">{[['200', t('legal.dev.status200')], ['403', t('legal.dev.status403')], ['405', t('legal.dev.status405')], ['429', t('legal.dev.status429')], ['503', t('legal.dev.status503')]].map(([code, description]) => <div key={code}><dt>{code}</dt><dd>{description}</dd></div>)}</dl></section></div>
    <section aria-labelledby="api-subscription-title"><h2 id="api-subscription-title">{t('legal.dev.subTitle')}</h2><p>{t('legal.dev.subP1')}</p><p>{t('legal.dev.subP2')}</p>{onContact ? <button className="api-primary" onClick={onContact}>{t('legal.dev.subContact')}<ForwardIcon size={18} aria-hidden="true" /></button> : <a className="api-primary api-action" href="https://t.me/moatezsager" target="_blank" rel="noopener noreferrer">{t('legal.dev.subTelegram')}</a>}</section>
    <footer><p>{t('legal.dev.footerNote')}</p></footer>
  </article>;
};
