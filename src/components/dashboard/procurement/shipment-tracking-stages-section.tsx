"use client";

import { Button } from "@/components/ui/button";
import { Check, ChevronRight } from "lucide-react";
import {
  daysSince,
  findStage,
  PHASE_LABELS,
  ROUTE_STAGES,
  stageIndex,
  transitStatus,
  type TrackingRoute,
} from "@/lib/online-order-tracking";
import { STATUS_STYLES } from "./in-transit-chip";

export interface TrackingItem {
  id: string;
  productName: string;
  supplierName: string | null;
  expectedQty: number;
  receivedQty: number;
  unitCost: number;
}

export interface TrackingEvent {
  id: string;
  stage: string;
  note: string | null;
  by: string | null;
  at: string;
}

export interface TrackingParcel {
  id: string;
  chinaTrackingNo: string | null;
  status: string;
  phTrackingNo: string | null;
  courier: string | null;
  packageStatus: string | null;
  deliveredAt: string | null;
}

export interface TrackingData {
  po: {
    id: string;
    orderedAt: string;
    route: TrackingRoute | null;
    platformOrderNo: string | null;
    trackingNo: string | null;
    stage: string | null;
    stageAt: string | null;
    expectedArrival: string | null;
  };
  items: TrackingItem[];
  events: TrackingEvent[];
  parcels?: TrackingParcel[];
}

export type TrackingSavePatch = {
  stage?: string;
  note?: string;
  route?: TrackingRoute | null;
  platformOrderNo?: string;
  trackingNo?: string;
  expectedArrival?: string;
};

const fmtPht = (iso: string) =>
  new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const fmtDate = (ymd: string) =>
  new Date(`${ymd}T00:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric" });

export function ShipmentTrackingStatusBanner({
  data,
  route,
  saving,
  note,
  onSave,
}: {
  data: TrackingData;
  route: TrackingRoute;
  saving: boolean;
  note: string;
  onSave: (patch: TrackingSavePatch) => void;
}) {
  const stages = ROUTE_STAGES[route];
  const currentIdx = stageIndex(route, data.po.stage);
  const current = findStage(route, data.po.stage);
  const next = currentIdx >= 0 ? stages[currentIdx + 1] : null;
  const status = transitStatus({
    stage: data.po.stage,
    expectedArrival: data.po.expectedArrival,
    orderedAt: data.po.orderedAt,
  });

  if (!current || !status) return null;

  return (
    <div className={`rounded-lg border p-3 ${STATUS_STYLES[status]}`}>
      <div className="text-xs font-semibold uppercase tracking-wide opacity-80">
        {PHASE_LABELS[current.phase]} · step {currentIdx + 1} of {stages.length}
      </div>
      <div className="text-lg font-bold">{current.label}</div>
      <div className="text-xs mt-1 opacity-90">
        Ordered {daysSince(data.po.orderedAt)} days ago
        {data.po.expectedArrival && <> · expected {fmtDate(data.po.expectedArrival)}</>}
        {data.po.stageAt && <> · updated {fmtPht(data.po.stageAt)}</>}
      </div>
      {status === "delivered" && (
        <div className="text-xs mt-2 font-semibold">Delivered — receive it on the Receive page to add it to stock.</div>
      )}
      {next && (
        <Button
          size="sm"
          disabled={saving}
          onClick={() => onSave({ stage: next.key, note })}
          className="mt-3 w-full bg-sky-600 hover:bg-sky-700 text-white font-bold"
        >
          Mark next: {next.label} <ChevronRight className="w-4 h-4 ml-1" />
        </Button>
      )}
    </div>
  );
}

export function ShipmentTrackingStagesChecklist({
  route,
  currentStage,
  note,
  onNoteChange,
  saving,
  onSave,
}: {
  route: TrackingRoute;
  currentStage: string | null;
  note: string;
  onNoteChange: (note: string) => void;
  saving: boolean;
  onSave: (patch: TrackingSavePatch) => void;
}) {
  const stages = ROUTE_STAGES[route];
  const currentIdx = stageIndex(route, currentStage);

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <input
          className="flex-1 border p-2 rounded-md text-sm"
          placeholder="Note for the next update (optional)"
          value={note}
          onChange={(e) => onNoteChange(e.target.value)}
        />
        <Button size="sm" variant="outline" disabled={saving || !note.trim()} onClick={() => onSave({ note })}>
          Add note
        </Button>
      </div>
      <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide">All stages (click to set)</div>
      <ol className="border rounded-md divide-y max-h-72 overflow-y-auto">
        {stages.map((s, i) => {
          const done = i < currentIdx;
          const isCurrent = i === currentIdx;
          const newPhase = i === 0 || stages[i - 1].phase !== s.phase;
          return (
            <li key={s.key}>
              {newPhase && (
                <div className="px-3 pt-2 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                  {PHASE_LABELS[s.phase]}
                </div>
              )}
              <button
                disabled={saving || isCurrent}
                onClick={() => onSave({ stage: s.key, note })}
                className={`w-full flex items-center gap-2 px-3 py-1.5 text-left text-sm ${
                  isCurrent ? "bg-sky-50 font-bold text-sky-800" : done ? "text-slate-400 hover:bg-slate-50" : "text-slate-700 hover:bg-slate-50"
                }`}
              >
                <span
                  className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                    done ? "bg-emerald-500 border-emerald-500" : isCurrent ? "bg-sky-600 border-sky-600" : "border-slate-300"
                  }`}
                >
                  {(done || isCurrent) && <Check className="w-3 h-3 text-white" />}
                </span>
                {s.label}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function ShipmentTrackingHistory({
  events,
  route,
}: {
  events: TrackingEvent[];
  route: TrackingRoute | null;
}) {
  if (events.length === 0) return null;
  return (
    <div className="space-y-1">
      <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide">History</div>
      <ul className="text-xs space-y-1.5">
        {events.map((e) => (
          <li key={e.id} className="flex gap-2">
            <span className="text-slate-400 shrink-0 w-28">{fmtPht(e.at)}</span>
            <span className="text-slate-700">
              {e.stage !== "note" && <strong>{findStage(route, e.stage)?.label || e.stage}</strong>}
              {e.note && <span className="text-slate-600">{e.stage !== "note" ? " — " : ""}{e.note}</span>}
              {e.by && <span className="text-slate-400"> · {e.by}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
