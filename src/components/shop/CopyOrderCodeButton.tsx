'use client';

import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

export function CopyOrderCodeButton({ orderCode }: { orderCode: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const text = `CONFIRM ${orderCode}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.focus();
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // Ignore clipboard permission denials in restricted WebViews
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#1B365D] bg-[#EEF3FA] px-4 py-2 text-xs font-bold text-[#1B365D] active:scale-95"
    >
      {copied ? <Check className="h-4 w-4 text-[#166534]" /> : <Copy className="h-4 w-4" />}
      <span>{copied ? `Copied: CONFIRM ${orderCode}` : `Copy "CONFIRM ${orderCode}"`}</span>
    </button>
  );
}
