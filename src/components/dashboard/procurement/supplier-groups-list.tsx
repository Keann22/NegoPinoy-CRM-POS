"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import {
  SupplierGroupCard,
  type ProcurementSupplierGroup,
  type SupplierGroupSharedProps,
} from "./supplier-group-card";

interface SupplierGroupsListProps extends SupplierGroupSharedProps {
  groups: ProcurementSupplierGroup[];
}

function groupKey(group: ProcurementSupplierGroup): string {
  return group.id || "unassigned";
}

export function SupplierGroupsList({
  groups,
  ...sharedProps
}: SupplierGroupsListProps) {
  // All supplier tables start collapsed by default; keyed by supplier id so
  // open tables stay open across data refreshes.
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  if (groups.length === 0) {
    return (
      <div className="p-8 text-center bg-slate-50 border rounded-lg text-slate-500">
        No items currently out of stock or requested!
      </div>
    );
  }

  const totalItems = groups.reduce((sum, g) => sum + g.items.length, 0);
  const expandedCount = groups.filter((g) => !!expandedGroups[groupKey(g)]).length;

  const toggleGroup = (key: string) => {
    setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const expandAll = () => {
    const next: Record<string, boolean> = {};
    groups.forEach((g) => {
      next[groupKey(g)] = true;
    });
    setExpandedGroups(next);
  };

  const collapseAll = () => {
    setExpandedGroups({});
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs md:text-sm text-slate-600">
          <span className="font-semibold text-slate-700">
            {groups.length} {groups.length === 1 ? "supplier" : "suppliers"} · {totalItems}{" "}
            {totalItems === 1 ? "item" : "items"}
          </span>
          {expandedCount === 0 && (
            <span className="text-slate-400">Tap a supplier to expand</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={expandAll}
            disabled={expandedCount === groups.length}
            className="h-8 text-xs font-semibold gap-1.5"
          >
            <ChevronsUpDown className="w-3.5 h-3.5" />
            Expand All
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={collapseAll}
            disabled={expandedCount === 0}
            className="h-8 text-xs font-semibold gap-1.5"
          >
            <ChevronsDownUp className="w-3.5 h-3.5" />
            Collapse All
          </Button>
        </div>
      </div>

      <div className="space-y-3">
        {groups.map((group) => {
          const key = groupKey(group);
          return (
            <SupplierGroupCard
              key={key}
              group={group}
              isExpanded={!!expandedGroups[key]}
              onToggleExpand={() => toggleGroup(key)}
              {...sharedProps}
            />
          );
        })}
      </div>
    </div>
  );
}
