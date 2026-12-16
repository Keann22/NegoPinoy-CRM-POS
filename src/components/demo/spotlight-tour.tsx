'use client';

import { useEffect, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Compass, ExternalLink, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTour } from '@/components/demo/tour-context';

interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const PAD = 8;
const CARD_WIDTH = 340;
const CARD_EST_HEIGHT = 220;

export function SpotlightTour() {
  const { isOpen, currentStep, stepIndex, activeSteps, nextStep, prevStep, closeTour } =
    useTour();
  const [rect, setRect] = useState<TargetRect | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const measure = useCallback(() => {
    if (!isOpen || !currentStep?.targetSelector) {
      setRect(null);
      return;
    }
    const el = document.querySelector(currentStep.targetSelector);
    if (!el) {
      setRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    setRect({
      top: Math.max(0, r.top - PAD),
      left: Math.max(0, r.left - PAD),
      width: r.width + PAD * 2,
      height: r.height + PAD * 2,
    });
  }, [isOpen, currentStep]);

  useEffect(() => {
    if (!isOpen || !currentStep) return;
    if (currentStep.targetSelector) {
      const el = document.querySelector(currentStep.targetSelector);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    }
    const timer = window.setTimeout(measure, 120);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [isOpen, currentStep, measure]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeTour();
      else if (e.key === 'ArrowRight') nextStep();
      else if (e.key === 'ArrowLeft') prevStep();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, closeTour, nextStep, prevStep]);

  if (!mounted || !isOpen || !currentStep) return null;

  const isCentered = !rect || currentStep.placement === 'center';
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

  let cardStyle: React.CSSProperties;
  if (isCentered || !rect) {
    cardStyle = {
      top: '50%',
      left: '50%',
      transform: 'translate(-50%, -50%)',
      width: Math.min(CARD_WIDTH + 40, vw - 24),
    };
  } else {
    const placement = currentStep.placement ?? 'bottom';
    let top = rect.top + rect.height + 12;
    let left = rect.left;

    if (placement === 'right' && rect.left + rect.width + CARD_WIDTH + 24 < vw) {
      left = rect.left + rect.width + 14;
      top = rect.top;
    } else if (placement === 'left' && rect.left - CARD_WIDTH - 24 > 0) {
      left = rect.left - CARD_WIDTH - 14;
      top = rect.top;
    } else if (placement === 'top' || top + CARD_EST_HEIGHT > vh - 16) {
      const aboveTop = rect.top - CARD_EST_HEIGHT - 12;
      top = aboveTop > 16 ? aboveTop : Math.max(16, vh - CARD_EST_HEIGHT - 16);
    }

    left = Math.max(12, Math.min(left, vw - CARD_WIDTH - 12));
    top = Math.max(12, Math.min(top, vh - CARD_EST_HEIGHT - 12));
    cardStyle = { top, left, width: Math.min(CARD_WIDTH, vw - 24) };
  }

  const isLast = stepIndex + 1 >= activeSteps.length;

  return createPortal(
    <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true">
      {/* Dark backdrop with SVG spotlight cutout */}
      <svg className="pointer-events-auto fixed inset-0 h-full w-full" onClick={closeTour}>
        <defs>
          <mask id="negopinoy-tour-mask">
            <rect width="100%" height="100%" fill="white" />
            {rect && !isCentered && (
              <rect
                x={rect.left}
                y={rect.top}
                width={rect.width}
                height={rect.height}
                rx={10}
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          width="100%"
          height="100%"
          fill="rgba(15, 23, 42, 0.55)"
          mask="url(#negopinoy-tour-mask)"
        />
      </svg>

      {/* Highlight ring around target */}
      {rect && !isCentered && (
        <div
          className="pointer-events-none fixed rounded-[10px] bg-white/[0.06] ring-2 ring-amber-400 shadow-[0_0_0_4px_rgba(251,191,36,0.28)] transition-all duration-200"
          style={{
            top: rect.top,
            left: rect.left,
            width: rect.width,
            height: rect.height,
          }}
        />
      )}

      {/* Floating Tour Card */}
      <div
        className="fixed z-[101] rounded-xl border bg-card p-4 text-card-foreground shadow-2xl"
        style={cardStyle}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
            <Compass className="h-4 w-4" />
            <span>
              Step {stepIndex + 1} of {activeSteps.length}
            </span>
          </div>
          <button
            type="button"
            onClick={closeTour}
            aria-label="Close tour"
            className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <h3 className="mt-2 text-base font-semibold leading-snug">{currentStep.title}</h3>
        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
          {currentStep.description}
        </p>

        {currentStep.ctaHref && (
          <div className="mt-3">
            <Button asChild variant="secondary" size="sm" className="h-8 gap-1.5 text-xs">
              <Link href={currentStep.ctaHref} onClick={closeTour}>
                {currentStep.ctaLabel || 'Open Page'}
                <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>
        )}

        <div className="mt-4 flex items-center justify-between gap-2 border-t pt-3">
          <Button type="button" variant="ghost" size="sm" onClick={closeTour}>
            Skip
          </Button>
          <div className="flex items-center gap-1.5">
            {stepIndex > 0 && (
              <Button type="button" variant="outline" size="sm" onClick={prevStep}>
                <ArrowLeft className="mr-1 h-3.5 w-3.5" />
                Back
              </Button>
            )}
            <Button type="button" size="sm" onClick={nextStep}>
              {isLast ? 'Finish' : 'Next'}
              {!isLast && <ArrowRight className="ml-1 h-3.5 w-3.5" />}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
