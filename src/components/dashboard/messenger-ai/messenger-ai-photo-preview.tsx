'use client';

import React, { useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';

/**
 * Small preview of the customer's photo on a Copilot card (owner, 2026-11-30). Payment
 * screenshots are saved in our storage and load fast; other photos are Facebook links that
 * stop working after a few days, so a failed load says so instead of showing a broken image.
 * Lazy-loaded: only cards scrolled into view download their photo.
 */
export function MessengerAiPhotoPreview({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <ImageIcon className="w-3.5 h-3.5" /> Photo expired: open the chat to see it.
      </div>
    );
  }

  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="inline-block group" title="Tap to see it full size">
      {/* eslint-disable-next-line @next/next/no-img-element -- external/storage photo, size unknown */}
      <img
        src={url}
        alt="Photo the customer sent"
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className="max-h-[120px] max-w-full w-auto rounded-lg border border-border object-contain bg-background group-hover:opacity-90"
      />
      <span className="block text-[10px] text-blue-600 group-hover:underline mt-0.5">Tap to see full size</span>
    </a>
  );
}
