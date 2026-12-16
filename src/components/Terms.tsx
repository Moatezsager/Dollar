import React from 'react';
import { InformationPage, InformationPageProps } from './InformationPage';
import { useI18n } from '../i18n';

export function Terms(props: InformationPageProps) {
  const { t } = useI18n();
  const section = (name: string, paragraphs: number) => (
    <section key={name}>
      <h2>{t(`legal.terms.${name}Title`)}</h2>
      {Array.from({ length: paragraphs }, (_, i) => (
        <p key={i}>{t(`legal.terms.${name}p${i + 1}`)}</p>
      ))}
    </section>
  );
  return (
    <InformationPage {...props} page="terms" title={t('legal.terms.title')}>
      <p className="information-lead">{t('legal.terms.lead')}</p>
      {section('s1', 2)}
      {section('s2', 2)}
      {section('s3', 3)}
      <section>
        <h2>{t('legal.terms.s4Title')}</h2>
        <ul>
          <li>{t('legal.terms.s4li1')}</li>
          <li>{t('legal.terms.s4li2')}</li>
          <li>{t('legal.terms.s4li3')}</li>
        </ul>
        <p>{t('legal.terms.s4p1')}</p>
      </section>
      {section('s5', 2)}
      {section('s6', 1)}
    </InformationPage>
  );
}
