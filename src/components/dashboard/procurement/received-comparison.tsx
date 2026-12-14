"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Camera, Loader2 } from "lucide-react";
import type { SupplierOption } from "@/types";
import type { ReceivedRow } from "@/lib/services/purchase-summary-service";
import { useGalleryImageAccept } from "@/hooks/useGalleryImageAccept";
import { isLikelyReceiptImage, receiptFileToDataUri } from "@/lib/receipt-image";
import {
  canSave,
  diffOf,
  NEEDS_CHECK,
  peso,
  ReceivedComparisonRow,
  type Draft,
} from "./received-comparison-row";

const NO_SUPPLIER = "No Supplier";

// One line read off the receipt, as /api/inventory/scan-receipt returns it.
type ScannedLine = {
  rawText: string;
  qty: number;
  unitCost: number;
  match: { productId: string; productName: string } | null;
};

// What the receipt said that the Bought/Received rows can't show by themselves.
type ReceiptNote = { tone: "red" | "amber"; text: string };
type ScanResult = { lineCount: number; filledKeys: string[]; notes: ReceiptNote[] };

// Needs-check first, then real mismatches, then the quiet rows.
const rank = (r: ReceivedRow) => {
  if (NEEDS_CHECK.includes(r.kind)) return 0;
  if (r.kind === "pending") return 2;
  return diffOf(r) !== 0 ? 1 : 3;
};
const byRank = (a: ReceivedRow, b: ReceivedRow) => rank(a) - rank(b) || a.productName.localeCompare(b.productName);

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function ReceivedComparison({
  rows,
  suppliers,
  isManagement,
  onSaved,
}: {
  rows: ReceivedRow[];
  suppliers: SupplierOption[];
  isManagement: boolean;
  // Fired after a confirm/record so the popup reloads.
  onSaved: () => Promise<void> | void;
}) {
  // What the admin is typing from the supplier's receipt, keyed by row. Rows the
  // admin hasn't touched yet show their defaults (derived below), so a reload
  // keeps whatever is already typed and only seeds rows not seen before.
  const [draftOverrides, setDraftOverrides] = useState<Record<string, Draft>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  // Receipt scans, keyed by supplier group name.
  const [scans, setScans] = useState<Record<string, ScanResult>>({});
  const [scanningGroup, setScanningGroup] = useState<string | null>(null);
  const galleryAccept = useGalleryImageAccept();

  const drafts = useMemo(
    () =>
      Object.fromEntries(
        rows
          .filter((r) => NEEDS_CHECK.includes(r.kind))
          .map((r) => [
            r.key,
            draftOverrides[r.key] || {
              bought: String(r.received),
              unitCost: r.unitCost ? String(r.unitCost) : "",
              supplierId: r.supplierId || "",
            },
          ])
      ),
    [rows, draftOverrides]
  );

  const fromReceipt = useMemo(() => new Set(Object.values(scans).flatMap((s) => s.filledKeys)), [scans]);

  const counts = useMemo(
    () => ({
      toCheck: rows.filter((r) => NEEDS_CHECK.includes(r.kind)).length,
      mismatched: rows.filter((r) => (r.kind === "checked" || r.kind === "confirmed") && diffOf(r) !== 0).length,
      pending: rows.filter((r) => r.kind === "pending").length,
      ok: rows.filter((r) => (r.kind === "checked" || r.kind === "confirmed") && diffOf(r) === 0).length,
    }),
    [rows]
  );

  const groups = useMemo(() => {
    // Staff don't get the supplier dimension, so everything is one group.
    const nameOf = (r: ReceivedRow) => (isManagement ? r.supplierName || NO_SUPPLIER : "");
    const map = new Map<string, { supplierName: string; items: ReceivedRow[]; total: number; toCheck: number }>();
    rows.forEach((r) => {
      const name = nameOf(r);
      if (!map.has(name)) map.set(name, { supplierName: name, items: [], total: 0, toCheck: 0 });
      const g = map.get(name)!;
      g.items.push(r);
      // Only purchases that exist and have been entered/checked count toward
      // the figure that should match the supplier's receipt.
      if (r.bought !== null) g.total += r.bought * r.unitCost;
      if (NEEDS_CHECK.includes(r.kind)) g.toCheck += 1;
    });
    const list = Array.from(map.values());
    list.forEach((g) => g.items.sort(byRank));
    return list.sort((a, b) => {
      if (a.supplierName === NO_SUPPLIER) return 1;
      if (b.supplierName === NO_SUPPLIER) return -1;
      return a.supplierName.localeCompare(b.supplierName);
    });
  }, [rows, isManagement]);

  const postRow = async (row: ReceivedRow, draft: Draft) => {
    const res =
      row.kind !== "auto"
        ? await fetch("/api/inventory/procurement/day-purchases", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              movementId: row.movementId,
              supplierId: draft.supplierId || null,
              unitCost: draft.unitCost,
              boughtQty: draft.bought,
            }),
          })
        : await fetch("/api/inventory/procurement/day-purchases", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              itemId: row.itemId,
              qty: draft.bought,
              unitCost: draft.unitCost === "" ? 0 : draft.unitCost,
              supplierId: draft.supplierId || null,
              confirmMovementId: row.movementId,
            }),
          });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to save");
  };

  const save = async (row: ReceivedRow) => {
    const draft = drafts[row.key];
    if (!draft) return;
    setSavingKey(row.key);
    try {
      await postRow(row, draft);
      await onSaved();
    } catch (e: unknown) {
      alert("Could not save: " + errMsg(e));
    } finally {
      setSavingKey(null);
    }
  };

  // Read the supplier's receipt photo(s) and fill the unchecked Bought boxes
  // from it. Nothing is saved until the admin confirms.
  const scanReceipt = async (group: { supplierName: string; items: ReceivedRow[] }, files: File[]) => {
    if (files.length === 0) return;
    setScanningGroup(group.supplierName);
    try {
      const supplierId = group.items.find((r) => r.supplierId)?.supplierId || null;
      const tableItems = Array.from(
        new Map(group.items.map((r) => [r.productId, { productId: r.productId, productName: r.productName }])).values()
      );

      const lines: ScannedLine[] = [];
      for (const file of files) {
        const res = await fetch("/api/inventory/scan-receipt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ imageBase64: await receiptFileToDataUri(file), supplierId, tableItems }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Scan failed");
        lines.push(...(data.lines || []));
      }
      if (lines.length === 0) {
        alert("Couldn't read any items on that receipt. Try a clearer, straight-on photo.");
        return;
      }

      // The same product can sit on several lines or photos; add them up.
      const byProduct = new Map<string, { name: string; qty: number; cost: number }>();
      const notes: ReceiptNote[] = [];
      for (const line of lines) {
        const qty = Number(line.qty) || 1;
        const cost = Number(line.unitCost) || 0;
        if (!line.match?.productId) {
          notes.push({ tone: "amber", text: `Couldn't match "${line.rawText}" (${qty} × ${peso(cost)})` });
          continue;
        }
        const agg = byProduct.get(line.match.productId) || { name: line.match.productName, qty: 0, cost: 0 };
        agg.qty += qty;
        if (cost > 0) agg.cost = cost;
        byProduct.set(line.match.productId, agg);
      }

      const patches: Record<string, Draft> = {};
      byProduct.forEach((agg, productId) => {
        const productRows = group.items.filter((r) => r.productId === productId);
        const target = productRows.find((r) => NEEDS_CHECK.includes(r.kind));
        if (target) {
          const current = drafts[target.key];
          patches[target.key] = {
            bought: String(agg.qty),
            unitCost: agg.cost > 0 ? String(agg.cost) : current?.unitCost || "",
            supplierId: current?.supplierId || supplierId || "",
          };
          return;
        }
        if (productRows.length === 0) {
          notes.push({ tone: "red", text: `${agg.name}: on the receipt (${agg.qty}) but not received today` });
          return;
        }
        const recorded = productRows.reduce((acc, r) => acc + (r.bought ?? 0), 0);
        if (recorded !== agg.qty) {
          notes.push({ tone: "red", text: `${agg.name}: receipt says ${agg.qty}, recorded as ${recorded}` });
        }
      });

      // Received here but the receipt never mentions it.
      group.items
        .filter((r) => NEEDS_CHECK.includes(r.kind) && !byProduct.has(r.productId))
        .forEach((r) => notes.push({ tone: "amber", text: `${r.productName}: received (${r.received}) but not found on the receipt` }));

      setDraftOverrides((prev) => ({ ...prev, ...patches }));
      setScans((prev) => ({
        ...prev,
        [group.supplierName]: { lineCount: lines.length, filledKeys: Object.keys(patches), notes },
      }));
    } catch (e: unknown) {
      alert("Could not scan the receipt: " + errMsg(e));
    } finally {
      setScanningGroup(null);
    }
  };

  // Save every row the receipt filled in, then reload once.
  const confirmFromReceipt = async (group: { supplierName: string; items: ReceivedRow[] }) => {
    const ready = group.items.filter((r) => NEEDS_CHECK.includes(r.kind) && fromReceipt.has(r.key) && canSave(r, drafts[r.key]));
    if (ready.length === 0) return;
    setSavingKey(`group:${group.supplierName}`);
    let saved = 0;
    try {
      for (const row of ready) {
        await postRow(row, drafts[row.key]);
        saved += 1;
      }
    } catch (e: unknown) {
      alert(`Saved ${saved} of ${ready.length}. Could not save the rest: ${errMsg(e)}`);
    } finally {
      await onSaved();
      setSavingKey(null);
    }
  };

  if (rows.length === 0) {
    return (
      <div className="text-center py-12 border rounded-lg bg-slate-50 text-slate-500">
        Nothing was received or bought on this day.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        <span className={`font-semibold ${counts.toCheck > 0 ? "text-amber-700" : "text-slate-900"}`}>{counts.toCheck}</span> to check
        {" · "}<span className={`font-semibold ${counts.mismatched > 0 ? "text-red-700" : "text-slate-900"}`}>{counts.mismatched}</span> don&apos;t match
        {" · "}<span className="font-semibold text-slate-900">{counts.pending}</span> not received yet
        {" · "}<span className="font-semibold text-emerald-700">{counts.ok}</span> OK
      </p>

      {counts.toCheck > 0 && (
        <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-md p-3">
          Highlighted items were received without a purchase being entered first, so nothing has been checked against the supplier&apos;s receipt.
          {isManagement
            ? " Tap Scan receipt on a supplier to fill them in from a photo of the receipt, or type the quantity and unit price yourself, then Confirm."
            : " An admin needs to check them."}
        </p>
      )}

      {groups.map((group) => {
        // What the supplier total becomes once the values typed so far are
        // saved - the number to hold against the receipt before confirming.
        const typed = group.items.reduce((acc, r) => {
          const d = drafts[r.key];
          return NEEDS_CHECK.includes(r.kind) && d ? acc + (Number(d.bought) || 0) * (Number(d.unitCost) || 0) : acc;
        }, 0);
        const receivedItems = group.items.filter((r) => r.kind !== "pending");
        const scan = scans[group.supplierName];
        const scanning = scanningGroup === group.supplierName;
        const readyCount = group.items.filter((r) => NEEDS_CHECK.includes(r.kind) && fromReceipt.has(r.key) && canSave(r, drafts[r.key])).length;
        const confirmingAll = savingKey === `group:${group.supplierName}`;
        return (
          <div key={group.supplierName || "all"} className="border rounded-md overflow-hidden">
            {isManagement && (
              <div className="px-4 py-3 bg-slate-50 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-slate-800">{group.supplierName}</p>
                  {group.toCheck > 0 && <span className="text-xs font-medium text-amber-700">{group.toCheck} to check</span>}
                  <label
                    className={`relative ml-auto inline-flex items-center gap-1.5 rounded-md border border-indigo-200 bg-white px-3 py-1.5 text-sm font-medium text-indigo-700 ${
                      scanning || savingKey !== null ? "opacity-60 pointer-events-none" : "cursor-pointer hover:bg-indigo-50"
                    }`}
                    title="Take or pick a photo of this supplier's receipt"
                  >
                    {scanning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
                    {scanning ? "Reading receipt..." : scan ? "Scan again" : "Scan receipt"}
                    <input
                      type="file"
                      accept={galleryAccept}
                      multiple
                      className="sr-only"
                      disabled={scanning || savingKey !== null}
                      onChange={(e) => {
                        const files = Array.from(e.target.files || []);
                        e.target.value = "";
                        const valid = files.filter((f) => isLikelyReceiptImage(f));
                        if (valid.length < files.length) alert("Skipped non-image file(s). Please choose receipt photos only.");
                        if (valid.length > 0) scanReceipt(group, valid);
                      }}
                    />
                  </label>
                </div>
                {scan && (
                  <div className="rounded-md border bg-white p-3 text-xs space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-slate-700">
                        Read {scan.lineCount} {scan.lineCount === 1 ? "line" : "lines"} · filled in{" "}
                        <span className="font-semibold">{scan.filledKeys.length}</span> below
                        {scan.notes.length === 0 && scan.filledKeys.length > 0 && <span className="text-emerald-700"> · everything matched</span>}
                      </p>
                      {readyCount > 0 && (
                        <Button
                          size="sm"
                          className="ml-auto h-7 bg-emerald-600 hover:bg-emerald-700 text-white"
                          onClick={() => confirmFromReceipt(group)}
                          disabled={savingKey !== null}
                        >
                          {confirmingAll ? <Loader2 className="h-4 w-4 animate-spin" /> : `Confirm all ${readyCount}`}
                        </Button>
                      )}
                    </div>
                    {scan.notes.map((n, i) => (
                      <p key={i} className={n.tone === "red" ? "text-red-700" : "text-amber-800"}>• {n.text}</p>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="overflow-x-auto">
              <div className="min-w-[500px]">
                <div className="grid grid-cols-2 divide-x border-t bg-white text-xs font-semibold tracking-wide text-slate-500">
                  <div className="px-3 py-2">BOUGHT</div>
                  <div className="px-3 py-2">RECEIVED</div>
                </div>
                {group.items.map((row) => (
                  <ReceivedComparisonRow
                    key={row.key}
                    row={row}
                    draft={drafts[row.key]}
                    suppliers={suppliers}
                    isManagement={isManagement}
                    savingKey={savingKey}
                    filledFromReceipt={fromReceipt.has(row.key)}
                    onDraftChange={(patch) =>
                      setDraftOverrides((prev) => ({ ...prev, [row.key]: { ...drafts[row.key], ...patch } }))
                    }
                    onSave={() => save(row)}
                  />
                ))}
                <div className="grid grid-cols-2 divide-x border-t bg-slate-50 text-sm">
                  <div className="px-3 py-2 text-slate-600">
                    {isManagement ? (
                      <>
                        Total: <span className="font-semibold text-slate-900">{peso(group.total)}</span>
                        {group.toCheck > 0 && (
                          <span className="block text-xs text-amber-800">
                            With the values typed above: <span className="font-semibold">{peso(group.total + typed)}</span>
                          </span>
                        )}
                      </>
                    ) : (
                      <>{group.items.filter((r) => r.bought !== null).length} items entered</>
                    )}
                  </div>
                  <div className="px-3 py-2 text-slate-600">
                    <span className="font-semibold text-slate-900">{receivedItems.length}</span> {receivedItems.length === 1 ? "item" : "items"}
                    {" · "}<span className="font-semibold text-slate-900">{receivedItems.reduce((acc, r) => acc + r.received, 0).toLocaleString()}</span> pcs
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
