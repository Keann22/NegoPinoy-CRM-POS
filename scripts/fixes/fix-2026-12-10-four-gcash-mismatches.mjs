import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

function loadEnv() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnv();

const apply = process.argv.includes('--apply');
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
);

const TARGETS = {
  joyPaymentId: '2ca708b2-dee2-4990-bf44-6beda001609a',
  joyOrderId: '5d8b5653-a04c-430b-b589-68928ce38876',
  dahliaPaymentId: 'dfb090b2-f1dd-4eaa-be0a-6cf260fe5e1c',
  dahliaOrderId: '7fc22e16-c387-4786-bb90-570b089d880e',
  loidaPaymentId: 'ca73ae78-5931-47b7-bdb2-382793c5c33e',
  loidaOrderId: '9cec907e-10ca-4c06-a669-06d9614a25ed',
  loidaBogusCodPaymentId: '0a15ace2-84c2-4a55-a473-4a27a8cea24b',
  loidaInstallmentOrderId: '7b90a433-0932-46f4-b540-2e433180e46e',
  maryPaymentId: '95f7de87-98af-4953-a4a1-0773c1da0d7c',
  maryOrderId: '1c5f7d6a-7682-4510-93fd-c22f2f66f2ec',
  maryCustomerId: '1a4b7bf0-90c1-43fe-805f-2d355f4ed2c8',
};

const appendNote = (existing, tag) => `${(existing || '').trim()} ${tag}`.trim();
const round2 = (n) => Math.round(n * 100) / 100;

async function main() {
  const paymentIds = [
    TARGETS.joyPaymentId,
    TARGETS.dahliaPaymentId,
    TARGETS.loidaPaymentId,
    TARGETS.loidaBogusCodPaymentId,
    TARGETS.maryPaymentId,
  ];
  const orderIds = [
    TARGETS.joyOrderId,
    TARGETS.dahliaOrderId,
    TARGETS.loidaOrderId,
    TARGETS.loidaInstallmentOrderId,
    TARGETS.maryOrderId,
  ];

  const [{ data: payments, error: pErr }, { data: orders, error: oErr }, { data: cust, error: cErr }] =
    await Promise.all([
      supabase.from('payments').select('*').in('id', paymentIds),
      supabase.from('orders').select('*').in('id', orderIds),
      supabase.from('customers').select('*').eq('id', TARGETS.maryCustomerId).single(),
    ]);

  if (pErr) throw pErr;
  if (oErr) throw oErr;
  if (cErr) throw cErr;

  const pMap = new Map((payments || []).map((p) => [p.id, p]));
  const oMap = new Map((orders || []).map((o) => [o.id, o]));

  const joyP = pMap.get(TARGETS.joyPaymentId);
  const joyO = oMap.get(TARGETS.joyOrderId);
  const dahliaP = pMap.get(TARGETS.dahliaPaymentId);
  const dahliaO = oMap.get(TARGETS.dahliaOrderId);
  const loidaP = pMap.get(TARGETS.loidaPaymentId);
  const loidaBogusP = pMap.get(TARGETS.loidaBogusCodPaymentId);
  const loidaInstO = oMap.get(TARGETS.loidaInstallmentOrderId);
  const maryP = pMap.get(TARGETS.maryPaymentId);
  const maryO = oMap.get(TARGETS.maryOrderId);

  if (!joyP || !joyO || !dahliaP || !dahliaO || !loidaP || !loidaBogusP || !loidaInstO || !maryP || !maryO || !cust) {
    throw new Error('Missing expected payment, order, or customer row.');
  }

  // Guard pre-state assertions
  if (Number(joyP.amount) !== 1520 || joyP.status !== 'Pending') throw new Error('Joy payment pre-state changed');
  if (Number(dahliaP.amount) !== 405 || dahliaP.status !== 'Pending') throw new Error('Dahlia payment pre-state changed');
  if (Number(loidaP.amount) !== 185 || loidaP.status !== 'Pending') throw new Error('Loida payment pre-state changed');
  if (Number(loidaBogusP.amount) !== 938.25 || loidaBogusP.status !== 'Pending') throw new Error('Loida bogus COD payment pre-state changed');
  if (Number(maryP.amount) !== 309.2 || maryP.status !== 'Pending') throw new Error('Mary payment pre-state changed');
  if (Number(cust.store_credit || 0) !== 0) throw new Error(`Mary store_credit expected 0, got ${cust.store_credit}`);

  const loidaTransferId = randomUUID();
  const plan = {
    joy: {
      payment: {
        amount: 2319,
        fee_type: 'shipping_fee',
        fee_amount: 717.77,
        status: 'Verified',
        notes: appendNote(joyP.notes, '[Reconciled 2026-12-10: ₱81.23 insurance balance + ₱717.77 prepaid SF]'),
      },
      order: {
        shipping_fee: 717.77,
        total_amount: 8922.0,
        amount_paid: 8922.0,
        balance_due: 0,
      },
    },
    dahlia: {
      payment: {
        amount: 455,
        fee_type: 'late_penalty',
        fee_amount: 50,
        status: 'Verified',
        notes: appendNote(dahliaP.notes, '[Reconciled 2026-12-10: ₱50.00 late payment penalty]'),
      },
    },
    loida: {
      rejectBogusCod: {
        status: 'Rejected',
        notes: appendNote(
          loidaBogusP.notes,
          '[Rejected 2026-12-10: Installment order shipped SF-only (SPX COD ₱163); bogus Full Remittance removed]',
        ),
      },
      update9CEC907: {
        status: 'Verified',
        transfer_id: loidaTransferId,
        transfer_amount: 490,
        notes: appendNote(loidaP.notes, '[Reconciled 2026-12-10: Split GCash ₱490.00 (#9CEC907 ₱185.00 + #7B90A43 ₱305.00)]'),
      },
      insert7B90A43: {
        order_id: TARGETS.loidaInstallmentOrderId,
        payment_date: '2026-11-26T11:50:00Z',
        amount: 305,
        payment_method: 'GCash',
        reference_number: '2047711350197',
        ocr_amount: 490,
        ocr_payment_date: '2026-11-26',
        proof_url: loidaP.proof_url,
        transfer_id: loidaTransferId,
        transfer_amount: 490,
        status: 'Verified',
        notes: '[Reconciled 2026-12-10: 1st installment (Dec 11) ₱305.00 — split of ₱490.00 GCash with #9CEC907]',
      },
      order7B90A43: {
        amount_paid: round2(938.25 + 305),
        balance_due: round2(Number(loidaInstO.total_amount) - (938.25 + 305)),
      },
    },
    mary: {
      payment: {
        amount: 918,
        status: 'Verified',
        notes: appendNote(
          maryP.notes,
          '[Reconciled 2026-12-10: Full ₱918.00 GCash recorded; ₱608.80 excess from removed OOS JBL mic added to store credit]',
        ),
      },
      order: {
        amount_paid: 2138.95,
        balance_due: 0,
      },
      storeCreditDelta: 608.8,
    },
  };

  console.log(JSON.stringify({ mode: apply ? 'APPLY' : 'DRY-RUN', plan }, null, 2));
  if (!apply) {
    console.log('\nDry run complete. Re-run with --apply to write backup and execute.');
    return;
  }

  // Write backup snapshot first
  const backupPath = path.resolve(process.cwd(), 'scripts/reports/2026-12-10-four-gcash-mismatches-backup.json');
  fs.mkdirSync(path.dirname(backupPath), { recursive: true });
  fs.writeFileSync(
    backupPath,
    JSON.stringify({ backedUpAt: new Date().toISOString(), payments, orders, maryCustomer: cust }, null, 2),
  );
  console.log(`Backup written to ${backupPath}`);

  // 1. Joy Rabino
  await supabase.from('payments').update(plan.joy.payment).eq('id', TARGETS.joyPaymentId).throwOnError();
  await supabase.from('orders').update(plan.joy.order).eq('id', TARGETS.joyOrderId).throwOnError();
  await supabase.from('order_logs').insert({
    order_id: TARGETS.joyOrderId,
    status: 'Payment Reconciled',
    user_name: 'System Cleanup (Antigravity)',
    snapshot_data: { ref: '1047841113819', oldAmount: 1520, newAmount: 2319, shippingFee: 717.77, insuranceCleared: 81.23 },
  }).throwOnError();

  // 2. Dahlia Doctolero
  await supabase.from('payments').update(plan.dahlia.payment).eq('id', TARGETS.dahliaPaymentId).throwOnError();
  await supabase.from('order_logs').insert({
    order_id: TARGETS.dahliaOrderId,
    status: 'Payment Reconciled',
    user_name: 'System Cleanup (Antigravity)',
    snapshot_data: { ref: '0048174415331', oldAmount: 405, newAmount: 455, latePenalty: 50 },
  }).throwOnError();

  // 3. Loida Escobedo
  await supabase.from('payments').update(plan.loida.rejectBogusCod).eq('id', TARGETS.loidaBogusCodPaymentId).throwOnError();
  await supabase.from('payments').update(plan.loida.update9CEC907).eq('id', TARGETS.loidaPaymentId).throwOnError();
  await supabase.from('payments').insert(plan.loida.insert7B90A43).throwOnError();
  await supabase.from('orders').update(plan.loida.order7B90A43).eq('id', TARGETS.loidaInstallmentOrderId).throwOnError();
  await supabase.from('order_logs').insert([
    {
      order_id: TARGETS.loidaOrderId,
      status: 'Payment Reconciled',
      user_name: 'System Cleanup (Antigravity)',
      snapshot_data: { ref: '2047711350197', transferId: loidaTransferId, share: 185, transferAmount: 490 },
    },
    {
      order_id: TARGETS.loidaInstallmentOrderId,
      status: 'Payment Reconciled',
      user_name: 'System Cleanup (Antigravity)',
      snapshot_data: {
        ref: '2047711350197',
        transferId: loidaTransferId,
        share: 305,
        rejectedBogusCod: 938.25,
        newBalanceDue: plan.loida.order7B90A43.balance_due,
      },
    },
  ]).throwOnError();

  // 4. Mary Chilled Domingo / Sally Buwan
  await supabase.from('payments').update(plan.mary.payment).eq('id', TARGETS.maryPaymentId).throwOnError();
  await supabase.from('orders').update(plan.mary.order).eq('id', TARGETS.maryOrderId).throwOnError();
  const { error: scErr } = await supabase.rpc('adjust_customer_store_credit', {
    p_customer_id: TARGETS.maryCustomerId,
    p_delta: plan.mary.storeCreditDelta,
    p_reason: 'overpayment',
    p_order_id: TARGETS.maryOrderId,
    p_payment_id: TARGETS.maryPaymentId,
    p_created_by_name: 'System Cleanup (Antigravity)',
  });
  if (scErr) throw scErr;
  await supabase.from('order_logs').insert({
    order_id: TARGETS.maryOrderId,
    status: 'Payment Reconciled',
    user_name: 'System Cleanup (Antigravity)',
    snapshot_data: { ref: '7047375995014', oldAmount: 309.2, newAmount: 918, storeCreditAdded: 608.8, note: 'Removed OOS JBL mic' },
  }).throwOnError();

  console.log('\nAll 4 GCash mismatches cleaned up successfully.');
}

main().catch((err) => {
  console.error('Cleanup failed:', err);
  process.exit(1);
});
