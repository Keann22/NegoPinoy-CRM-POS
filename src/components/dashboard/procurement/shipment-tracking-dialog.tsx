"use client";

import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Copy, Truck } from "lucide-react";
import { ROUTE_LABELS, type TrackingRoute } from "@/lib/online-order-tracking";
import {
  ShipmentTrackingHistory,
  ShipmentTrackingStagesChecklist,
  ShipmentTrackingStatusBanner,
  type TrackingData,
  type TrackingItem,
  type TrackingSavePatch,
} from "./shipment-tracking-stages-section";
import {
  ShipmentTrackingItemsSection,
  type LineEditDraft,
  type NewLineDraft,
} from "./shipment-tracking-items-section";
import { ShipmentTrackingParcelsSection } from "./shipment-tracking-parcels-section";

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Shipment details and stage updates for one or more online-order purchase orders. */
export function ShipmentTrackingDialog({
  open,
  onOpenChange,
  poIds,
  title,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  poIds: string[];
  title?: string;
  onChanged?: () => void;
}) {
  const [selectedPoId, setSelectedPoId] = useState<string | null>(null);
  const [data, setData] = useState<TrackingData | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ route: "" as TrackingRoute | "", platformOrderNo: "", trackingNo: "", expectedArrival: "" });
  const [note, setNote] = useState("");
  // Qty / unit cost typed per purchase line, keyed by item id (online prices change often).
  const [edits, setEdits] = useState<Record<string, LineEditDraft>>({});
  const [showReceived, setShowReceived] = useState(false);
  const [newLine, setNewLine] = useState<NewLineDraft>({ productId: "", name: "", qty: "1", cost: "" });

  const activePoId = selectedPoId && poIds.includes(selectedPoId) ? selectedPoId : poIds[0] || null;

  const applyData = (d: TrackingData) => {
    setData(d);
    setEdits(Object.fromEntries(d.items.map((it) => [it.id, { qty: String(it.expectedQty), cost: it.unitCost ? String(it.unitCost) : "" }])));
    setForm({
      route: d.po.route || "",
      platformOrderNo: d.po.platformOrderNo || "",
      trackingNo: d.po.trackingNo || "",
      expectedArrival: d.po.expectedArrival || "",
    });
  };

  useEffect(() => {
    if (!open || !activePoId) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setData(null);
      setNote("");
      setShowReceived(false);
      setNewLine({ productId: "", name: "", qty: "1", cost: "" });
      try {
        const res = await fetch(`/api/inventory/procurement/tracking?poId=${activePoId}`, { cache: "no-store" });
        const d = await res.json();
        if (!res.ok) throw new Error(d.error || "Failed to load shipment");
        if (!cancelled) applyData(d);
      } catch (e: unknown) {
        if (!cancelled) alert(errMsg(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, activePoId]);

  const save = async (patch: TrackingSavePatch) => {
    if (!activePoId) return;
    setSaving(true);
    try {
      const res = await fetch("/api/inventory/procurement/tracking", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ poId: activePoId, ...patch }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Failed to save");
      applyData(d);
      setNote("");
      onChanged?.();
    } catch (e: unknown) {
      alert("Error: " + errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  const lineChanges = (it: TrackingItem) => {
    const e = edits[it.id];
    if (!e) return null;
    const patch: { qty?: number; unitCost?: number } = {};
    if (e.qty !== "" && Number(e.qty) !== it.expectedQty) patch.qty = Number(e.qty);
    if (e.cost !== "" && Number(e.cost) !== it.unitCost) patch.unitCost = Number(e.cost);
    return Object.keys(patch).length > 0 ? patch : null;
  };
  const changedLines = (data?.items || []).filter((it) => lineChanges(it));

  const reload = async () => {
    if (!activePoId) return;
    const res = await fetch(`/api/inventory/procurement/tracking?poId=${activePoId}`, { cache: "no-store" });
    const d = await res.json();
    if (!res.ok) {
      // Removing the last line deletes the purchase itself.
      onOpenChange(false);
      return;
    }
    applyData(d);
  };

  // Same correction path as Today's Purchases: updates the purchase line, the
  // product's default cost / supplier price, received stock cost and order COGS.
  const saveLines = async () => {
    setSaving(true);
    try {
      for (const it of changedLines) {
        const res = await fetch("/api/inventory/procurement/day-purchases", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ itemId: it.id, ...lineChanges(it) }),
        });
        const d = await res.json();
        if (!res.ok) throw new Error(`${it.productName}: ${d.error || "Failed to save"}`);
      }
      await reload();
      onChanged?.();
    } catch (e: unknown) {
      alert("Error: " + errMsg(e));
      await reload();
    } finally {
      setSaving(false);
    }
  };

  const removeLine = async (it: TrackingItem) => {
    if (!confirm(`Remove ${it.productName} from this purchase?`)) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/inventory/procurement/day-purchases?itemId=${it.id}`, { method: "DELETE" });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Failed to remove");
      await reload();
      onChanged?.();
    } catch (e: unknown) {
      alert("Error: " + errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  const addLine = async () => {
    if (!activePoId || !newLine.productId) return alert("Pick a product first.");
    setSaving(true);
    try {
      const res = await fetch("/api/inventory/procurement/tracking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poId: activePoId,
          lines: [{ productId: newLine.productId, qty: Number(newLine.qty), cost: Number(newLine.cost || 0) }],
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || "Failed to add item");
      applyData(d);
      setNewLine({ productId: "", name: "", qty: "1", cost: "" });
      onChanged?.();
    } catch (e: unknown) {
      alert("Error: " + errMsg(e));
    } finally {
      setSaving(false);
    }
  };

  const route = data?.po.route || null;
  const detailsChanged =
    !!data &&
    (form.platformOrderNo !== (data.po.platformOrderNo || "") ||
      form.trackingNo !== (data.po.trackingNo || "") ||
      form.expectedArrival !== (data.po.expectedArrival || "") ||
      form.route !== (data.po.route || ""));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Truck className="w-5 h-5 text-sky-600" />
            {title || "Shipment Tracking"}
          </DialogTitle>
        </DialogHeader>

        {poIds.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {poIds.map((id, i) => (
              <button
                key={id}
                onClick={() => setSelectedPoId(id)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold ${id === activePoId ? "bg-sky-600 text-white border-sky-600" : "bg-white text-slate-600 hover:bg-slate-50"}`}
              >
                Shipment {i + 1}
              </button>
            ))}
          </div>
        )}

        {loading || !data ? (
          <div className="py-8 text-center text-slate-500 text-sm">Loading shipment...</div>
        ) : (
          <div className="space-y-5">
            {route && (
              <ShipmentTrackingStatusBanner data={data} route={route} saving={saving} note={note} onSave={save} />
            )}

            <div className="space-y-3">
              {!route && (
                <p className="text-sm text-slate-600">This purchase isn&apos;t tracked yet. Pick a route to start tracking it.</p>
              )}
              <div className="space-y-1">
                <label className="text-xs text-slate-600">Route</label>
                <select
                  className="w-full border p-2 rounded-md bg-white text-sm"
                  value={form.route}
                  onChange={(e) => setForm((f) => ({ ...f, route: e.target.value as TrackingRoute | "" }))}
                >
                  <option value="">Not tracked</option>
                  {(Object.keys(ROUTE_LABELS) as TrackingRoute[]).map((r) => (
                    <option key={r} value={r}>{ROUTE_LABELS[r]}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs text-slate-600 flex items-center h-4">Platform order #</label>
                  <input
                    className="w-full border p-2 rounded-md text-sm font-mono"
                    value={form.platformOrderNo}
                    onChange={(e) => setForm((f) => ({ ...f, platformOrderNo: e.target.value }))}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-slate-600 flex items-center justify-between h-4">
                    Tracking #
                    {data.po.trackingNo && (
                      <button
                        type="button"
                        className="text-sky-600 hover:text-sky-800 flex items-center gap-0.5"
                        onClick={() => navigator.clipboard.writeText(data.po.trackingNo || "")}
                        title="Copy tracking number"
                      >
                        <Copy className="w-3 h-3" /> copy
                      </button>
                    )}
                  </label>
                  <input
                    className="w-full border p-2 rounded-md text-sm font-mono"
                    value={form.trackingNo}
                    onChange={(e) => setForm((f) => ({ ...f, trackingNo: e.target.value }))}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-slate-600">Expected arrival</label>
                <input
                  type="date"
                  className="w-full border p-2 rounded-md text-sm"
                  value={form.expectedArrival}
                  onChange={(e) => setForm((f) => ({ ...f, expectedArrival: e.target.value }))}
                />
              </div>
              {detailsChanged && (
                <Button
                  size="sm"
                  disabled={saving}
                  onClick={() =>
                    save({
                      route: form.route || null,
                      platformOrderNo: form.platformOrderNo,
                      trackingNo: form.trackingNo,
                      expectedArrival: form.expectedArrival,
                    })
                  }
                  className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
                >
                  {saving ? "Saving..." : "Save details"}
                </Button>
              )}
            </div>

            {(route === "china_import" || (data.parcels && data.parcels.length > 0)) && (
              <ShipmentTrackingParcelsSection
                poId={data.po.id}
                parcels={data.parcels || []}
                onLinked={reload}
              />
            )}

            {route && (
              <ShipmentTrackingStagesChecklist
                route={route}
                currentStage={data.po.stage}
                note={note}
                onNoteChange={setNote}
                saving={saving}
                onSave={save}
              />
            )}

            <ShipmentTrackingItemsSection
              items={data.items}
              edits={edits}
              onEditChange={(itemId, next) => setEdits((prev) => ({ ...prev, [itemId]: next }))}
              showReceived={showReceived}
              onToggleReceived={() => setShowReceived((v) => !v)}
              newLine={newLine}
              onNewLineChange={setNewLine}
              changedCount={changedLines.length}
              saving={saving}
              onRemoveLine={removeLine}
              onAddLine={addLine}
              onSaveLines={saveLines}
            />

            <ShipmentTrackingHistory events={data.events} route={route} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
