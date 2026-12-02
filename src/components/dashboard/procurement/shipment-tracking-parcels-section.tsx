"use client";

import { useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Copy, ExternalLink, Loader2, Package, Plus } from "lucide-react";
import { classifyTrackingCode, parseTrackingBulkText } from "@/lib/pdd-tracking-classifier";
import type { TrackingParcel } from "./shipment-tracking-stages-section";

interface ShipmentTrackingParcelsSectionProps {
  poId: string;
  parcels: TrackingParcel[];
  onLinked: () => Promise<void>;
}

const PARCEL_STATUS_CLS: Record<string, string> = {
  expected: "bg-slate-100 text-slate-700",
  in_bag: "bg-indigo-100 text-indigo-800",
  unboxed: "bg-emerald-100 text-emerald-800",
  partial_split: "bg-amber-100 text-amber-800",
  missing_from_bag: "bg-red-100 text-red-800",
  discrepancy: "bg-red-100 text-red-800",
};

export function ShipmentTrackingParcelsSection({
  poId,
  parcels,
  onLinked,
}: ShipmentTrackingParcelsSectionProps) {
  const [adding, setAdding] = useState(false);
  const [rawInput, setRawInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = rawInput.trim();
    if (!raw) return;
    setSaving(true);
    setErr(null);
    try {
      const parsed = parseTrackingBulkText(raw);
      const single = classifyTrackingCode(raw);
      const phTrackingNo = parsed.phWaybills[0] || (single.kind === "ph_waybill" ? single.normalized : null);
      const chinaTrackingNo =
        parsed.chinaTrackings[0] ||
        (single.kind === "china_express" ? single.normalized : !phTrackingNo ? raw : null);

      const res = await fetch("/api/inventory/pdd/aging", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poIds: [poId],
          phTrackingNo,
          chinaTrackingNo,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to link tracking");
      setRawInput("");
      setAdding(false);
      await onLinked();
    } catch (error: unknown) {
      setErr(error instanceof Error ? error.message : "Failed to link tracking");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-2 border-t pt-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
          <Package className="w-4 h-4 text-indigo-600" />
          <span>Split China Boxes &amp; PH Bags ({parcels.length})</span>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/dashboard/inventory/pdd-unbox"
            className="text-[11px] font-medium text-indigo-600 hover:underline flex items-center gap-0.5"
          >
            Unbox <ExternalLink className="w-3 h-3" />
          </Link>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => {
              setAdding((v) => !v);
              setErr(null);
            }}
          >
            <Plus className="w-3.5 h-3.5 mr-1" /> Add Box / Bag
          </Button>
        </div>
      </div>

      {adding && (
        <form onSubmit={handleAdd} className="space-y-1.5 bg-slate-50 p-2.5 rounded-md border">
          <div className="flex gap-1.5">
            <Input
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              placeholder="Paste China tracking # and/or PH J&T waybill..."
              className="h-8 text-xs bg-white"
            />
            <Button
              type="submit"
              size="sm"
              disabled={saving || !rawInput.trim()}
              className="h-8 px-3 text-xs bg-indigo-600 hover:bg-indigo-700 shrink-0"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Link"}
            </Button>
          </div>
          {err && <p className="text-[11px] text-red-600">{err}</p>}
        </form>
      )}

      {parcels.length === 0 ? (
        <p className="text-xs text-muted-foreground">No split China boxes or PH bags linked yet.</p>
      ) : (
        <div className="space-y-1.5">
          {parcels.map((p, idx) => (
            <div
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-slate-50/70 px-2.5 py-2 text-xs"
            >
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-slate-600">Box {idx + 1}:</span>
                  <span className="font-mono font-medium text-slate-900">
                    {p.chinaTrackingNo || "No China tracking # yet"}
                  </span>
                  {p.chinaTrackingNo && (
                    <button
                      type="button"
                      onClick={() => navigator.clipboard.writeText(p.chinaTrackingNo || "")}
                      className="text-sky-600 hover:text-sky-800"
                      title="Copy China tracking #"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                  )}
                </div>
                {p.phTrackingNo && (
                  <div className="flex items-center gap-1.5 text-[11px] text-indigo-700">
                    <Badge className="bg-indigo-100 text-indigo-800 hover:bg-indigo-100 text-[10px] px-1.5 py-0">
                      PH Bag: {p.phTrackingNo}
                    </Badge>
                    {p.courier && <span>{p.courier}</span>}
                    <button
                      type="button"
                      onClick={() => navigator.clipboard.writeText(p.phTrackingNo || "")}
                      className="text-indigo-600 hover:text-indigo-800"
                      title="Copy PH waybill"
                    >
                      <Copy className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
              <Badge className={`${PARCEL_STATUS_CLS[p.status] || "bg-slate-100 text-slate-700"} text-[10px] capitalize`}>
                {p.status.replace(/_/g, " ")}
              </Badge>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
