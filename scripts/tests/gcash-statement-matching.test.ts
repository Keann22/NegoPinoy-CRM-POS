import assert from 'node:assert/strict';
import {
  parseStatementItems,
  type PdfTextItem,
  type StatementTransaction,
} from '../../src/lib/services/payments/gcash-statement-parser';
import { matchStatementPayments } from '../../src/lib/services/payments/gcash-statement-matcher';
import { statementLineHolder } from '../../src/lib/services/payments/statement-line-claims';
import { confirmStatementMatches } from '../../src/lib/services/payments/statement-match-confirm';
import type { PaymentLogItem } from '../../src/types/payment-log.types';

function makeRowItems(y: number, parts: [number, string][]): PdfTextItem[] {
  return parts.map(([x, str]) => ({ str, transform: [1, 0, 0, 1, x, y] }));
}

function makeTx(overrides: Partial<StatementTransaction>): StatementTransaction {
  return {
    index: 0,
    date: '2026-12-12',
    time: '08:00',
    rawDate: '2026-12-12',
    description: '08:00 AM Transfer from 09911308306 to 09171869554',
    refNo: '0048314193960',
    amount: 684,
    direction: 'credit',
    isBankOrRemittance: false,
    channelLabel: null,
    rawLine: '2026-12-12 08:00 AM Transfer from 09911308306 to 09171869554 0048314193960 684.00 66654.97',
    ...overrides,
  };
}

function makePayment(overrides: Partial<PaymentLogItem>): PaymentLogItem {
  return {
    id: 'p-1',
    order_id: '7476002-0000-0000-0000-000000000000',
    amount: 684,
    payment_date: '2026-12-12T08:05:00+08:00',
    created_at: '2026-12-12T08:05:00+08:00',
    payment_method: 'GCash',
    notes: null,
    reference_number: '0048314193960',
    proof_url: 'https://example.com/proof.jpg',
    ocr_amount: 684,
    ocr_payment_date: '2026-12-12',
    ocr_payment_time: '08:00',
    status: 'Pending',
    transfer_id: null,
    transfer_amount: null,
    order_status: 'Processing',
    customer_id: 'c-1',
    customer_name: 'Test Customer',
    sales_person_name: 'Agent',
    receiver_check_status: 'matched',
    receiver_matched_account: 'GCash ·9554',
    receiver_detected_value: null,
    cashier_status: null,
    cashier_confirmed_by_name: null,
    ...overrides,
  };
}

// 1. Bug 4: parseStatementItems skips Total Debit / Total Credit summary rows
{
  const pages: PdfTextItem[][] = [
    [
      ...makeRowItems(700, [
        [50, 'Date and Time'],
        [150, 'Description'],
        [300, 'Reference No.'],
        [400, 'Debit'],
        [460, 'Credit'],
        [520, 'Balance'],
      ]),
      ...makeRowItems(680, [
        [50, '2026-12-12 08:00 AM'],
        [150, 'Transfer from 09911308306 to 09171869554'],
        [300, '0048314193960'],
        [460, '684.00'],
        [520, '66654.97'],
      ]),
      ...makeRowItems(660, [
        [50, '2026-12-12 09:00 AM'],
        [150, 'Transfer from 09171869554 to 09178900487'],
        [300, '9048315000001'],
        [400, '100.00'],
        [520, '66554.97'],
      ]),
      ...makeRowItems(640, [
        [150, 'Total Debit'],
        [400, '100.00'],
      ]),
      ...makeRowItems(620, [
        [150, 'Total Credit'],
        [460, '684.00'],
      ]),
    ],
  ];
  const parsed = parseStatementItems(pages);
  assert.equal(parsed.transactions.length, 2, 'Summary Total Debit/Credit rows must be skipped');
  assert.equal(parsed.transactions[0].direction, 'credit');
  assert.equal(parsed.transactions[0].amount, 684);
  assert.equal(parsed.transactions[1].direction, 'debit');
  assert.equal(parsed.transactions[1].amount, 100);
}

// 2. Bug 1: Hard-flagged duplicate does not block the clean original payment
{
  const tx = makeTx({ index: 0, amount: 684, refNo: '0048314193960' });
  const cleanOriginal = makePayment({
    id: 'p-clean',
    order_id: '7476002-aaaa',
    amount: 684,
    reference_number: '0048314193960',
  });
  const flaggedDup = makePayment({
    id: 'p-dup',
    order_id: '7037EE5-bbbb',
    amount: 2500,
    ocr_amount: 684,
    reference_number: '0048314193960',
    notes: '[GCash reference already used on #7476002 (₱684.00, 2026-12-12)]',
  });
  const res = matchStatementPayments({
    transactions: [tx],
    allPayments: [cleanOriginal, flaggedDup],
  });
  assert.deepEqual(res.verifiedIds, ['p-clean']);
  assert.equal(res.amountMismatches.length, 0);
}

// 3. Bug 1 (partial legitimate share): flagged duplicate is excluded from sum, partial share goes to amountMismatches
{
  const tx = makeTx({ index: 0, amount: 1000, refNo: '0048314193960' });
  const partialClean = makePayment({
    id: 'p-part',
    order_id: '7476002-aaaa',
    amount: 600,
    reference_number: '0048314193960',
  });
  const flaggedDup = makePayment({
    id: 'p-dup',
    order_id: '7037EE5-bbbb',
    amount: 400,
    reference_number: '0048314193960',
    notes: '[GCash reference already used on #7476002]',
  });
  const res = matchStatementPayments({
    transactions: [tx],
    allPayments: [partialClean, flaggedDup],
  });
  assert.equal(res.verifiedIds.length, 0);
  assert.equal(res.amountMismatches.length, 1);
  assert.equal(res.amountMismatches[0].recordedSum, 600);
  assert.deepEqual(
    res.amountMismatches[0].payments.map((p) => p.id),
    ['p-part'],
  );
}

// 4. Bug 2: Fallback to valid 13-digit GCash ref in notes when OCR misread reference_number
{
  const tx = makeTx({
    index: 0,
    date: '2026-11-27',
    time: '16:37',
    amount: 425,
    refNo: '5047742166279',
    rawLine: '2026-11-27 04:37 PM Transfer from 09380143320 to 09171869554 5047742166279 425.00 70479.46',
  });
  const exactInNotes = makePayment({
    id: 'p-notes-ok',
    amount: 425,
    ocr_amount: 425,
    payment_date: '2026-11-27T17:00:00+08:00',
    ocr_payment_date: null,
    ocr_payment_time: null,
    reference_number: '7471662797262',
    notes: '5047 742 166279\nPAID NOV27-425',
  });
  const resOk = matchStatementPayments({ transactions: [tx], allPayments: [exactInNotes] });
  assert.deepEqual(resOk.verifiedIds, ['p-notes-ok']);

  const mismatchInNotes = makePayment({
    ...exactInNotes,
    id: 'p-notes-diff',
    amount: 375,
  });
  const resDiff = matchStatementPayments({ transactions: [tx], allPayments: [mismatchInNotes] });
  assert.equal(resDiff.verifiedIds.length, 0);
  assert.equal(resDiff.amountMismatches.length, 1);
  assert.equal(resDiff.amountMismatches[0].refNo, '5047742166279');
  assert.equal(resDiff.amountMismatches[0].recordedSum, 375);
}

// 5. Bug 3: Pass 2b surfaces unambiguous exact receipt date+time (±5m) + ocr_amount (±₱1) mismatch
{
  const tx = makeTx({
    index: 0,
    date: '2026-11-30',
    time: '15:12',
    amount: 2090,
    refNo: '9047855417249',
    isBankOrRemittance: true,
    channelLabel: 'International Remittance',
    rawLine: '2026-11-30 03:12 PM Received Remittance 9047855417249 2090.00 81922.42',
  });
  const p = makePayment({
    id: 'p-remit',
    order_id: '8AF264F-cccc',
    amount: 1937.1,
    ocr_amount: 2090,
    payment_date: '2026-11-30T15:20:00+08:00',
    ocr_payment_date: '2026-11-30',
    ocr_payment_time: '15:12',
    reference_number: null,
    notes: 'Remittance receipt',
  });
  const res = matchStatementPayments({ transactions: [tx], allPayments: [p] });
  assert.equal(res.verifiedIds.length, 0);
  assert.equal(res.suggestedMatches.length, 0);
  assert.equal(res.amountMismatches.length, 1);
  assert.equal(res.amountMismatches[0].matchSource, 'receipt_datetime');
  assert.equal(res.amountMismatches[0].refNo, '9047855417249');
  assert.equal(res.amountMismatches[0].statementAmount, 2090);
  assert.equal(res.amountMismatches[0].recordedSum, 1937.1);

  // >5 min gap must NOT surface
  const pLate = makePayment({ ...p, id: 'p-late', ocr_payment_time: '15:25' });
  const resLate = matchStatementPayments({ transactions: [tx], allPayments: [pLate] });
  assert.equal(resLate.amountMismatches.length, 0);

  // Already claimed by another payment must NOT surface
  const pClaimed = makePayment({
    id: 'p-other',
    status: 'Verified',
    amount: 2090,
    reference_number: '9047855417249',
  });
  const resClaimed = matchStatementPayments({ transactions: [tx], allPayments: [p, pClaimed] });
  assert.equal(resClaimed.amountMismatches.length, 0);
}

// 6. Ref-less 2-order split transfer matches statement credit by sum in Pass 2
{
  const tx = makeTx({
    index: 0,
    date: '2026-12-11',
    time: '14:20',
    amount: 4000,
    refNo: '9048288001122',
    isBankOrRemittance: true,
    channelLabel: 'BDO',
    rawLine: 'Received GCash from BDO 2026-12-11 02:20 PM 9048288001122 4000.00 50000.00',
  });
  const leg1 = makePayment({
    id: 'p-split-1',
    order_id: '3509BAD-1111',
    amount: 3308.15,
    ocr_amount: 4000,
    ocr_payment_date: '2026-12-11',
    ocr_payment_time: '14:20',
    reference_number: null,
    transfer_id: 'tx-group-1',
    transfer_amount: 4000,
  });
  const leg2 = makePayment({
    id: 'p-split-2',
    order_id: 'D911D94-2222',
    amount: 691.85,
    ocr_amount: 4000,
    ocr_payment_date: null,
    ocr_payment_time: null,
    reference_number: null,
    transfer_id: 'tx-group-1',
    transfer_amount: 4000,
  });
  const res = matchStatementPayments({ transactions: [tx], allPayments: [leg1, leg2] });
  assert.equal(res.suggestedMatches.length, 1);
  const m = res.suggestedMatches[0];
  assert.equal(m.amount, 4000);
  assert.equal(m.transferId, 'tx-group-1');
  assert.deepEqual(m.transferPaymentIds, ['p-split-1', 'p-split-2']);
  assert.equal(m.transferOrders?.length, 2);

  // Must NOT match an individual leg amount
  const txLegOnly = makeTx({ ...tx, index: 1, amount: 3308.15 });
  const resLegOnly = matchStatementPayments({ transactions: [txLegOnly], allPayments: [leg1, leg2] });
  assert.equal(resLegOnly.suggestedMatches.length, 0);
}

// 7. Ref-less 2-order split transfer with ocr_amount mismatch surfaces both legs in Pass 2b
{
  const tx = makeTx({
    index: 0,
    date: '2026-12-15',
    time: '11:34',
    amount: 4000,
    refNo: '9048440001122',
    isBankOrRemittance: true,
    channelLabel: 'International Remittance',
    rawLine: '2026-12-15 11:34 AM Received Remittance 9048440001122 4000.00 50000.00',
  });
  const leg1 = makePayment({
    id: 'p-mm-1',
    order_id: '7D4CBF6-1111',
    amount: 3791.45,
    ocr_amount: 4000,
    ocr_payment_date: '2026-12-15',
    ocr_payment_time: '11:34',
    reference_number: null,
    transfer_id: 'tx-group-2',
    transfer_amount: 3850,
  });
  const leg2 = makePayment({
    id: 'p-mm-2',
    order_id: 'F270AC5-2222',
    amount: 58.55,
    ocr_amount: 4000,
    ocr_payment_date: null,
    ocr_payment_time: null,
    reference_number: null,
    transfer_id: 'tx-group-2',
    transfer_amount: 3850,
  });
  const res = matchStatementPayments({ transactions: [tx], allPayments: [leg1, leg2] });
  assert.equal(res.suggestedMatches.length, 0);
  assert.equal(res.amountMismatches.length, 1);
  assert.equal(res.amountMismatches[0].matchSource, 'receipt_datetime');
  assert.equal(res.amountMismatches[0].recordedSum, 3850);
  assert.deepEqual(
    res.amountMismatches[0].payments.map((p) => p.id),
    ['p-mm-1', 'p-mm-2'],
  );
}

// 8. statementLineHolder with a Set of own sibling IDs
{
  const claimed = new Map<string, string[]>([
    ['9048288001122', ['leg-1', 'leg-2']],
    ['9048288999999', ['other-1']],
  ]);
  const ownSet = new Set(['leg-1', 'leg-2']);
  assert.equal(
    statementLineHolder({ refNo: '9048288001122', rawLine: '9048288001122' }, claimed, ownSet),
    null,
  );
  assert.equal(
    statementLineHolder({ refNo: '9048288999999', rawLine: '9048288999999' }, claimed, ownSet),
    'other-1',
  );
}

// 9. confirmStatementMatches verifies all pending legs of a transfer_id and blocks under-logged sums
async function testConfirmTransfer() {
  const rows = [
    {
      id: 'leg-1',
      order_id: '3509BAD-1111',
      amount: 3308.15,
      status: 'Pending',
      reference_number: null as string | null,
      notes: 'Leg 1',
      transfer_id: 'tr-1',
    },
    {
      id: 'leg-2',
      order_id: 'D911D94-2222',
      amount: 691.85,
      status: 'Pending',
      reference_number: null as string | null,
      notes: 'Leg 2',
      transfer_id: 'tr-1',
    },
  ];
  const orders = [
    { id: '3509BAD-1111', status: 'Processing' },
    { id: 'D911D94-2222', status: 'Processing' },
  ];

  const makeMockSupabase = () =>
    ({
      from(table: string) {
        const filters: { type: string; col: string; val: unknown }[] = [];
        let updateData: Record<string, unknown> | null = null;
        const q: any = {
          select() { return q; },
          in(col: string, val: unknown[]) { filters.push({ type: 'in', col, val }); return q; },
          eq(col: string, val: unknown) { filters.push({ type: 'eq', col, val }); return q; },
          neq(col: string, val: unknown) { filters.push({ type: 'neq', col, val }); return q; },
          or() { filters.push({ type: 'none', col: '', val: null }); return q; },
          update(data: Record<string, unknown>) { updateData = data; return q; },
          then(resolve: (v: { data: unknown[]; error: null }) => void) {
            const src = table === 'orders' ? orders : rows;
            const matched = src.filter((r: any) =>
              filters.every((f) => {
                if (f.type === 'in') return (f.val as unknown[]).includes(r[f.col]);
                if (f.type === 'eq') return r[f.col] === f.val;
                if (f.type === 'neq') return r[f.col] !== f.val;
                if (f.type === 'none') return false;
                return true;
              }),
            );
            if (updateData) {
              for (const r of matched as any[]) Object.assign(r, updateData);
            }
            resolve({ data: matched, error: null });
          },
        };
        return q;
      },
    }) as any;

  // Under-logged sum blocked
  const blocked = await confirmStatementMatches(makeMockSupabase(), [
    {
      paymentId: 'leg-1',
      statementRef: '9048288001122',
      statementDate: '2026-12-11',
      statementDesc: 'BDO',
      statementAmount: 4500,
    },
  ]);
  assert.equal(blocked.updatedCount, 0);
  assert.equal(blocked.skipped.length, 1);

  // Exact sum verifies BOTH legs and backfills reference_number on both
  const ok = await confirmStatementMatches(makeMockSupabase(), [
    {
      paymentId: 'leg-1',
      statementRef: '9048288001122',
      statementDate: '2026-12-11',
      statementDesc: 'BDO',
      statementAmount: 4000,
    },
  ]);
  assert.equal(ok.updatedCount, 2);
  assert.deepEqual(ok.updatedIds, ['leg-1', 'leg-2']);
  assert.equal(rows[0].status, 'Verified');
  assert.equal(rows[1].status, 'Verified');
  assert.equal(rows[0].reference_number, '9048288001122');
  assert.equal(rows[1].reference_number, '9048288001122');
  assert.ok((rows[0].notes || '').includes('[Verified via GCash statement'));
  assert.ok((rows[1].notes || '').includes('[Verified via GCash statement'));
}

testConfirmTransfer().then(() => {
  console.log('gcash-statement-matching tests passed (9/9)');
});
