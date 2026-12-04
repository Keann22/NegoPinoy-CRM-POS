'use client';

import { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import { PartOnlyInput } from '@/components/dashboard/supplier-returns/part-only-input';
import type { NewReturnPiece, ReturnableOrderLine } from '@/types/customer-returns.types';

interface Props {
  lines: ReturnableOrderLine[];
  /** Start every line at what is still free (an RTS parcel usually holds the whole order). */
  startFull?: boolean;
  onChange: (pieces: NewReturnPiece[]) => void;
}

const num = (v: string | undefined, max: number) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));

/**
 * Which pieces of the order are in the case. A bundle line can be narrowed to
 * some of its parts ("Pick part(s) only"); any other line can say only one part
 * of it is involved ("Part only?", e.g. the lid).
 */
export function ReturnPiecesPicker({ lines, startFull = false, onChange }: Props) {
  const [qty, setQty] = useState<Record<string, string>>({});
  const [partsMode, setPartsMode] = useState<Set<string>>(new Set());
  const [partQty, setPartQty] = useState<Record<string, string>>({});
  const [partOnly, setPartOnly] = useState<Set<string>>(new Set());
  const [partText, setPartText] = useState<Record<string, string>>({});

  useEffect(() => {
    setQty(Object.fromEntries(lines.map((l) => [l.orderItemId, startFull ? String(Math.max(0, l.orderedQty - l.inOpenCaseQty)) : ''])));
    setPartsMode(new Set());
    setPartQty({});
    setPartOnly(new Set());
    setPartText({});
  }, [lines, startFull]);

  useEffect(() => {
    const out: NewReturnPiece[] = [];
    for (const l of lines) {
      const free = Math.max(0, l.orderedQty - l.inOpenCaseQty);
      if (l.bundleComponents && partsMode.has(l.orderItemId)) {
        for (const c of l.bundleComponents) {
          const n = num(partQty[`${l.orderItemId}:${c.productId}`], free * c.qtyPerBundle);
          if (n > 0) out.push({ orderItemId: l.orderItemId, qty: n, productId: c.productId, productName: c.productName });
        }
        continue;
      }
      const n = num(qty[l.orderItemId], free);
      if (n === 0) continue;
      const part = partOnly.has(l.orderItemId) ? partText[l.orderItemId]?.trim() : '';
      out.push({ orderItemId: l.orderItemId, qty: n, ...(part ? { partDescription: part } : {}) });
    }
    onChange(out);
  }, [lines, qty, partsMode, partQty, partOnly, partText, onChange]);

  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  };

  return (
    <div className="space-y-1.5">
      {lines.map((l) => {
        const free = Math.max(0, l.orderedQty - l.inOpenCaseQty);
        const inParts = !!l.bundleComponents && partsMode.has(l.orderItemId);
        return (
          <div key={l.orderItemId} className="space-y-2 rounded border p-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm leading-tight break-words">{l.productName}</p>
                <p className="text-[11px] text-muted-foreground">
                  Ordered {l.orderedQty}{l.inOpenCaseQty ? ` · ${l.inOpenCaseQty} already in an open case` : ''}
                </p>
              </div>
              {!inParts && (
                <Input
                  type="number" inputMode="numeric" min={0} max={free} className="w-16 shrink-0" disabled={free === 0} placeholder="0"
                  value={qty[l.orderItemId] ?? ''} onChange={(e) => setQty((q) => ({ ...q, [l.orderItemId]: e.target.value }))}
                />
              )}
            </div>
            {free > 0 && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={l.bundleComponents ? inParts : partOnly.has(l.orderItemId)}
                  onChange={() => l.bundleComponents ? setPartsMode((s) => toggle(s, l.orderItemId)) : setPartOnly((s) => toggle(s, l.orderItemId))}
                />
                {l.bundleComponents ? 'Pick part(s) only' : 'Part only?'}
              </label>
            )}
            {inParts && l.bundleComponents!.map((c) => {
              const key = `${l.orderItemId}:${c.productId}`;
              return (
                <div key={key} className="flex items-center justify-between gap-2 pl-3">
                  <p className="min-w-0 text-xs break-words">{c.productName}</p>
                  <Input
                    type="number" inputMode="numeric" min={0} max={free * c.qtyPerBundle} className="h-8 w-16 shrink-0" placeholder="0"
                    value={partQty[key] ?? ''} onChange={(e) => setPartQty((q) => ({ ...q, [key]: e.target.value }))}
                  />
                </div>
              );
            })}
            {!l.bundleComponents && partOnly.has(l.orderItemId) && (
              <PartOnlyInput value={partText[l.orderItemId] || ''} onChange={(v) => setPartText((t) => ({ ...t, [l.orderItemId]: v }))} />
            )}
          </div>
        );
      })}
    </div>
  );
}
