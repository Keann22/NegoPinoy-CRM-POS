import { useState, useRef } from 'react';
import { useToast } from '@/hooks/use-toast';
import { useSupabase } from '@/lib/supabase/hooks';
import type { RemittanceCategory, RemittanceResult } from '@/types/accounting.types';
import {
  parseSPXRemittanceWorkbook,
  fetchAllOrdersWithTracking,
  fetchRecordedSPXFeeOrders,
} from '@/lib/services/spx-remittance-service';
import { processSPXRemittanceBatch } from '@/lib/services/spx-remittance-processor';
import { closeRtsCasesForDeliveredOrders, logReturnedParcel, openCasesForCourierReturns } from '@/hooks/useCustomerReturns';

export type { RemittanceCategory, RemittanceResult };

export function useSPXRemittance() {
  const supabase = useSupabase();
  const [loading, setLoading] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [results, setResults] = useState<RemittanceResult[] | null>(null);
  const [openedRtsOrderIds, setOpenedRtsOrderIds] = useState<Set<string>>(new Set());
  const [openingRtsIds, setOpeningRtsIds] = useState<Set<string>>(new Set());
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleRemittanceUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !supabase) return;

    setLoading(true);
    setStatusText('Reading Excel file...');
    setResults(null);
    setOpenedRtsOrderIds(new Set());

    try {
      const fileBuffer = await file.arrayBuffer();
      const trackingData = await parseSPXRemittanceWorkbook(fileBuffer);

      if (trackingData.size === 0) {
        toast({
          variant: 'destructive',
          title: 'Invalid File Format',
          description: 'Could not find the expected columns (Tracking Number, Transaction Type, Transaction Amount) or valid tracking records.',
        });
        return;
      }

      setStatusText('Fetching orders from database...');
      const allOrders = await fetchAllOrdersWithTracking(supabase, (count) => {
        setStatusText(`Fetching orders (${count} loaded)...`);
      });

      setStatusText('Checking recorded courier expenses...');
      const feeAlreadyRecordedFor = await fetchRecordedSPXFeeOrders(supabase);

      setStatusText('Matching tracking numbers and syncing...');
      const syncResults = await processSPXRemittanceBatch({
        supabase,
        trackingData,
        allOrders,
        feeAlreadyRecordedFor,
        onProgress: (completed, total) => {
          setStatusText(`Syncing orders: ${completed} / ${total} (${Math.round((completed / total) * 100)}%)...`);
        },
      });

      setResults(syncResults);

      const successes = syncResults.filter((r) => r.category === 'success').length;
      const rtsCount = syncResults.filter((r) => r.category === 'rts_detected').length;

      const settledOrderIds = syncResults
        .filter((r) => r.category === 'success' && r.fullOrderId && (r.codAmount ?? 0) > 0)
        .map((r) => r.fullOrderId!);
      let casesClosed = 0;
      if (settledOrderIds.length > 0) {
        try {
          casesClosed = await closeRtsCasesForDeliveredOrders(settledOrderIds);
        } catch (e) {
          console.error('Could not close superseded RTS cases after remittance:', e);
        }
      }

      fetch('/api/owner-todo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'spx_remittance', matched: successes, fileName: file.name }),
      }).catch(() => {});

      toast({
        title: 'Remittance Synced',
        description: `Processed ${successes} payments.${rtsCount > 0 ? ` Detected ${rtsCount} RTS refund order(s) for review.` : ''}${casesClosed > 0 ? ` Auto-closed ${casesClosed} old RTS case(s).` : ''}`,
      });
    } catch (err) {
      console.error('Error processing remittance:', err);
      toast({
        variant: 'destructive',
        title: 'Sync Failed',
        description: err instanceof Error ? err.message : 'An error occurred while processing the file.',
      });
    } finally {
      setLoading(false);
      setStatusText(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const openRtsCaseForResult = async (res: RemittanceResult) => {
    if (!res.fullOrderId) return;
    const orderId = res.fullOrderId;
    setOpeningRtsIds((prev) => new Set(prev).add(orderId));
    try {
      if (res.isPartialRts && res.rtsBoxIds && res.rtsBoxIds.length > 0) {
        await logReturnedParcel(
          orderId,
          `Partial SPX RTS (${(res.rtsTrackingNumbers || []).join(', ')})`,
          res.rtsBoxIds,
          'courier',
        );
      } else {
        await openCasesForCourierReturns([orderId]);
      }
      setOpenedRtsOrderIds((prev) => new Set(prev).add(orderId));
      toast({
        title: 'RTS Case Opened',
        description: `Return case opened for Order #${res.orderId}.`,
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Failed to Open Return Case',
        description: err instanceof Error ? err.message : 'Could not open return case.',
      });
    } finally {
      setOpeningRtsIds((prev) => {
        const next = new Set(prev);
        next.delete(orderId);
        return next;
      });
    }
  };

  const openAllFullRtsCases = async () => {
    const fullIds = (results || [])
      .filter((r) => r.category === 'rts_detected' && !r.isPartialRts && r.fullOrderId && !openedRtsOrderIds.has(r.fullOrderId))
      .map((r) => r.fullOrderId!) ;
    if (fullIds.length === 0) return;

    setOpeningRtsIds(new Set(fullIds));
    try {
      const opened = await openCasesForCourierReturns(fullIds);
      setOpenedRtsOrderIds((prev) => new Set([...Array.from(prev), ...fullIds]));
      toast({
        title: 'RTS Cases Opened',
        description: `Opened ${opened} return case(s) for confirmed full-RTS orders.`,
      });
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Failed to Open RTS Cases',
        description: err instanceof Error ? err.message : 'Could not open return cases.',
      });
    } finally {
      setOpeningRtsIds(new Set());
    }
  };

  return {
    loading,
    statusText,
    results,
    fileInputRef,
    handleRemittanceUpload,
    openedRtsOrderIds,
    openingRtsIds,
    openRtsCaseForResult,
    openAllFullRtsCases,
  };
}
