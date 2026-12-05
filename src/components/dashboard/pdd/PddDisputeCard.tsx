'use client';

import { useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Check, Copy, Loader2, Package } from 'lucide-react';
import { PlatformBadge } from './PlatformFilterPills';
import type { PddClaimStatus, PddDisputeClaim, PddFaultParty } from '@/types';
import { buildBilingualDisputePacket, disputeUrgencyOf } from '@/lib/pdd-tracking-classifier';

interface PddDisputeCardProps {
  claim: PddDisputeClaim;
  saving: boolean;
  onUpdate: (
    id: string,
    patch: {
      status?: PddClaimStatus;
      faultParty?: PddFaultParty;
      refundedAmountPhp?: number;
      disputeNotes?: string;
    }
  ) => Promise<void>;
}

const URGENCY_CLS = {
  red: 'bg-red-100 text-red-800 border-red-300',
  amber: 'bg-amber-100 text-amber-800 border-amber-300',
  green: 'bg-emerald-100 text-emerald-800 border-emerald-300',
};

const CLAIM_LABEL: Record<PddDisputeClaim['claimType'], string> = {
  shortage: 'Shortage',
  wrong_item: 'Wrong Item',
  damaged: 'Damaged',
  missing_from_bag: 'Missing from PH Bag',
  never_arrived: 'Never Arrived',
};

export function PddDisputeCard({ claim, saving, onUpdate }: PddDisputeCardProps) {
  const [refundInput, setRefundInput] = useState<string>(
    claim.refundedAmountPhp > 0 ? String(claim.refundedAmountPhp) : String(claim.estimatedLossPhp || 0)
  );
  const [notes, setNotes] = useState(claim.disputeNotes || '');
  const [copied, setCopied] = useState(false);

  const urgency = disputeUrgencyOf(claim.disputeDeadlineAt);
  const isClosed = ['refunded', 'rejected', 'closed'].includes(claim.status);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(buildBilingualDisputePacket(claim));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Card className="border-slate-200 shadow-sm">
      <CardContent className="p-3 sm:p-4 space-y-3">
        <div className="flex gap-3 items-start">
          <div className="w-14 h-14 rounded-lg border bg-slate-50 shrink-0 overflow-hidden flex items-center justify-center">
            {claim.productImageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={claim.productImageUrl} alt={claim.productName} className="w-full h-full object-cover" />
            ) : (
              <Package className="w-5 h-5 text-slate-400" />
            )}
          </div>

          <div className="flex-1 min-w-0 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <PlatformBadge platform={claim.platform} />
                <p className="font-semibold text-sm leading-tight">
                  {claim.productName}
                  {claim.variantName ? ` [${claim.variantName}]` : ''}
                </p>
              </div>
              {!isClosed ? (
                <Badge className={`${URGENCY_CLS[urgency.level]} border text-xs font-bold`}>
                  {urgency.label}
                </Badge>
              ) : (
                <Badge variant="secondary" className="capitalize">
                  {claim.status}
                </Badge>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
              <Badge variant="outline">{CLAIM_LABEL[claim.claimType]}</Badge>
              <span className="font-semibold text-red-700">
                Loss: ₱{Math.round(claim.estimatedLossPhp).toLocaleString('en-PH')}
              </span>
              <span>
                ({claim.affectedQty} pcs · exp {claim.expectedQty}, rec {claim.receivedQty})
              </span>
            </div>

            <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
              {claim.platformOrderNo && (
                <span>{claim.platform === 'Shopee' ? 'Shopee Order:' : 'PDD Order:'} {claim.platformOrderNo}</span>
              )}
              {claim.chinaTrackingNo && <span>CN: {claim.chinaTrackingNo}</span>}
              {claim.phTrackingNo && (
                <span>{claim.platform === 'Shopee' ? 'Waybill:' : 'PH Bag:'} {claim.phTrackingNo}</span>
              )}
              {claim.supplierName && <span>Supplier: {claim.supplierName}</span>}
            </div>
          </div>
        </div>

        {claim.proofPhotoUrls.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {claim.proofPhotoUrls.map((url, idx) => (
              <a
                key={idx}
                href={url}
                target="_blank"
                rel="noreferrer"
                className="w-16 h-16 rounded-lg overflow-hidden border block bg-slate-100"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={url} alt={`Proof ${idx + 1}`} className="w-full h-full object-cover" />
              </a>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <Select
            value={claim.faultParty}
            disabled={saving}
            onValueChange={(v) => onUpdate(claim.id, { faultParty: v as PddFaultParty })}
          >
            <SelectTrigger className="h-10 text-xs">
              <SelectValue placeholder="Fault party" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="merchant">
                {claim.platform === 'Shopee' ? 'Fault: Shopee Seller' : 'Fault: PDD Merchant'}
              </SelectItem>
              <SelectItem value="consolidator_ph">
                {claim.platform === 'Shopee' ? 'Fault: PH Courier' : 'Fault: PH Consolidator / Bag'}
              </SelectItem>
              <SelectItem value="unknown">Fault: Unknown</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={claim.status}
            disabled={saving}
            onValueChange={(v) =>
              onUpdate(claim.id, {
                status: v as PddClaimStatus,
                refundedAmountPhp: v === 'refunded' ? Number(refundInput) || 0 : undefined,
              })
            }
          >
            <SelectTrigger className="h-10 text-xs font-semibold">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="open">Open</SelectItem>
              <SelectItem value="submitted_pdd">
                {claim.platform === 'Shopee' ? 'Submitted in Shopee' : 'Submitted in PDD'}
              </SelectItem>
              <SelectItem value="escalated">Escalated</SelectItem>
              <SelectItem value="refunded">Refunded</SelectItem>
              <SelectItem value="rejected">Rejected</SelectItem>
              <SelectItem value="closed">Closed</SelectItem>
            </SelectContent>
          </Select>

          <div className="flex gap-1.5">
            <Input
              type="number"
              min={0}
              value={refundInput}
              onChange={(e) => setRefundInput(e.target.value)}
              placeholder="₱ Refunded"
              className="h-10 text-xs"
            />
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={() =>
                onUpdate(claim.id, {
                  status: 'refunded',
                  refundedAmountPhp: Number(refundInput) || 0,
                  disputeNotes: notes,
                })
              }
              className="h-10 bg-emerald-600 hover:bg-emerald-700 shrink-0"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Mark Refunded'}
            </Button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <Input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() => {
              if (notes !== (claim.disputeNotes || '')) {
                onUpdate(claim.id, { disputeNotes: notes });
              }
            }}
            placeholder="Dispute notes / PDD chat reference..."
            className="h-10 text-xs flex-1"
          />
          <Button
            type="button"
            variant="outline"
            onClick={handleCopy}
            className="h-10 font-semibold shrink-0 border-indigo-200 text-indigo-700 hover:bg-indigo-50"
          >
            {copied ? <Check className="w-4 h-4 mr-1.5 text-emerald-600" /> : <Copy className="w-4 h-4 mr-1.5" />}
            {copied
              ? claim.platform === 'Shopee'
                ? 'Copied Shopee Packet'
                : 'Copied EN/ZH Packet'
              : claim.platform === 'Shopee'
                ? 'Copy Shopee Dispute Packet'
                : 'Copy Dispute Packet (EN/ZH)'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
