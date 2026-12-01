'use client';

import { useState, useEffect } from 'react';
import { UserCheck, ArrowRightLeft } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useRoleCheck } from '@/hooks/useRoleCheck';
import { useToast } from '@/hooks/use-toast';
import type { AssignableSalesAgent } from '@/types';

const SOURCE_LABELS: Record<string, string> = {
  meta_auto: 'Meta auto',
  meta_manual: 'Meta',
  order_history: 'Orders',
  manual_admin: 'Admin',
  first_order: 'First order',
};

interface CustomerOwnerBadgeProps {
  customerId?: string | null;
  customerName?: string | null;
  assignedAgentId?: string | null;
  assignedAgentName?: string | null;
  assignedSource?: string | null;
  compact?: boolean;
  onReassigned?: () => void;
}

export function CustomerOwnerBadge({
  customerId,
  customerName,
  assignedAgentId,
  assignedAgentName,
  assignedSource,
  compact = false,
  onReassigned,
}: CustomerOwnerBadgeProps) {
  const { isManagement } = useRoleCheck();
  const [open, setOpen] = useState(false);

  const sourceLabel = assignedSource ? SOURCE_LABELS[assignedSource] || assignedSource : null;

  return (
    <>
      <div className={`inline-flex items-center gap-1.5 flex-wrap ${compact ? 'justify-center' : ''}`}>
        {assignedAgentName ? (
          <Badge variant="secondary" className="gap-1 font-medium text-xs">
            <UserCheck className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
            <span>{assignedAgentName}</span>
            {!compact && sourceLabel && (
              <span className="text-[10px] text-muted-foreground font-normal">· {sourceLabel}</span>
            )}
          </Badge>
        ) : (
          <Badge variant="outline" className="text-xs text-muted-foreground font-normal">
            Unassigned
          </Badge>
        )}
        {isManagement && customerId && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={() => setOpen(true)}
          >
            <ArrowRightLeft className="h-3 w-3 mr-1" />
            {assignedAgentName ? 'Reassign' : 'Assign'}
          </Button>
        )}
      </div>
      {open && customerId && (
        <ReassignCustomerDialog
          open={open}
          onOpenChange={setOpen}
          customerId={customerId}
          customerName={customerName || 'Customer'}
          currentAgentId={assignedAgentId || null}
          currentAgentName={assignedAgentName || null}
          onReassigned={() => onReassigned?.()}
        />
      )}
    </>
  );
}

interface ReassignCustomerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customerId: string;
  customerName: string;
  currentAgentId: string | null;
  currentAgentName: string | null;
  onReassigned: () => void;
}

export function ReassignCustomerDialog({
  open,
  onOpenChange,
  customerId,
  customerName,
  currentAgentId,
  currentAgentName,
  onReassigned,
}: ReassignCustomerDialogProps) {
  const { toast } = useToast();
  const [agents, setAgents] = useState<AssignableSalesAgent[]>([]);
  const [selectedAgent, setSelectedAgent] = useState<string>(currentAgentId || '__unassigned__');
  const [transferOpenOrders, setTransferOpenOrders] = useState(true);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelectedAgent(currentAgentId || '__unassigned__');
    setReason('');
    fetch('/api/customers/assignment')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Failed to load agents'))))
      .then((d) => setAgents(d.agents || []))
      .catch(() => {});
  }, [open, currentAgentId]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const toAgentId = selectedAgent === '__unassigned__' ? null : selectedAgent;
      const res = await fetch('/api/customers/assignment', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId,
          toAgentId,
          transferOpenOrders,
          reason: reason.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to reassign customer');

      toast({
        title: toAgentId ? `Assigned to ${data.toAgentName}` : 'Customer unassigned',
        description:
          data.transferredOpenOrders > 0
            ? `Moved ${data.transferredOpenOrders} open order(s) and pending pop-ups. Shipped/completed history stays unchanged.`
            : 'Customer account ownership updated.',
      });
      onOpenChange(false);
      onReassigned();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Reassign failed',
        description: err instanceof Error ? err.message : 'Could not update customer owner.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Assign Customer Owner</DialogTitle>
          <DialogDescription>
            <strong>{customerName}</strong>
            {currentAgentName ? ` (currently ${currentAgentName})` : ' (currently unassigned)'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label>Sales Agent</Label>
            <Select value={selectedAgent} onValueChange={setSelectedAgent}>
              <SelectTrigger>
                <SelectValue placeholder="Select sales agent" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__unassigned__">Unassigned</SelectItem>
                {agents.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-start gap-2">
            <Checkbox
              id="transfer-open-orders"
              checked={transferOpenOrders}
              onCheckedChange={(v) => setTransferOpenOrders(Boolean(v))}
              className="mt-0.5"
            />
            <Label htmlFor="transfer-open-orders" className="text-xs leading-snug font-normal cursor-pointer">
              Also transfer open/unshipped orders &amp; pending pop-ups to the new owner (shipped and completed history stays unchanged).
            </Label>
          </div>
          <div className="space-y-1.5">
            <Label>Reason (optional)</Label>
            <Input
              placeholder="e.g. Agent on leave, workload balance"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={saving}>
            {saving ? 'Saving...' : 'Save Assignment'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface CustomerAgentFilterBarProps {
  agents: AssignableSalesAgent[];
  selectedAgent: string;
  onChange: (agentId: string) => void;
}

export function CustomerAgentFilterBar({
  agents,
  selectedAgent,
  onChange,
}: CustomerAgentFilterBarProps) {
  if (agents.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 mb-3">
      <span className="text-xs text-muted-foreground mr-1">Owner:</span>
      <Button
        type="button"
        size="sm"
        variant={selectedAgent === 'all' ? 'default' : 'outline'}
        className="h-7 px-2.5 text-xs"
        onClick={() => onChange('all')}
      >
        All
      </Button>
      {agents.map((a) => (
        <Button
          key={a.id}
          type="button"
          size="sm"
          variant={selectedAgent === a.id ? 'default' : 'outline'}
          className="h-7 px-2.5 text-xs"
          onClick={() => onChange(a.id)}
        >
          {a.name}
          {typeof a.customerCount === 'number' && (
            <span className="ml-1 opacity-70">({a.customerCount.toLocaleString()})</span>
          )}
        </Button>
      ))}
      <Button
        type="button"
        size="sm"
        variant={selectedAgent === 'unassigned' ? 'default' : 'outline'}
        className="h-7 px-2.5 text-xs"
        onClick={() => onChange('unassigned')}
      >
        Unassigned
      </Button>
    </div>
  );
}
