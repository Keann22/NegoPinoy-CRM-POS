import { useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { buildPendingPosReceivesPayload, parseLineReceiveDraft } from '@/lib/delivery-slip-receive-rules';
import type {
  DeliverySlipLine,
  DeliverySlipLineDraft,
  PendingPosReceivePayloadItem,
  ReceiveLinesResult,
} from '@/types';

type ReceiveLinesFn = (
  receives: PendingPosReceivePayloadItem[],
  label?: string,
  key?: string,
) => Promise<ReceiveLinesResult>;

/**
 * Counts typed on a Delivery Slip, and receiving them (one line or all).
 *
 * Counting mistakes are common and staff copy the expected number when they can
 * see it (BUSINESS_WORKFLOW, "Receiving and counting"). So Fill Blanks only fills
 * lines left blank (a number staff typed is their count, e.g. 4 of 5), and a qty
 * that came from it untouched needs a "Did you count?" yes before it goes into stock.
 */
export function useSlipReceiveDrafts(receivableLines: DeliverySlipLine[], onReceiveLines?: ReceiveLinesFn) {
  const { toast } = useToast();
  const [drafts, setDrafts] = useState<Record<string, DeliverySlipLineDraft>>({});
  // Lines whose qty was filled with the expected number and not changed since.
  const [autoFilled, setAutoFilled] = useState<Record<string, string>>({});

  const dropIds = <T,>(prev: Record<string, T>, ids: string[]) => {
    const next = { ...prev };
    for (const id of ids) delete next[id];
    return next;
  };

  const clearDrafts = (lineIds: string[]) => {
    setDrafts((prev) => dropIds(prev, lineIds));
    setAutoFilled((prev) => dropIds(prev, lineIds));
  };

  const changeDraft = (lineId: string, next: DeliverySlipLineDraft) => {
    setDrafts((prev) => ({ ...prev, [lineId]: next }));
    if (autoFilled[lineId] !== undefined && next.qty !== autoFilled[lineId]) {
      setAutoFilled((prev) => dropIds(prev, [lineId]));
    }
  };

  const confirmCounted = (lineIds: string[]) => {
    const unchecked = lineIds.filter((id) => autoFilled[id] !== undefined && drafts[id]?.qty === autoFilled[id]);
    if (unchecked.length === 0) return true;
    return confirm(
      `${unchecked.length} ${unchecked.length === 1 ? 'item has' : 'items have'} the expected number filled in for you. ` +
        'Did you count every piece? Press Cancel to count again.',
    );
  };

  // More than expected is allowed (supplier sent extra) but is usually a miscount.
  const confirmOver = (lines: DeliverySlipLine[]) => {
    const over = lines.filter((l) => {
      const parsed = parseLineReceiveDraft(l, drafts[l.id]);
      return parsed.kind === 'valid' && !!l.receive && parsed.receivedQty > l.receive.remainingQty;
    });
    if (over.length === 0) return true;
    return confirm(
      `More than expected on: ${over.map((l) => l.matchedProductName || l.description).join(', ')}. ` +
        'Did the supplier really send extra? Press Cancel to count again.',
    );
  };

  const receive = async (lines: DeliverySlipLine[], label: string | undefined, key: string) => {
    if (!onReceiveLines) return;
    const res = buildPendingPosReceivesPayload(lines, drafts);
    if (!res.ok) {
      toast({ variant: 'destructive', title: lines.length === 1 ? 'Check quantity' : 'Check quantities', description: res.error });
      return;
    }
    if (!confirmCounted(res.lineIds)) return;
    if (!confirmOver(lines)) return;
    const result = await onReceiveLines(res.receives, label, key);
    if (result.ok) {
      clearDrafts(res.lineIds);
    } else if (result.receivedItemIds.length > 0) {
      const savedSet = new Set(result.receivedItemIds);
      const savedLineIds = lines
        .filter((l) => l.receive && savedSet.has(l.receive.poItemId))
        .map((l) => l.id);
      if (savedLineIds.length > 0) clearDrafts(savedLineIds);
    }
  };

  const receiveSingle = (line: DeliverySlipLine) =>
    receive([line], line.matchedProductName || line.description, line.id);

  const receiveAll = () => receive(receivableLines, undefined, 'all');

  const fillBlanks = () => {
    let skippedVariants = 0;
    const next = { ...drafts };
    const filled: Record<string, string> = {};
    for (const line of receivableLines) {
      const rec = line.receive;
      if (!rec) continue;
      if (rec.variants && rec.variants.length > 0) {
        skippedVariants += 1;
        continue;
      }
      if ((next[line.id]?.qty || '').trim() !== '') continue;
      const qty = String(rec.remainingQty);
      next[line.id] = {
        qty,
        variantCounts: next[line.id]?.variantCounts || {},
        discrepancyReason: next[line.id]?.discrepancyReason || '',
      };
      filled[line.id] = qty;
    }
    setDrafts(next);
    setAutoFilled((prev) => ({ ...prev, ...filled }));
    if (skippedVariants > 0) {
      toast({
        title: 'Blank lines filled',
        description: `${skippedVariants} variant ${skippedVariants === 1 ? 'item still needs' : 'items still need'} per-variant counts.`,
      });
    }
  };

  return { drafts, changeDraft, clearDrafts, receiveSingle, receiveAll, fillBlanks };
}
