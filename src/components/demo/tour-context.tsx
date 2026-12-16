'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { usePathname } from 'next/navigation';
import { isDemoMode } from '@/lib/demo/demo-config';
import {
  OVERVIEW_TOUR_STEPS,
  PAGE_MINI_TOURS,
  type TourStep,
} from '@/lib/demo/tour-steps';

const TOUR_SEEN_KEY = 'negopinoy_demo_tour_seen_v1';

interface TourContextValue {
  isOpen: boolean;
  isTourBlocking: boolean;
  activeSteps: TourStep[];
  stepIndex: number;
  currentStep: TourStep | null;
  startOverviewTour: () => void;
  startPageTour: (path?: string) => void;
  hasPageTour: (path?: string) => boolean;
  closeTour: () => void;
  nextStep: () => void;
  prevStep: () => void;
}

const TourContext = createContext<TourContextValue | null>(null);

function filterMountedSteps(steps: TourStep[]): TourStep[] {
  if (typeof document === 'undefined') return steps;
  return steps.filter((step) => {
    if (!step.targetSelector) return true;
    return document.querySelector(step.targetSelector) !== null;
  });
}

export function TourProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [isOpen, setIsOpen] = useState(false);
  const [activeSteps, setActiveSteps] = useState<TourStep[]>([]);
  const [stepIndex, setStepIndex] = useState(0);
  const [tourSeen, setTourSeen] = useState<boolean>(() => !isDemoMode());

  const markSeen = useCallback(() => {
    setTourSeen(true);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(TOUR_SEEN_KEY, '1');
      } catch {
        // Ignore storage errors in private browsing.
      }
    }
  }, []);

  const startOverviewTour = useCallback(() => {
    const steps = filterMountedSteps(OVERVIEW_TOUR_STEPS);
    if (steps.length === 0) return;
    setActiveSteps(steps);
    setStepIndex(0);
    setIsOpen(true);
  }, []);

  const hasPageTour = useCallback(
    (path?: string) => {
      const targetPath = path ?? pathname;
      return Boolean(PAGE_MINI_TOURS[targetPath]?.length);
    },
    [pathname],
  );

  const startPageTour = useCallback(
    (path?: string) => {
      const targetPath = path ?? pathname;
      const raw = PAGE_MINI_TOURS[targetPath];
      if (!raw || raw.length === 0) return;
      const steps = filterMountedSteps(raw);
      if (steps.length === 0) return;
      setActiveSteps(steps);
      setStepIndex(0);
      setIsOpen(true);
    },
    [pathname],
  );

  const closeTour = useCallback(() => {
    setIsOpen(false);
    markSeen();
  }, [markSeen]);

  const nextStep = useCallback(() => {
    setStepIndex((prev) => {
      if (prev + 1 >= activeSteps.length) {
        setIsOpen(false);
        markSeen();
        return prev;
      }
      return prev + 1;
    });
  }, [activeSteps.length, markSeen]);

  const prevStep = useCallback(() => {
    setStepIndex((prev) => Math.max(0, prev - 1));
  }, []);

  // Auto-launch overview tour on first visit to /dashboard in Demo Mode.
  useEffect(() => {
    if (!isDemoMode()) return;
    if (typeof window === 'undefined') return;
    try {
      const seen = window.localStorage.getItem(TOUR_SEEN_KEY) === '1';
      setTourSeen(seen);
      if (seen || pathname !== '/dashboard') return;
    } catch {
      return;
    }
    const timer = window.setTimeout(() => {
      startOverviewTour();
    }, 650);
    return () => window.clearTimeout(timer);
  }, [pathname, startOverviewTour]);

  const isTourBlocking =
    isDemoMode() && (isOpen || (pathname === '/dashboard' && !tourSeen));

  const currentStep = activeSteps[stepIndex] ?? null;

  const value = useMemo<TourContextValue>(
    () => ({
      isOpen,
      isTourBlocking,
      activeSteps,
      stepIndex,
      currentStep,
      startOverviewTour,
      startPageTour,
      hasPageTour,
      closeTour,
      nextStep,
      prevStep,
    }),
    [
      isOpen,
      isTourBlocking,
      activeSteps,
      stepIndex,
      currentStep,
      startOverviewTour,
      startPageTour,
      hasPageTour,
      closeTour,
      nextStep,
      prevStep,
    ],
  );

  return <TourContext.Provider value={value}>{children}</TourContext.Provider>;
}

export function HideDuringTour({ children }: { children: ReactNode }) {
  const { isTourBlocking } = useTour();
  if (isTourBlocking) return null;
  return <>{children}</>;
}

export function useTour(): TourContextValue {
  const ctx = useContext(TourContext);
  if (!ctx) {
    throw new Error('useTour must be used inside TourProvider');
  }
  return ctx;
}
