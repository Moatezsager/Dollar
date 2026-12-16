import React, { useEffect, useMemo, useState } from 'react';
import Joyride, { ACTIONS, EVENTS, STATUS, Step, CallBackProps, TooltipRenderProps } from 'react-joyride';
import { ArrowLeft, ArrowRight, Banknote, Building2, ChartNoAxesCombined, Coins, ArrowLeftRight, Settings2, X, type LucideIcon } from 'lucide-react';
import { safeStorage } from '../../utils/storage';
import { useI18n } from '../../i18n';
import '../../styles/app-guide.css';

export type TourSection = 'main' | 'gold' | 'charts' | 'converter';

export const TOUR_STEPS: (Step & { data: { section: TourSection; Icon: LucideIcon; summary: string } })[] = [
  {
    target: '[data-tour="primary-price"]', title: 'secondary.tour.s1Title',
    content: 'secondary.tour.s1Body',
    placement: 'bottom', disableBeacon: true,
    data: { section: 'main', Icon: Banknote, summary: 'secondary.tour.s1Summary' },
  },
  {
    target: '#official-rates-grid > div:first-child', title: 'secondary.tour.s2Title',
    content: 'secondary.tour.s2Body',
    placement: 'bottom', disableBeacon: true,
    data: { section: 'main', Icon: Building2, summary: 'secondary.tour.s2Summary' },
  },
  {
    target: '[data-tour="metals-heading"]', title: 'secondary.tour.s3Title',
    content: 'secondary.tour.s3Body',
    placement: 'bottom', disableBeacon: true,
    data: { section: 'gold', Icon: Coins, summary: 'secondary.tour.s3Summary' },
  },
  {
    target: '.analysis-toolbar', title: 'secondary.tour.s4Title',
    content: 'secondary.tour.s4Body',
    placement: 'bottom', disableBeacon: true,
    data: { section: 'charts', Icon: ChartNoAxesCombined, summary: 'secondary.tour.s4Summary' },
  },
  {
    target: '#converter-foreign', title: 'secondary.tour.s5Title',
    content: 'secondary.tour.s5Body',
    placement: 'bottom', disableBeacon: true,
    data: { section: 'converter', Icon: ArrowLeftRight, summary: 'secondary.tour.s5Summary' },
  },
  {
    target: '#more-menu-btn', title: 'secondary.tour.s6Title',
    content: 'secondary.tour.s6Body',
    placement: 'bottom', isFixed: true, disableBeacon: true,
    data: { section: 'main', Icon: Settings2, summary: 'secondary.tour.s6Summary' },
  },
];

export function CustomTourTooltip({ index, step, size, backProps, closeProps, primaryProps, skipProps, tooltipProps, isLastStep }: TooltipRenderProps) {
  const { t, dir, formatNumber } = useI18n();
  const Icon = step.data.Icon as LucideIcon;
  return <div {...tooltipProps} className="tour-tooltip" dir={dir} aria-labelledby={`tour-title-${index}`} aria-describedby={`tour-description-${index}`}>
    <header className="tour-header">
      <span>{t('secondary.tour.stepOf', { index: formatNumber(index + 1), size: formatNumber(size) })}</span>
      <button {...closeProps} className="tour-icon" aria-label={t('secondary.tour.close')} title={t('secondary.tour.close')}><X aria-hidden="true" /></button>
    </header>
    <div className="tour-body">
      <div className="tour-heading"><Icon aria-hidden="true" /><h3 id={`tour-title-${index}`}>{t(step.title as string)}</h3></div>
      <p id={`tour-description-${index}`}>{t(step.content as string)}</p>
    </div>
    <footer className="tour-footer">
      <progress max={size} value={index + 1} aria-label={t('secondary.tour.progress')} />
      <div className="tour-actions">
        {index > 0
          ? <button {...backProps} className="tour-back" aria-label={t('secondary.tour.back')}><ArrowRight aria-hidden="true" className="ltr:rotate-180" />{t('secondary.tour.back')}</button>
          : <button {...skipProps} className="tour-back" aria-label={t('secondary.tour.skip')}>{t('secondary.tour.skip')}</button>}
        <button {...primaryProps} className="tour-next" aria-label={isLastStep ? t('secondary.tour.finish') : t('secondary.tour.next')}>
          {isLastStep ? t('secondary.tour.finish') : t('secondary.tour.next')}{!isLastStep && <ArrowLeft aria-hidden="true" className="ltr:rotate-180" />}
        </button>
      </div>
    </footer>
  </div>;
}

interface AppTourProps {
  runTour: boolean;
  initialStep?: number;
  onNavigate: (section: TourSection) => void;
  setRunTour?: (run: boolean) => void;
  triggerHaptic?: (pattern?: number | number[]) => void;
  onCallback?: (data: CallBackProps) => void;
  onCloseTour?: () => void;
}

export const AppTour: React.FC<AppTourProps> = ({ runTour, initialStep = 0, onNavigate, setRunTour, triggerHaptic, onCallback, onCloseTour }) => {
  const { t } = useI18n();
  const [stepIndex, setStepIndex] = useState(() => Math.max(0, Math.min(TOUR_STEPS.length - 1, initialStep)));
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [ready, setReady] = useState(false);
  const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 767px)').matches);
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 359px), (max-height: 480px)').matches);
  const steps = useMemo(() => TOUR_STEPS.map((step, index): Step => index === stepIndex
    ? { ...step, target: target || step.target, placement: compact ? 'center' : step.placement }
    : step), [stepIndex, target, compact]);

  const finish = () => {
    safeStorage.setItem('hasSeenTour', 'true');
    safeStorage.setItem('tourCompleted', 'true');
    setRunTour?.(false);
    triggerHaptic?.(10);
    onCloseTour?.();
    requestAnimationFrame(() => document.getElementById('more-menu-btn')?.focus({ preventScroll: true }));
  };

  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)');
    const compactMedia = window.matchMedia('(max-width: 359px), (max-height: 480px)');
    const change = () => { setReady(false); setMobile(media.matches); setCompact(compactMedia.matches); };
    media.addEventListener('change', change);
    compactMedia.addEventListener('change', change);
    return () => { media.removeEventListener('change', change); compactMedia.removeEventListener('change', change); };
  }, []);

  useEffect(() => {
    if (!runTour) return;
    setReady(false);
    onNavigate(TOUR_STEPS[stepIndex].data.section);
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    // Wait for the selected tab to render; responsive headings may have a hidden twin.
    const locate = () => {
      const element = Array.from(document.querySelectorAll<HTMLElement>(TOUR_STEPS[stepIndex].target as string))
        .find(node => node.getBoundingClientRect().width > 0 && node.getBoundingClientRect().height > 0);
      if (element) { setTarget(element); setReady(true); }
      else if (++attempts < 40) timer = setTimeout(locate, 50);
      else if (stepIndex < TOUR_STEPS.length - 1) setStepIndex(stepIndex + 1);
      else finish();
    };
    timer = setTimeout(locate, 0);
    return () => clearTimeout(timer);
  }, [runTour, stepIndex, mobile, compact, onNavigate]);

  const handleCallback = (data: CallBackProps) => {
    if (data.status === STATUS.FINISHED || data.status === STATUS.SKIPPED || data.action === ACTIONS.CLOSE) finish();
    else if (data.type === EVENTS.STEP_AFTER || data.type === EVENTS.TARGET_NOT_FOUND) {
      const next = data.index + (data.action === ACTIONS.PREV ? -1 : 1);
      setReady(false);
      if (next >= TOUR_STEPS.length) finish();
      else setStepIndex(Math.max(0, next));
    }
    onCallback?.(data);
  };

  return <Joyride steps={steps} stepIndex={stepIndex} run={runTour && ready} continuous showSkipButton showProgress
    callback={handleCallback} tooltipComponent={CustomTourTooltip} disableOverlayClose spotlightPadding={8}
    scrollToFirstStep scrollDuration={0} scrollOffset={mobile ? 80 : 112}
    locale={{ back: t('secondary.tour.back'), close: t('secondary.tour.close'), last: t('secondary.tour.finish'), next: t('secondary.tour.next'), skip: t('secondary.tour.skip'), nextLabelWithProgress: t('secondary.tour.next') }}
    floaterProps={{ disableAnimation: true }}
    styles={{ options: { zIndex: 1100, overlayColor: 'rgba(0,0,0,.58)', arrowColor: 'var(--surface)' }, spotlight: { borderRadius: 8 } }} />;
};
