import React, { useEffect } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpLeft, ArrowUpRight } from 'lucide-react';
import { useI18n } from '../i18n';

type InformationPageId = 'about' | 'privacy' | 'terms' | 'contact';

export interface InformationPageProps {
  onBack: () => void;
  onNavigate: (page: InformationPageId) => void;
}

export function InformationPage({ title, page, onBack, onNavigate, children }: InformationPageProps & {
  title: string;
  page: InformationPageId;
  children: React.ReactNode;
}) {
  const { dir, t, formatDateTime } = useI18n();
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }); }, [page]);
  const BackIcon = dir === 'rtl' ? ArrowRight : ArrowLeft;
  const ForwardIcon = dir === 'rtl' ? ArrowUpLeft : ArrowUpRight;
  const reviewDate = page === 'privacy' ? '2026-10-14' : '2026-10-08';
  return (
    <article className="content-page information-page" dir={dir}>
      <button className="information-back" onClick={onBack}><BackIcon size={18} aria-hidden="true" /><span>{t('legal.info.back')}</span></button>
      <header className="information-header">
        <div><h1>{title}</h1><p>{t('legal.info.brandLine')}</p></div>
        <span>{t('legal.info.lastReview').split('{date}')[0]}<time dateTime={reviewDate}>{formatDateTime(`${reviewDate}T12:00:00`, { dateStyle: 'long', timeStyle: undefined })}</time></span>
      </header>
      <nav aria-label={t('legal.info.navLabel')} className="information-nav">
        {([
          { id: 'about', label: t('legal.info.navAbout') },
          { id: 'privacy', label: t('legal.info.navPrivacy') },
          { id: 'terms', label: t('legal.info.navTerms') },
        ] as const).map(item => (
          <button key={item.id} aria-current={page === item.id ? 'page' : undefined}
            onClick={() => onNavigate(item.id)}>{item.label}</button>
        ))}
      </nav>
      <div className="information-body">{children}</div>
      <footer className="information-contact">
        <div><h2>{t('legal.info.questionTitle')}</h2><p>{t('legal.info.questionText')}</p></div>
        <button onClick={() => onNavigate('contact')}>{t('legal.info.contactUs')}<ForwardIcon size={18} aria-hidden="true" /></button>
      </footer>
    </article>
  );
}
