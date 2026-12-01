'use client';

import { useState } from 'react';
import { ClipboardCheck, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { AssignTaskDialog, type TaskOrderRef } from '@/components/dashboard/tasks/assign-task-dialog';

interface ThreadActionBarProps {
  isManagement: boolean;
  productId?: string | null;
  productName?: string | null;
  order?: TaskOrderRef | null;
  defaultAssigneeName?: string | null;
  defaultContextNote?: string;
  onActionLogged?: (auditMessage: string) => Promise<void> | void;
}

/**
 * Owner/Admin follow-up actions on a notification or escalation card:
 * - Request Recount: creates a sticky recount pop-up for Jas & Al (+ Telegram result)
 * - Assign Task: opens AssignTaskDialog pre-filled with the product/order/sender
 */
export function ThreadActionBar({
  isManagement,
  productId,
  productName,
  order,
  defaultAssigneeName,
  defaultContextNote,
  onActionLogged,
}: ThreadActionBarProps) {
  const { toast } = useToast();
  const [recountOpen, setRecountOpen] = useState(false);
  const [recountNote, setRecountNote] = useState('');
  const [sendingRecount, setSendingRecount] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);

  if (!isManagement) return null;

  const openRecount = () => {
    setRecountNote(`Please recount ${productName || 'this product'} on 3C.`);
    setRecountOpen(true);
  };

  const submitRecount = async () => {
    if (!productId || !recountNote.trim() || sendingRecount) return;
    setSendingRecount(true);
    try {
      const res = await fetch('/api/inventory/recount-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          productId,
          message: recountNote.trim(),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Failed to create recount request');

      const what = body.expandedToVariants ? 'each variant of this product' : 'this product';
      if (body.alreadyOpen) {
        toast({
          title: 'Recount already open',
          description: `Jas & Al already have an open recount for ${what}.`,
        });
      } else {
        toast({
          title: 'Recount requested',
          description: body.expandedToVariants
            ? `Jas & Al will count each variant (${body.created} to count), and you will get the result on Telegram.`
            : 'Jas & Al will see a sticky recount pop-up until counted, and you will get the result on Telegram.',
        });
      }

      const note = recountNote.trim();
      setRecountOpen(false);
      setRecountNote('');
      await onActionLogged?.(`Requested recount for ${productName || 'product'}: ${note}`);
    } catch (e: any) {
      toast({
        variant: 'destructive',
        title: 'Recount not requested',
        description: e?.message || 'Could not create recount request.',
      });
    } finally {
      setSendingRecount(false);
    }
  };

  const defaultTaskMessage = productName
    ? `${productName}: ${(defaultContextNote || '').slice(0, 140)}`.trim()
    : (defaultContextNote || '').slice(0, 140).trim();

  return (
    <div className="space-y-2 rounded-md border bg-muted/30 p-2.5">
      <div className="text-xs font-medium text-muted-foreground">Follow-up actions (pop-up for staff)</div>
      <div className="flex flex-wrap gap-2">
        {productId && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={openRecount}
            disabled={sendingRecount}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Request Recount
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-1.5"
          onClick={() => setTaskOpen(true)}
        >
          <ClipboardCheck className="h-3.5 w-3.5" />
          Assign Task
        </Button>
      </div>

      {recountOpen && (
        <div className="space-y-2 pt-1 border-t">
          <Textarea
            rows={2}
            value={recountNote}
            onChange={(e) => setRecountNote(e.target.value)}
            placeholder="Message shown on Jas & Al's recount pop-up..."
          />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setRecountOpen(false)}
              disabled={sendingRecount}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={submitRecount}
              disabled={!recountNote.trim() || sendingRecount}
            >
              {sendingRecount ? 'Sending…' : 'Send recount'}
            </Button>
          </div>
        </div>
      )}

      <AssignTaskDialog
        open={taskOpen}
        onOpenChange={setTaskOpen}
        order={order || null}
        defaultAssigneeName={defaultAssigneeName || null}
        defaultMessage={defaultTaskMessage}
        onCreated={async (info) => {
          window.dispatchEvent(new Event('staff-tasks-changed'));
          await onActionLogged?.(
            `Assigned task to ${info?.who || 'staff'}: ${info?.message || ''}`
          );
        }}
      />
    </div>
  );
}
