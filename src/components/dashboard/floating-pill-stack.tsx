'use client';

import React, { createContext, useContext, useState } from 'react';
import { createPortal } from 'react-dom';

/** Lowest priority sits at the bottom of the left-side stack (closest to the thumb). */
export const FLOATING_PILL_PRIORITY = {
  desk: 1,
  returns: 2,
  shipHolds: 3,
  busSf: 4,
  handoverWatch: 5,
  recount: 6,
} as const;

export function sortPillPriorities<T extends { priority: number }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.priority - b.priority);
}

const FloatingPillStackContext = createContext<HTMLDivElement | null>(null);

/**
 * Renders one shared left-side container for every minimized pop-up pill so they
 * stack cleanly without overlapping on desktop or mobile.
 */
export function FloatingPillStackProvider({ children }: { children: React.ReactNode }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);

  return (
    <FloatingPillStackContext.Provider value={container}>
      {children}
      <div
        ref={setContainer}
        data-floating-pill-stack="true"
        className="fixed bottom-4 left-4 z-50 flex flex-col-reverse items-start gap-2 max-h-[70dvh] max-w-[calc(100vw-2rem)] overflow-y-auto pointer-events-none print:hidden"
      />
    </FloatingPillStackContext.Provider>
  );
}

/** Portals a minimized pill into the shared left-side stack ordered by `priority`. */
export function FloatingPill({
  priority,
  children,
}: {
  priority: number;
  children: React.ReactNode;
}) {
  const container = useContext(FloatingPillStackContext);
  if (!container) return null;

  return createPortal(
    <div
      style={{ order: priority }}
      data-pill-priority={priority}
      className="pointer-events-auto shrink-0 max-w-full"
    >
      {children}
    </div>,
    container
  );
}
