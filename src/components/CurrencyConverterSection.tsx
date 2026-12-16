import React from "react";
import { motion } from "motion/react";
import { ArrowLeftRight, ArrowUpDown, ChevronDown } from "lucide-react";
import { METAL_IDS } from "../types/rates";
import { detectCurrency } from "../utils/detectCurrency";
import { useI18n } from "../i18n";

interface CurrencyConverterSectionProps {
  activeTab: string;
  configTerms: any[];
  convCurrency: string;
  setConvCurrency: (currency: string) => void;
  convActiveField: 'top' | 'parallel' | 'official';
  setConvActiveField: (field: 'top' | 'parallel' | 'official') => void;
  convInputValue: string;
  setConvInputValue: (val: string) => void;
  topAmount: number | null;
  parallelAmount: number | null;
  officialAmount: number | null;
  triggerHaptic: (pattern?: number | number[]) => void;
}

export const CurrencyConverterSection: React.FC<CurrencyConverterSectionProps> = ({
  activeTab,
  configTerms,
  convCurrency,
  setConvCurrency,
  convActiveField,
  setConvActiveField,
  convInputValue,
  setConvInputValue,
  topAmount,
  parallelAmount,
  officialAmount,
  triggerHaptic,
}) => {
  const { t, itemName } = useI18n();
  return (
    <section id="currency-converter-section" className={`converter-section ${activeTab === 'converter' ? '' : 'hidden md:block'}`}>
      <div className="relative max-w-4xl mx-auto">
        <div className="converter-heading">
          <div className="converter-heading-icon">
            <ArrowLeftRight className="w-6 h-6" />
          </div>
          <div>
            <h3>{t('secondary.converter.title')}</h3>
            <p>{t('secondary.converter.subtitle')}</p>
          </div>
        </div>

        <div className="converter-tool">
          <div className="converter-source">
            
            <div className="converter-source-fields">
              <div className="min-w-0">
                <label htmlFor="converter-currency">
                  {t('secondary.converter.chooseCurrency')}
                </label>
                <div className="relative">
                  <select 
                    id="converter-currency"
                    aria-label={t('secondary.converter.currencyLabel')}
                    value={convCurrency}
                    onChange={(e) => {
                      setConvCurrency(e.target.value);
                      if (convActiveField !== 'top') {
                        setConvActiveField('top');
                        setConvInputValue(topAmount !== null ? topAmount.toString() : '');
                      }
                    }}
                    className="converter-select"
                  >
                    {configTerms.filter(term => !METAL_IDS.includes(term.id) && term.id !== "OFFICIAL_USD").map(term => (
                      <option key={term.id} value={term.id}>{itemName(term.id, term.name)}</option>
                    ))}
                  </select>
                  <ChevronDown aria-hidden="true" className="converter-select-chevron" />
                </div>
              </div>

              <div className="min-w-0">
                <label htmlFor="converter-foreign">
                  {t('secondary.common.foreignAmount')}
                </label>
                <motion.input 
                  transition={{ type: "spring", stiffness: 400, damping: 25 }}
                  id="converter-foreign"
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  aria-label={t('secondary.common.foreignAmount')}
                  value={convActiveField === 'top' ? convInputValue : (topAmount !== null && topAmount !== 0 ? (topAmount % 1 === 0 ? topAmount : topAmount.toFixed(2)) : '')}
                  onChange={(e) => {
                    const val = e.target.value;
                    setConvActiveField('top');
                    setConvInputValue(val);
                    const detected = detectCurrency(val);
                    if (detected && detected !== 'LYD') {
                      setConvCurrency(detected);
                    }
                  }}
                  className="converter-amount"
                  placeholder="0.00"
                />
              </div>
            </div>
          </div>

          <div className="converter-divider">
            <motion.button
              aria-label={t('secondary.converter.enterInDinar')}
              title={t('secondary.converter.enterInDinar')}
              whileTap={{ scale: 0.98 }}
              transition={{ type: "spring", stiffness: 300, damping: 20 }}
              onClick={() => {
                triggerHaptic(10);
                setConvActiveField('parallel');
              }}
              className="converter-direction"
            >
              <ArrowUpDown aria-hidden="true" className="w-5 h-5" />
            </motion.button>
          </div>

          <div className="converter-results">

            <div>
              <div className="converter-results-heading">
                <h4>
                  {t('secondary.converter.valueInLydCode')}
                </h4>
              </div>

              <div className="converter-result-fields">
                <div className="converter-market converter-market-parallel">
                  <label htmlFor="converter-parallel">{t('secondary.common.parallelMarket')}</label>
                  <div className="converter-value" dir="ltr">
                    <span>LYD</span>
                    <motion.input
                      id="converter-parallel"
                      inputMode="decimal"
                      step="any"
                      aria-label={t('secondary.converter.parallelAmount')}
                      type="number"
                      value={convActiveField === 'parallel' ? convInputValue : (parallelAmount !== null && parallelAmount !== 0 ? (parallelAmount % 1 === 0 ? parallelAmount : parallelAmount.toFixed(2)) : '')}
                      onChange={(e) => {
                        setConvActiveField('parallel');
                        setConvInputValue(e.target.value);
                      }}
                      className="converter-amount"
                      placeholder="0.00"
                    />
                  </div>
                </div>

                <div className="converter-market converter-market-official">
                  <label htmlFor="converter-official">{t('secondary.common.officialRate')}</label>
                  <div className="converter-value" dir="ltr">
                    <span>LYD</span>
                    <motion.input
                      id="converter-official"
                      inputMode="decimal"
                      step="any"
                      aria-label={t('secondary.converter.officialAmount')}
                      type="number"
                      value={convActiveField === 'official' ? convInputValue : (officialAmount !== null && officialAmount !== 0 ? (officialAmount % 1 === 0 ? officialAmount : officialAmount.toFixed(2)) : '')}
                      onChange={(e) => {
                        setConvActiveField('official');
                        setConvInputValue(e.target.value);
                      }}
                      className="converter-amount"
                      placeholder="0.00"
                    />
                  </div>
                </div>
              </div>
              {(parallelAmount === null || officialAmount === null) && (
                <p role="status" className="converter-missing-rate">
                  {officialAmount === null && parallelAmount !== null
                    ? t('secondary.converter.noOfficial')
                    : parallelAmount === null && officialAmount !== null
                      ? t('secondary.converter.noParallel')
                      : t('secondary.converter.noRate')}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
