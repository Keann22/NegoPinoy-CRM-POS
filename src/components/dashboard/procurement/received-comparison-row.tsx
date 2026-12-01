"use client";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Loader2 } from "lucide-react";
import type { SupplierOption } from "@/types";
import type { ReceivedRow, ReceivedKind } from "@/lib/services/purchase-summary-service";

export const peso = (n: number) =>
  `₱${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Nobody has compared these against the supplier's receipt yet.
export const NEEDS_CHECK: ReceivedKind[] = ["auto", "unexpected", "draft"];

export type Draft = { bought: string; unitCost: string; supplierId: string };

export const diffOf = (r: ReceivedRow) => (r.bought === null ? 0 : r.received - r.bought);

// Same rule as the Confirm/Record button.
export const canSave = (row: ReceivedRow, d: Draft | undefined) =>
  !!d && Number(d.bought) >= 1 && (row.kind === "auto" || Number(d.unitCost) > 0);

function ResultBadge({ diff, unchecked }: { diff: number; unchecked: boolean }) {
  if (diff > 0) return <Badge className="bg-red-100 text-red-800 hover:bg-red-100 whitespace-nowrap">+{diff} over</Badge>;
  if (diff < 0) return <Badge className="bg-red-100 text-red-800 hover:bg-red-100 whitespace-nowrap">{-diff} short</Badge>;
  if (unchecked) return <Badge className="bg-amber-100 text-amber-900 hover:bg-amber-100 whitespace-nowrap">Not checked</Badge>;
  return <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 whitespace-nowrap">OK</Badge>;
}

/**
 * One product = one line across both panels, so a blank on either side is a
 * visible gap: bought but not received, or received but never bought.
 */
export function ReceivedComparisonRow({
  row,
  draft,
  suppliers,
  isManagement,
  savingKey,
  filledFromReceipt,
  onDraftChange,
  onSave,
}: {
  row: ReceivedRow;
  draft: Draft | undefined;
  suppliers: SupplierOption[];
  isManagement: boolean;
  savingKey: string | null;
  filledFromReceipt: boolean;
  onDraftChange: (patch: Partial<Draft>) => void;
  onSave: () => void;
}) {
  const unchecked = NEEDS_CHECK.includes(row.kind);
  // Admin fills these in from the supplier's receipt.
  const editable = isManagement && unchecked && !!draft;
  const busy = savingKey === row.key;
  // While typing, compare against the typed quantity so the gap shows before saving.
  const diff = editable && draft.bought !== "" ? row.received - (Number(draft.bought) || 0) : diffOf(row);
  // Staff have no inputs, so an unchecked row shows them the same quantity the
  // admin's box starts with (the staff count). It still reads "Not checked".
  const shownBought = row.bought ?? (isManagement ? null : row.received);

  return (
    <div className={`grid grid-cols-2 divide-x border-t ${unchecked ? "bg-amber-50/40" : ""}`}>
      {/* BOUGHT */}
      <div className="p-3 min-w-0">
        {editable ? (
          <div className="space-y-2">
            {filledFromReceipt ? (
              <p className="text-xs text-emerald-700">Filled from the receipt. Check it, then Confirm.</p>
            ) : (
              <p className="text-xs text-amber-800">
                {row.kind === "auto" ? "Nothing entered — filled from the staff count and the last price" : "Nothing entered"}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="number"
                inputMode="numeric"
                min={1}
                className="w-16 border border-indigo-300 p-2 rounded-md text-right text-sm font-bold"
                value={draft.bought}
                onChange={(e) => onDraftChange({ bought: e.target.value })}
                title="Quantity on the supplier's receipt"
              />
              <span className="text-slate-400 text-sm">×</span>
              <input
                type="number"
                inputMode="decimal"
                placeholder="price"
                className={`w-24 border p-2 rounded-md text-right text-sm ${!(Number(draft.unitCost) > 0) ? "border-amber-400" : ""}`}
                value={draft.unitCost}
                onChange={(e) => onDraftChange({ unitCost: e.target.value })}
                title="Unit price on the supplier's receipt"
              />
              <span className="text-sm font-semibold text-slate-700 ml-auto">
                {peso((Number(draft.bought) || 0) * (Number(draft.unitCost) || 0))}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <select
                className={`flex-1 min-w-0 border p-2 rounded-md bg-white text-sm ${!draft.supplierId ? "border-amber-400" : ""}`}
                value={draft.supplierId}
                onChange={(e) => onDraftChange({ supplierId: e.target.value })}
              >
                <option value="">-- Select supplier --</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <Button
                size="sm"
                className="bg-emerald-600 hover:bg-emerald-700 text-white shrink-0"
                onClick={onSave}
                disabled={busy || savingKey !== null || !canSave(row, draft)}
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : row.kind === "auto" ? "Confirm" : "Record"}
              </Button>
            </div>
          </div>
        ) : shownBought === null ? (
          <p className="text-sm text-slate-400 italic">(nothing entered)</p>
        ) : (
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm font-medium text-slate-800 min-w-0">{row.productName}</p>
            <p className="text-sm whitespace-nowrap text-right">
              <span className="font-bold">{shownBought}</span>
              {isManagement && <span className="text-slate-500"> × {peso(row.unitCost)}</span>}
              {isManagement && <span className="block text-xs font-semibold text-slate-700">{peso(shownBought * row.unitCost)}</span>}
            </p>
          </div>
        )}
      </div>

      {/* RECEIVED */}
      <div className="p-3 min-w-0">
        {row.kind === "pending" ? (
          <p className="text-sm text-slate-400 italic">(not received)</p>
        ) : (
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm font-medium text-slate-800 min-w-0">{row.productName}</p>
            <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 shrink-0 max-w-[45%]">
              <span className="text-sm font-bold">{row.received}</span>
              <ResultBadge diff={diff} unchecked={unchecked} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
