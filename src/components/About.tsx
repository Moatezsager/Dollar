import React from 'react';
import { InformationPage, InformationPageProps } from './InformationPage';
import { useI18n } from '../i18n';

const SECTIONS: [string, number][] = [['s1', 2], ['s2', 2], ['s3', 2], ['s4', 2], ['s5', 1]];

export default function About(props: InformationPageProps) {
  const { t } = useI18n();
  return (
    <InformationPage {...props} page="about" title={t('legal.about.title')}>
      <div className="information-intro">
        <img src="/logo.png" width="56" height="56" alt="" />
        <div><h2>{t('legal.about.brand')}</h2><p>{t('legal.about.tagline')}</p></div>
      </div>
      <p className="information-lead">{t('legal.about.lead')}</p>
      {SECTIONS.map(([section, paragraphs]) => (
        <section key={section}>
          <h2>{t(`legal.about.${section}Title`)}</h2>
          {Array.from({ length: paragraphs }, (_, i) => (
            <p key={i}>{t(`legal.about.${section}p${i + 1}`)}</p>
          ))}
        </section>
      ))}
    </InformationPage>
  );
}
