import type { AnalyzedBurstAction } from '../src/lib/services/messenger-ai/messenger-ai-analyzer';
import type { ReadyMessageBurst } from '../src/lib/services/messenger-ai/messenger-context-builder';
import type { CopilotActionPayload, MessengerAiErrorCategory } from '../src/types';

export type ReplayBucket =
  | 'payment_proof'
  | 'new_order'
  | 'order_edit_items'
  | 'order_cancel'
  | 'order_hold_or_reschedule'
  | 'bus_shipping_request'
  | 'no_action';

export type ReplayGrade = 'exact' | 'partial' | 'missed' | 'false_positive' | 'true_negative';

export interface ReplayGroundTruthItem {
  productId: string;
  productName: string;
  quantity: number;
}

export interface ReplayCase {
  id: string;
  bucket: ReplayBucket;
  psid: string;
  customerId: string | null;
  customerName: string | null;
  burst: ReadyMessageBurst;
  asOfIso: string;
  groundTruth: {
    eventAt: string;
    orderId?: string;
    amount?: number;
    referenceNumber?: string | null;
    paymentMethod?: string | null;
    items?: ReplayGroundTruthItem[];
    holdCheckOn?: string | null;
    summary: string;
  };
}

export interface CandidateAlias {
  phrase: string;
  productId: string;
  productName: string;
}

export interface ReplayOutcome {
  caseId: string;
  bucket: ReplayBucket;
  customerName: string | null;
  chatExcerpt: string;
  hasImage: boolean;
  grade: ReplayGrade;
  errorCategory: MessengerAiErrorCategory | 'wrong_action_type' | 'missed' | 'false_positive' | null;
  aiActionType: string;
  aiConfidence: number;
  aiSummary: string;
  aiPayload: CopilotActionPayload | null;
  expectedSummary: string;
  detail: string;
  amountOk?: boolean;
  refOk?: boolean;
  candidateAlias?: CandidateAlias;
  candidateLesson?: string;
}

function refMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const da = String(a || '').replace(/\D/g, '');
  const db = String(b || '').replace(/\D/g, '');
  if (da.length < 8 || db.length < 8) return false;
  if (da.endsWith(db.slice(-9)) || db.endsWith(da.slice(-9))) return true;
  return da.length >= 13 && db.length >= 13 && da.slice(0, 11) === db.slice(0, 11);
}

export function gradeReplayCase(c: ReplayCase, res: AnalyzedBurstAction): ReplayOutcome {
  const base = {
    caseId: c.id,
    bucket: c.bucket,
    customerName: c.customerName,
    chatExcerpt: c.burst.chatExcerpt,
    hasImage: Boolean(c.burst.attachmentUrl),
    aiActionType: res.actionType,
    aiConfidence: res.confidence,
    aiSummary: res.summaryTaglish,
    aiPayload: res.proposedPayload,
    expectedSummary: c.groundTruth.summary,
  };

  if (c.bucket === 'no_action') {
    if (res.actionType === 'none') {
      return { ...base, grade: 'true_negative', errorCategory: null, detail: 'Correctly ignored inquiry/chat.' };
    }
    return {
      ...base,
      grade: 'false_positive',
      errorCategory: 'false_positive',
      detail: `Triggered ${res.actionType} on inquiry-only chat.`,
      candidateLesson: `Chat "${c.burst.chatExcerpt.slice(0, 100)}" — Do NOT trigger ${res.actionType} here (inquiry_only).`,
    };
  }

  if (res.actionType === 'none' || !res.proposedPayload) {
    return { ...base, grade: 'missed', errorCategory: 'missed', detail: `AI returned none (expected ${c.bucket}).` };
  }

  const p = res.proposedPayload;

  if (c.bucket === 'payment_proof') {
    if (p.kind !== 'payment_proof') {
      return { ...base, grade: 'missed', errorCategory: 'wrong_action_type', amountOk: false, refOk: false, detail: `Proposed ${p.kind} instead of payment_proof.` };
    }
    const expOrd = c.groundTruth.orderId || '';
    const ordOk = Boolean(expOrd && (p.orderId === expOrd || p.shares.some((s) => s.orderId === expOrd)));
    const expAmt = Number(c.groundTruth.amount || 0);
    const amountOk = Math.abs(Number(p.totalAmount || 0) - expAmt) <= 1;
    const hasGtRef = Boolean(c.groundTruth.referenceNumber && String(c.groundTruth.referenceNumber).replace(/\D/g, '').length >= 8);
    const refOk = hasGtRef ? refMatch(p.referenceNumber, c.groundTruth.referenceNumber) : undefined;
    if (ordOk && amountOk) {
      return { ...base, grade: 'exact', errorCategory: null, amountOk, refOk, detail: `Matched order & ₱${expAmt}.` };
    }
    const errCat: MessengerAiErrorCategory = !ordOk ? 'wrong_order' : 'wrong_amount';
    const refNote = refOk ? ' (ref matched)' : '';
    return {
      ...base,
      grade: 'partial',
      errorCategory: errCat,
      amountOk,
      refOk,
      detail: `AI: ₱${p.totalAmount} on ${p.orderId?.slice(0, 7) || 'null'}${refNote}; Expected: ₱${expAmt} on ${expOrd.slice(0, 7)}.`,
      candidateLesson: `Chat "${c.burst.chatExcerpt.slice(0, 100)}" — payment_proof ${errCat}: expected ₱${expAmt} on #${expOrd.slice(0, 7).toUpperCase()}.`,
    };
  }

  if (c.bucket === 'new_order' || c.bucket === 'order_edit_items') {
    if (p.kind !== 'order_edit_items') {
      return { ...base, grade: 'missed', errorCategory: 'wrong_action_type', detail: `Proposed ${p.kind} instead of order_edit_items.` };
    }
    const gtItems = c.groundTruth.items || [];
    if (c.bucket === 'new_order' && !p.createNewOrder) {
      return { ...base, grade: 'partial', errorCategory: 'wrong_action_type', detail: `AI targeted existing order instead of createNewOrder=true.` };
    }
    if (c.bucket === 'order_edit_items' && p.orderId !== c.groundTruth.orderId) {
      return { ...base, grade: 'partial', errorCategory: 'wrong_order', detail: `AI order ${p.orderId?.slice(0, 7) || 'null'} vs expected ${c.groundTruth.orderId?.slice(0, 7)}.` };
    }
    const gtById = new Map(gtItems.map((i) => [i.productId, i.quantity]));
    const wanted = p.items.filter((i) => i.op !== 'remove' && i.productId);
    const allMatch = wanted.length > 0 && wanted.every((i) => {
      const q = gtById.get(String(i.productId));
      return q !== undefined && (c.bucket === 'order_edit_items' ? q >= i.quantity : q === i.quantity);
    });
    if (allMatch) {
      return { ...base, grade: 'exact', errorCategory: null, detail: `Matched ${wanted.length} variant(s).` };
    }
    const anyId = wanted.some((i) => gtById.has(String(i.productId)));
    const firstWanted = wanted[0];
    const candidateAlias =
      !anyId && firstWanted?.phraseUsed && gtItems.length === 1
        ? { phrase: firstWanted.phraseUsed, productId: gtItems[0].productId, productName: gtItems[0].productName }
        : undefined;
    return {
      ...base,
      grade: 'partial',
      errorCategory: anyId ? 'other' : 'wrong_variant',
      detail: `AI: [${wanted.map((i) => `${i.quantity}x ${i.productName}`).join(', ')}] vs Expected: [${gtItems.map((i) => `${i.quantity}x ${i.productName}`).join(', ')}].`,
      candidateAlias,
      candidateLesson: `Chat "${c.burst.chatExcerpt.slice(0, 100)}" — expected [${gtItems.map((i) => `${i.quantity}x ${i.productName}`).join(', ')}].`,
    };
  }

  if (c.bucket === 'order_cancel') {
    if (p.kind !== 'order_cancel') {
      return { ...base, grade: 'missed', errorCategory: 'wrong_action_type', detail: `Proposed ${p.kind} instead of order_cancel.` };
    }
    if (p.orderId === c.groundTruth.orderId) return { ...base, grade: 'exact', errorCategory: null, detail: 'Matched cancel order.' };
    return { ...base, grade: 'partial', errorCategory: 'wrong_order', detail: `AI ${p.orderId?.slice(0, 7) || 'null'} vs ${c.groundTruth.orderId?.slice(0, 7)}.` };
  }

  if (c.bucket === 'order_hold_or_reschedule') {
    if (p.kind !== 'order_hold_or_reschedule') {
      return { ...base, grade: 'missed', errorCategory: 'wrong_action_type', detail: `Proposed ${p.kind} instead of order_hold_or_reschedule.` };
    }
    if (p.orderId !== c.groundTruth.orderId) {
      return { ...base, grade: 'partial', errorCategory: 'wrong_order', detail: `AI ${p.orderId?.slice(0, 7) || 'null'} vs ${c.groundTruth.orderId?.slice(0, 7)}.` };
    }
    if (c.groundTruth.holdCheckOn && p.checkOn !== c.groundTruth.holdCheckOn) {
      return { ...base, grade: 'partial', errorCategory: 'other', detail: `Date ${p.checkOn} vs ${c.groundTruth.holdCheckOn}.` };
    }
    return { ...base, grade: 'exact', errorCategory: null, detail: `Matched hold (${p.checkOn}).` };
  }

  // bus_shipping_request
  if (p.kind !== 'bus_shipping_request') {
    return { ...base, grade: 'missed', errorCategory: 'wrong_action_type', detail: `Proposed ${p.kind} instead of bus_shipping_request.` };
  }
  const busOk = c.groundTruth.orderId && (p.orderId === c.groundTruth.orderId || p.orderIds.includes(c.groundTruth.orderId));
  if (busOk) return { ...base, grade: 'exact', errorCategory: null, detail: `Matched bus shipping (${p.busCompany}).` };
  return { ...base, grade: 'partial', errorCategory: 'wrong_order', detail: `AI order ${p.orderId?.slice(0, 7) || 'null'} vs ${c.groundTruth.orderId?.slice(0, 7)}.` };
}

export function renderReplayMarkdown(
  outcomes: ReplayOutcome[],
  meta: { days: number; model: string; generatedAt: string; errors: number }
): string {
  const buckets: ReplayBucket[] = [
    'payment_proof',
    'new_order',
    'order_edit_items',
    'order_hold_or_reschedule',
    'order_cancel',
    'bus_shipping_request',
    'no_action',
  ];

  const pos = outcomes.filter((o) => o.bucket !== 'no_action');
  const neg = outcomes.filter((o) => o.bucket === 'no_action');
  const exactPos = pos.filter((o) => o.grade === 'exact').length;
  const detPos = pos.filter((o) => o.grade === 'exact' || o.grade === 'partial').length;
  const fpNeg = neg.filter((o) => o.grade === 'false_positive').length;

  const pp = outcomes.filter((o) => o.bucket === 'payment_proof');
  const ppDet = pp.filter((o) => o.grade === 'exact' || o.grade === 'partial').length;
  const ppAmt = pp.filter((o) => o.amountOk).length;
  const ppWithRef = pp.filter((o) => typeof o.refOk === 'boolean');
  const ppRef = ppWithRef.filter((o) => o.refOk).length;

  const lines: string[] = [
    `# Messenger AI Copilot — Historical Replay Benchmark`,
    ``,
    `- **Generated:** ${meta.generatedAt}`,
    `- **Window:** last ${meta.days} days | **Model:** \`${meta.model}\` | **Cases:** ${outcomes.length} (${meta.errors} skipped on API error)`,
    `- **Positive Detection (Exact + Partial):** ${detPos}/${pos.length} (${pos.length ? Math.round((detPos / pos.length) * 100) : 0}%)`,
    `- **Positive Exact Match:** ${exactPos}/${pos.length} (${pos.length ? Math.round((exactPos / pos.length) * 100) : 0}%)`,
    ...(pp.length > 0
      ? [
          `- **Payment Proof Reading:** ${ppDet}/${pp.length} detected (${Math.round((ppDet / pp.length) * 100)}%), ${ppAmt}/${pp.length} exact amount (${Math.round((ppAmt / pp.length) * 100)}%), ${ppRef}/${ppWithRef.length} exact ref (${ppWithRef.length ? Math.round((ppRef / ppWithRef.length) * 100) : 0}%)`,
        ]
      : []),
    `- **Inquiry-Only False Positive Rate:** ${fpNeg}/${neg.length} (${neg.length ? Math.round((fpNeg / neg.length) * 100) : 0}%)`,
    ``,
    `## Scorecard by Bucket`,
    ``,
    `| Bucket | Total | Exact | Partial | Missed | TN / FP | Exact % |`,
    `| :--- | ---: | ---: | ---: | ---: | :---: | ---: |`,
  ];

  for (const b of buckets) {
    const rows = outcomes.filter((o) => o.bucket === b);
    if (rows.length === 0) continue;
    const ex = rows.filter((r) => r.grade === 'exact').length;
    const pa = rows.filter((r) => r.grade === 'partial').length;
    const mi = rows.filter((r) => r.grade === 'missed').length;
    const tn = rows.filter((r) => r.grade === 'true_negative').length;
    const fp = rows.filter((r) => r.grade === 'false_positive').length;
    const pct = b === 'no_action' ? Math.round((tn / rows.length) * 100) : Math.round((ex / rows.length) * 100);
    lines.push(`| \`${b}\` | ${rows.length} | ${ex} | ${pa} | ${mi} | ${tn} / ${fp} | **${pct}%** |`);
  }

  const errCounts = new Map<string, number>();
  for (const o of outcomes) {
    if (o.errorCategory) errCounts.set(o.errorCategory, (errCounts.get(o.errorCategory) || 0) + 1);
  }
  lines.push(``, `## Top Error Categories`, ``);
  for (const [k, v] of [...errCounts.entries()].sort((a, b) => b[1] - a[1])) {
    lines.push(`- \`${k}\`: **${v}**`);
  }

  const aliases = outcomes.map((o) => o.candidateAlias).filter((a): a is CandidateAlias => Boolean(a));
  if (aliases.length > 0) {
    lines.push(``, `## Candidate Product Aliases (${aliases.length})`, ``);
    for (const a of aliases.slice(0, 25)) {
      lines.push(`- \`"${a.phrase}"\` → **${a.productName}** (\`${a.productId}\`)`);
    }
  }

  const lessons = outcomes.map((o) => o.candidateLesson).filter((l): l is string => Boolean(l));
  if (lessons.length > 0) {
    lines.push(``, `## Sample Candidate Mistake Lessons (${lessons.length})`, ``);
    for (const l of lessons.slice(0, 20)) lines.push(`- ${l}`);
  }

  lines.push(``, `## Detailed Failures & Partial Matches`, ``);
  for (const b of buckets) {
    const fails = outcomes.filter((o) => o.bucket === b && o.grade !== 'exact' && o.grade !== 'true_negative');
    if (fails.length === 0) continue;
    lines.push(`### \`${b}\` (${fails.length})`, ``);
    for (const f of fails.slice(0, 20)) {
      lines.push(`- **[${f.grade.toUpperCase()} / ${f.errorCategory}]** ${f.customerName || 'Unknown'} ${f.hasImage ? '(📷 img)' : ''}`);
      lines.push(`  - Chat: \`${f.chatExcerpt.replace(/\s+/g, ' ').slice(0, 160)}\``);
      lines.push(`  - Expected: ${f.expectedSummary}`);
      lines.push(`  - AI (${f.aiActionType}, ${Math.round(f.aiConfidence * 100)}%): ${f.detail}`);
    }
    lines.push(``);
  }

  return lines.join('\n');
}
