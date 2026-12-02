"use client";

import React from 'react';
import { Button } from "@/components/ui/button";
import { ChevronDown, ChevronRight, Copy, ScanLine } from "lucide-react";
import { ProcurementItemRow } from "@/components/dashboard/procurement/procurement-item-row";
import { ProcurementPriorityCounts } from "./procurement-priority-chips";
import type { SupplierFlag } from "@/types/supplier-stock.types";

export interface ProcurementGroupItem {
  productId: string;
  productName: string;
  needToBuyQty?: number;
  [key: string]: unknown;
}

export interface ProcurementSupplierGroup {
  id: string | null;
  name: string;
  items: ProcurementGroupItem[];
}

export interface SupplierGroupSharedProps {
  selectedItems: Record<string, boolean>;
  toggleItemSelection: (productId: string) => void;
  toggleGroupSelection: (groupItems: ProcurementGroupItem[]) => void;
  handleCopyOrder: (supplierId: string | null, supplierName: string, groupItems: ProcurementGroupItem[]) => void;
  handleScanReceipt: (supplierId: string, supplierName: string, groupItems: ProcurementGroupItem[]) => void;
  openBulkBuyDialog: (groupId: string | null, groupItems: ProcurementGroupItem[], groupName: string) => void;
  handleProductClick: (productId: string) => void;
  isLoadingProduct: boolean;
  handleSyncInventory: (productId: string, totalOpenDemandQty: number) => void;
  suppliers: unknown[];
  pendingSupplier: Record<string, string>;
  setPendingSupplier: (productId: string, val: string) => void;
  handleAssignSupplier: (productId: string, newSupplierId?: string | null, unitCost?: string | number, supplierCode?: string) => void;
  editedCosts: Record<string, string>;
  setEditedCosts: (productId: string, val: string) => void;
  openBuyDialog: (item: ProcurementGroupItem, groupId: string | null) => void;
  setIssueProduct: (item: ProcurementGroupItem) => void;
  setIssueDialogOpen: (open: boolean) => void;
  handleDeleteDraftItem: (draftItemId: string | null) => void;
  setViewingAllocatedItem: (item: { id: string; name: string; context?: 'total' | 'needToBuy' } | null) => void;
  onRefreshData: (isManual?: boolean) => void;
  onOpenTracking: (poIds: string[], title: string) => void;
  supplierFlags?: Record<string, SupplierFlag>;
}

export interface SupplierGroupCardProps extends SupplierGroupSharedProps {
  group: ProcurementSupplierGroup;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
}

export function SupplierGroupCard({
  group,
  isExpanded = false,
  onToggleExpand,
  selectedItems,
  toggleItemSelection,
  toggleGroupSelection,
  handleCopyOrder,
  handleScanReceipt,
  openBulkBuyDialog,
  handleProductClick,
  isLoadingProduct,
  handleSyncInventory,
  suppliers,
  pendingSupplier,
  setPendingSupplier,
  handleAssignSupplier,
  editedCosts,
  setEditedCosts,
  openBuyDialog,
  setIssueProduct,
  setIssueDialogOpen,
  handleDeleteDraftItem,
  setViewingAllocatedItem,
  onRefreshData,
  onOpenTracking,
  supplierFlags
}: SupplierGroupCardProps) {
  const selectedCount = group.items.filter((i) => selectedItems[i.productId]).length;
  const totalNeedToBuy = group.items.reduce((sum, i) => sum + (Number(i.needToBuyQty) || 0), 0);

  return (
    <div className="border rounded-lg overflow-hidden shadow-sm">
      <div
        className={`px-4 py-3 ${isExpanded ? 'border-b' : ''} flex flex-col md:flex-row justify-between md:items-center gap-3 ${group.id === null ? 'bg-orange-100' : 'bg-slate-100'}`}
      >
        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={isExpanded}
          className="flex-1 flex flex-wrap items-center gap-2 text-left min-w-0 cursor-pointer select-none focus:outline-none"
        >
          {isExpanded ? (
            <ChevronDown className="w-5 h-5 shrink-0 text-slate-600" />
          ) : (
            <ChevronRight className="w-5 h-5 shrink-0 text-slate-600" />
          )}
          <h2 className="text-base md:text-xl font-bold text-slate-800">{group.name}</h2>
          <span className="rounded-full bg-white/80 border border-slate-300/70 px-2 py-0.5 text-xs font-semibold text-slate-700 whitespace-nowrap">
            {group.items.length} {group.items.length === 1 ? 'item' : 'items'}
            {totalNeedToBuy > 0 ? ` · ${totalNeedToBuy} pcs` : ''}
          </span>
          <ProcurementPriorityCounts items={group.items} />
          {selectedCount > 0 && (
            <span className="rounded-full bg-indigo-100 text-indigo-700 px-2 py-0.5 text-xs font-semibold whitespace-nowrap">
              {selectedCount} selected
            </span>
          )}
        </button>
        <div className={`${isExpanded ? 'flex' : 'hidden md:flex'} flex-wrap items-center gap-2 shrink-0`}>
          {group.id !== null && (
            <>
              <Button
                variant="outline"
                onClick={() => handleCopyOrder(group.id, group.name, group.items)}
                className="text-slate-600 font-bold px-3 py-1 h-auto flex items-center gap-2 text-xs md:text-sm"
              >
                <Copy className="w-4 h-4" /> Copy Order
              </Button>
              <Button
                variant="outline"
                onClick={() => handleScanReceipt(group.id as string, group.name, group.items)}
                className="text-emerald-700 border-emerald-200 font-bold px-3 py-1 h-auto flex items-center gap-2 text-xs md:text-sm"
              >
                <ScanLine className="w-4 h-4" /> Scan Receipt
              </Button>
            </>
          )}
          <Button
            onClick={() => openBulkBuyDialog(group.id, group.items, group.name)}
            disabled={selectedCount === 0}
            className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-3 py-1 h-auto text-xs md:text-sm disabled:opacity-50"
          >
            {selectedCount > 0 ? `Record Selected (${selectedCount})` : 'Record Selected'}
          </Button>
        </div>
      </div>

      {isExpanded && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm min-w-[600px]">
            <thead>
              <tr className="bg-slate-50 text-slate-500 text-sm border-b">
                <th className="p-3 w-10 text-center">
                  <input
                    type="checkbox"
                    onChange={() => toggleGroupSelection(group.items)}
                    checked={group.items.length > 0 && group.items.every((i) => selectedItems[i.productId])}
                    className="w-5 h-5 cursor-pointer accent-indigo-600"
                  />
                </th>
                <th className="p-3 text-left w-1/3">Product</th>
                <th className="p-3 text-center">Current Stock <span className="font-normal normal-case text-[10px] text-indigo-500">(details)</span></th>
                <th className="p-3 text-center">Unallocated Stock</th>
                <th className="p-3 text-center">Staff Req. <span className="font-normal normal-case text-[10px] text-slate-400">(note)</span></th>
                <th className="p-3 text-center">Need to Buy <span className="font-normal normal-case text-[10px] text-slate-400">(not yet picked)</span></th>
                <th className="p-3 text-center w-32">Unit Cost</th>
                <th className="p-3 text-center w-28">Buy Action</th>
                <th className="p-3 text-center w-12"></th>
              </tr>
            </thead>
            <tbody className="divide-y text-slate-700">
              {group.items.map((item) => (
                <ProcurementItemRow
                  key={item.productId}
                  item={item}
                  groupId={group.id}
                  selected={!!selectedItems[item.productId]}
                  onToggleSelection={() => toggleItemSelection(item.productId)}
                  handleProductClick={handleProductClick}
                  isLoadingProduct={isLoadingProduct}
                  handleSyncInventory={handleSyncInventory}
                  suppliers={suppliers}
                  pendingSupplier={pendingSupplier[item.productId] || ""}
                  setPendingSupplier={(val: string) => setPendingSupplier(item.productId, val)}
                  handleAssignSupplier={handleAssignSupplier}
                  editedCost={editedCosts[item.productId]}
                  setEditedCost={(val: string) => setEditedCosts(item.productId, val)}
                  openBuyDialog={openBuyDialog}
                  onReportIssue={() => {
                    setIssueProduct(item);
                    setIssueDialogOpen(true);
                  }}
                  handleDeleteDraftItem={handleDeleteDraftItem}
                  onViewAllocated={setViewingAllocatedItem}
                  onRefreshData={onRefreshData}
                  onOpenTracking={onOpenTracking}
                  supplierFlag={supplierFlags?.[item.productId] || null}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
