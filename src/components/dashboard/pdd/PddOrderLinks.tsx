'use client';

import { useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';

/** Copy a PDD order # / open it in Pinduoduo, so PDD Sync can capture its tracking. */
export function PddOrderLinks({ orderNo }: { orderNo: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(orderNo);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            // Clipboard blocked: the order # is shown next to the button.
          }
        }}
        className="inline-flex items-center gap-1 rounded border bg-white px-1.5 py-0.5 hover:bg-slate-100"
      >
        {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
        {copied ? 'Copied' : 'Copy order #'}
      </button>
      <a
        href={`https://mobile.yangkeduo.com/order.html?order_sn=${encodeURIComponent(orderNo)}`}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 rounded border bg-white px-1.5 py-0.5 hover:bg-slate-100"
      >
        <ExternalLink className="w-3 h-3" /> Open in PDD
      </a>
    </span>
  );
}
