import type { InnerBoxScanResult } from '@/types';
import type { OuterStickerScanResult } from './pddUnboxApi';

export interface InnerScanBanner {
  tone: 'green' | 'blue' | 'amber' | 'violet';
  message: string;
  checking?: boolean;
  unlinkedCodes?: string[];
}

const readAs = (r: InnerBoxScanResult) =>
  r.matchedFrom ? `Read as ${r.matchedFrom} → matched box ${r.chinaTrackingNo}. ` : '';

export function buildInnerScanBanner(result: InnerBoxScanResult): InnerScanBanner {
  if (result.outcome === 'in_bag' || result.outcome === 'auto_bound') {
    if (result.isSample) {
      return {
        tone: 'violet',
        message: `${readAs(result)}Live Test Sample matched: ${result.sampleTitle || 'Test Sample'} (${result.chinaTrackingNo}) — no PO, no stock added.`,
      };
    }
    return result.outcome === 'in_bag'
      ? { tone: 'green', message: `${readAs(result)}Matched in this bag (${result.chinaTrackingNo}) — ready to count below.` }
      : { tone: 'blue', message: `${readAs(result)}Auto-linked open PO (${result.chinaTrackingNo}) into this bag — ready to count below.` };
  }
  if (result.unencodedMatch) {
    return {
      tone: 'violet',
      message: `Found "${result.unencodedMatch.title}" in PDD Sync (${result.unencodedMatch.chinaTrackingNo}, no PO yet). Add as Live Test Sample or encode in the popup.`,
    };
  }
  return {
    tone: 'amber',
    message: `Camera read "${result.chinaTrackingNo}": no open PO has this box #. Check the number matches the label, then pick the order below or log it as an Extra / Unexpected Box.`,
  };
}

export function buildStickerScanBanner(res: OuterStickerScanResult): InnerScanBanner {
  const totalInBag = res.linkedCount + res.alreadyInBagCount;
  const unknown = res.unknownCodes || [];
  const unknownNote = unknown.length ? ` ${unknown.length} box number(s) on the sticker aren't linked to an order yet:` : '';
  return {
    tone: res.linkedCount > 0 ? 'green' : totalInBag > 0 ? 'blue' : 'amber',
    message:
      (res.linkedCount > 0
        ? `Sticker loaded ${res.linkedCount} China box(es) into this bag. Scan each box to confirm it.`
        : totalInBag > 0
          ? `Sticker matched ${totalInBag} box(es) already in this bag.`
          : 'Sticker saved, but none of its box numbers match an open order.') + unknownNote,
    unlinkedCodes: unknown,
  };
}
