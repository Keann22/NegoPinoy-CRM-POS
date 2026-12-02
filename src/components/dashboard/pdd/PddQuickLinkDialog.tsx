'use client';

import { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Link2, Loader2, Sparkles } from 'lucide-react';
import { parseTrackingBulkText } from '@/lib/pdd-tracking-classifier';

interface PddQuickLinkDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedPoIds: string[];
  saving: boolean;
  onSave: (input: {
    poIds: string[];
    phTrackingNo?: string | null;
    chinaTrackingNo?: string | null;
    platformOrderNo?: string | null;
  }) => Promise<unknown>;
}

export function PddQuickLinkDialog({
  open,
  onOpenChange,
  selectedPoIds,
  saving,
  onSave,
}: PddQuickLinkDialogProps) {
  const [pasteText, setPasteText] = useState('');
  const [phWaybill, setPhWaybill] = useState('');
  const [chinaTrack, setChinaTrack] = useState('');
  const [pddOrder, setPddOrder] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleAutoParse = (text: string) => {
    setPasteText(text);
    const parsed = parseTrackingBulkText(text);
    if (parsed.phWaybills[0]) setPhWaybill(parsed.phWaybills[0]);
    if (parsed.chinaTrackings[0]) setChinaTrack(parsed.chinaTrackings[0]);
    if (parsed.pddOrders[0]) setPddOrder(parsed.pddOrders[0]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await onSave({
        poIds: selectedPoIds,
        phTrackingNo: phWaybill.trim() || null,
        chinaTrackingNo: chinaTrack.trim() || null,
        platformOrderNo: pddOrder.trim() || null,
      });
      setPasteText('');
      setPhWaybill('');
      setChinaTrack('');
      setPddOrder('');
      onOpenChange(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to link tracking numbers');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md w-[95vw] p-4 rounded-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Link2 className="w-5 h-5 text-indigo-600" />
            Quick-Link Tracking ({selectedPoIds.length} PO{selectedPoIds.length === 1 ? '' : 's'})
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Paste PDD / J&amp;T message or tracking text</span>
              <Badge variant="outline" className="text-[10px] gap-1">
                <Sparkles className="w-3 h-3" /> Auto-classify
              </Badge>
            </div>
            <Textarea
              value={pasteText}
              onChange={(e) => handleAutoParse(e.target.value)}
              placeholder="Paste e.g. 910661361587 JT5537978938133 261031-449891550860138"
              rows={2}
              className="text-sm"
            />
          </div>

          <div className="space-y-2">
            <div>
              <label className="text-xs font-medium text-slate-700">PH Consolidated Waybill (J&amp;T / SPX)</label>
              <Input
                value={phWaybill}
                onChange={(e) => setPhWaybill(e.target.value)}
                placeholder="e.g. 910661361587"
                className="h-10 mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-700">China Domestic Express #</label>
              <Input
                value={chinaTrack}
                onChange={(e) => setChinaTrack(e.target.value)}
                placeholder="e.g. JT5537978938133 or YT..."
                className="h-10 mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-slate-700">PDD Order #</label>
              <Input
                value={pddOrder}
                onChange={(e) => setPddOrder(e.target.value)}
                placeholder="e.g. 261031-449891550860138"
                className="h-10 mt-1"
              />
            </div>
          </div>

          {error && <p className="text-xs font-medium text-red-600">{error}</p>}

          <Button
            type="submit"
            disabled={saving || selectedPoIds.length === 0}
            className="w-full h-11 font-bold bg-indigo-600 hover:bg-indigo-700"
          >
            {saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
            Link to {selectedPoIds.length} Selected PO{selectedPoIds.length === 1 ? '' : 's'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
