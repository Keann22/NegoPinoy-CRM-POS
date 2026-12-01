"use client";

import { Button } from "@/components/ui/button";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { ProductPicker } from "./product-picker";
import type { TrackingItem } from "./shipment-tracking-stages-section";

export interface LineEditDraft {
  qty: string;
  cost: string;
}

export interface NewLineDraft {
  productId: string;
  name: string;
  qty: string;
  cost: string;
}

export function ShipmentTrackingItemsSection({
  items,
  edits,
  onEditChange,
  showReceived,
  onToggleReceived,
  newLine,
  onNewLineChange,
  changedCount,
  saving,
  onRemoveLine,
  onAddLine,
  onSaveLines,
}: {
  items: TrackingItem[];
  edits: Record<string, LineEditDraft>;
  onEditChange: (itemId: string, next: LineEditDraft) => void;
  showReceived: boolean;
  onToggleReceived: () => void;
  newLine: NewLineDraft;
  onNewLineChange: (next: NewLineDraft) => void;
  changedCount: number;
  saving: boolean;
  onRemoveLine: (item: TrackingItem) => void;
  onAddLine: () => void;
  onSaveLines: () => void;
}) {
  const orderTotal = items.reduce(
    (sum, it) => sum + (Number(edits[it.id]?.qty) || 0) * (Number(edits[it.id]?.cost) || 0),
    0
  );
  const waitingItems = items.filter((it) => it.receivedQty < it.expectedQty);
  const receivedItems = items.filter((it) => it.receivedQty >= it.expectedQty);

  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between">
        <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Items in this purchase</div>
        <div className="text-xs text-slate-500">
          Total <span className="font-bold text-slate-800">₱{orderTotal.toLocaleString("en-PH", { maximumFractionDigits: 2 })}</span>
        </div>
      </div>
      <div className="border rounded-md divide-y text-sm">
        {[...waitingItems, ...(showReceived ? receivedItems : [])].map((it) => {
          const e = edits[it.id] || { qty: "", cost: "" };
          const qtyEdited = e.qty !== "" && Number(e.qty) !== it.expectedQty;
          const costEdited = e.cost !== "" && Number(e.cost) !== it.unitCost;
          const done = it.receivedQty >= it.expectedQty;
          return (
            <div key={it.id} className={`px-3 py-2 space-y-1 ${done ? "bg-slate-50" : ""}`}>
              <div className="flex items-start justify-between gap-2">
                <span className="text-slate-700 min-w-0">
                  {it.productName}
                  {it.supplierName && <span className="text-xs text-slate-400"> · {it.supplierName}</span>}
                </span>
                {it.receivedQty === 0 ? (
                  <button
                    onClick={() => onRemoveLine(it)}
                    disabled={saving}
                    className="text-slate-400 hover:text-red-500 p-0.5 shrink-0"
                    title="Remove from this purchase"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                ) : (
                  // Received units are in stock and this line is their purchase record.
                  <button
                    onClick={() =>
                      alert(`${it.receivedQty} pcs were already received, so this item can't be removed. Lower the quantity to ${it.receivedQty} instead if the rest won't arrive.`)
                    }
                    className="text-slate-300 cursor-not-allowed p-0.5 shrink-0"
                    title="Already received — lower the quantity instead"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className={`text-xs font-semibold flex-1 ${done ? "text-emerald-600" : "text-slate-500"}`}>
                  {it.receivedQty > 0 ? `${it.receivedQty} received` : "Not received yet"}
                </span>
                <input
                  type="number"
                  min="1"
                  className={`w-16 px-2 py-1 border rounded-md text-right text-sm ${qtyEdited ? "border-amber-400 bg-amber-50" : ""}`}
                  value={e.qty}
                  onChange={(ev) => onEditChange(it.id, { ...e, qty: ev.target.value })}
                  title="Quantity bought"
                />
                <span className="text-xs text-slate-400">pcs ×</span>
                <div className="relative" title="Unit cost actually paid">
                  <span className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 text-xs">₱</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className={`w-24 pl-5 pr-2 py-1 border rounded-md text-right text-sm ${costEdited ? "border-amber-400 bg-amber-50" : ""}`}
                    value={e.cost}
                    onChange={(ev) => onEditChange(it.id, { ...e, cost: ev.target.value })}
                    placeholder="0.00"
                  />
                </div>
              </div>
            </div>
          );
        })}
        {receivedItems.length > 0 && (
          <button
            onClick={onToggleReceived}
            className="w-full flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-500 hover:bg-slate-50"
          >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showReceived ? "rotate-180" : ""}`} />
            {showReceived ? "Hide" : "Show"} {receivedItems.length} already received
          </button>
        )}
        <div className="px-3 py-2 space-y-2 bg-slate-50/60">
          <ProductPicker
            label={newLine.name || "+ Add item to this purchase..."}
            onSelect={(p) => onNewLineChange({ ...newLine, productId: p.id, name: p.name })}
          />
          {newLine.productId && (
            <div className="flex items-center gap-2">
              <input
                type="number"
                min="1"
                className="w-16 px-2 py-1 border rounded-md text-right text-sm"
                value={newLine.qty}
                onChange={(ev) => onNewLineChange({ ...newLine, qty: ev.target.value })}
                title="Quantity bought"
              />
              <span className="text-xs text-slate-400">pcs ×</span>
              <div className="relative">
                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 text-xs">₱</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  className="w-24 pl-5 pr-2 py-1 border rounded-md text-right text-sm"
                  value={newLine.cost}
                  onChange={(ev) => onNewLineChange({ ...newLine, cost: ev.target.value })}
                  placeholder="0.00"
                />
              </div>
              <Button size="sm" disabled={saving} onClick={onAddLine} className="ml-auto bg-emerald-600 hover:bg-emerald-700 text-white font-bold">
                <Plus className="w-4 h-4 mr-1" /> Add
              </Button>
            </div>
          )}
        </div>
      </div>
      {changedCount > 0 && (
        <Button
          size="sm"
          disabled={saving}
          onClick={onSaveLines}
          className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
        >
          {saving ? "Saving..." : `Save changes to ${changedCount} item${changedCount > 1 ? "s" : ""}`}
        </Button>
      )}
    </div>
  );
}
