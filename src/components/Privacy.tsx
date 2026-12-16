import React from 'react';
import { InformationPage, InformationPageProps } from './InformationPage';
import { useI18n } from '../i18n';

const SECTIONS: [string, number][] = [['s1', 5], ['s2', 2], ['s3', 2], ['s4', 2], ['s5', 3], ['s6', 3], ['s7', 1]];

export function Privacy(props: InformationPageProps) {
  const { t } = useI18n();
  return (
    <InformationPage {...props} page="privacy" title={t('legal.privacy.title')}>
      <p className="information-lead">{t('legal.privacy.lead')}</p>
      {SECTIONS.map(([section, paragraphs]) => (
        <section key={section}>
          <h2>{t(`legal.privacy.${section}Title`)}</h2>
          {Array.from({ length: paragraphs }, (_, i) => (
            <p key={i}>{t(`legal.privacy.${section}p${i + 1}`)}</p>
          ))}
        </section>
      ))}
    </InformationPage>
  );
}
