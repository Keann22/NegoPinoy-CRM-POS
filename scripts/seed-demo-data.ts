/**
 * Seed script for a SEPARATE Portfolio Demo Supabase project.
 *
 * Triple safety guard — refuses to run unless ALL THREE pass:
 *   1. --confirm-demo CLI flag is passed
 *   2. NEXT_PUBLIC_DEMO_MODE=true
 *   3. NEXT_PUBLIC_SUPABASE_URL does NOT point to the production project
 *
 * Usage:
 *   npx tsx scripts/seed-demo-data.ts --confirm-demo
 */
import fs from 'node:fs';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import {
  DEMO_AI_RULES,
  DEMO_CATEGORIES,
  DEMO_CONVERSATION_LOGS,
  DEMO_COPILOT_ACTIONS,
  DEMO_CUSTOMERS,
  DEMO_EXPENSES,
  DEMO_ORDERS,
  DEMO_PRODUCTS,
  DEMO_SUPPLIERS,
  DEMO_WAREHOUSES,
  daysAgoIso,
  daysFromNowIso,
  getDemoUsers,
} from './demo/demo-seed-fixtures';

if (fs.existsSync('.env.demo.local')) {
  dotenv.config({ path: '.env.demo.local' });
}
dotenv.config({ path: '.env.local' });
dotenv.config();

const PROD_PROJECT_REF = 'sgkjdtwqqbrpmrfukhja';
const hasConfirmFlag = process.argv.includes('--confirm-demo');
if (!hasConfirmFlag || process.env.NEXT_PUBLIC_DEMO_MODE !== 'true') {
  console.error(
    'Refusing to run: set NEXT_PUBLIC_DEMO_MODE=true (pointing to your DEMO Supabase project) and pass --confirm-demo.',
  );
  process.exit(1);
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (!supabaseUrl || !serviceKey) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}
if (supabaseUrl.includes(PROD_PROJECT_REF)) {
  console.error(`Refusing to run: NEXT_PUBLIC_SUPABASE_URL points to production (${PROD_PROJECT_REF}).`);
  process.exit(1);
}

const supabase = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false },
});

async function upsertDemoUsers(): Promise<Record<'owner' | 'sales' | 'inventory', string>> {
  const { data: listData, error: listErr } = await supabase.auth.admin.listUsers({ perPage: 1000 });
  if (listErr) throw listErr;

  const userIds = {} as Record<'owner' | 'sales' | 'inventory', string>;
  for (const u of getDemoUsers()) {
    const existing = listData.users.find((x) => x.email?.toLowerCase() === u.email.toLowerCase());
    if (existing) {
      const { error: updateErr } = await supabase.auth.admin.updateUserById(existing.id, {
        password: u.password,
        user_metadata: { first_name: u.firstName, last_name: u.lastName },
        app_metadata: { roles: u.roles },
      });
      if (updateErr) throw updateErr;
      userIds[u.key] = existing.id;
    } else {
      const { data: created, error: createErr } = await supabase.auth.admin.createUser({
        email: u.email,
        password: u.password,
        email_confirm: true,
        user_metadata: { first_name: u.firstName, last_name: u.lastName },
        app_metadata: { roles: u.roles },
      });
      if (createErr || !created.user) throw createErr || new Error(`Failed to create ${u.email}`);
      userIds[u.key] = created.user.id;
    }
  }
  return userIds;
}

async function seedReferenceTables() {
  for (const wh of DEMO_WAREHOUSES) {
    const { error } = await supabase.from('warehouses').upsert(wh, { onConflict: 'code' });
    if (error) throw error;
  }
  for (const sup of DEMO_SUPPLIERS) {
    const { error } = await supabase.from('suppliers').upsert(sup, { onConflict: 'id' });
    if (error) throw error;
  }
  for (const cat of DEMO_CATEGORIES) {
    const { error } = await supabase.from('categories').upsert(cat, { onConflict: 'name' });
    if (error) throw error;
  }
  for (const p of DEMO_PRODUCTS) {
    const { error } = await supabase.from('products').upsert(p, { onConflict: 'id' });
    if (error) throw error;
  }
}

async function seedCustomersAndOrders(salesUserId: string) {
  for (const c of DEMO_CUSTOMERS) {
    const { error } = await supabase.from('customers').upsert(
      {
        ...c,
        assigned_agent_id: salesUserId,
        assigned_agent_name: 'Mara Santos',
        assigned_source: 'demo_seed',
        sms_opted_out: false,
      },
      { onConflict: 'id' },
    );
    if (error) throw error;
  }

  for (const o of DEMO_ORDERS) {
    const { data: existingOrder } = await supabase
      .from('orders')
      .select('id')
      .eq('id', o.id)
      .maybeSingle();

    if (existingOrder?.id) continue;

    const customer = DEMO_CUSTOMERS[o.customerIndex];
    const subtotal = o.items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
    const balanceDue = Math.max(0, subtotal - o.amount_paid);
    const createdAt = daysAgoIso(o.daysAgo);

    const { error: orderErr } = await supabase.from('orders').insert({
      id: o.id,
      customer_id: customer.id,
      status: o.status,
      payment_method: o.payment_method,
      subtotal,
      total_discount: 0,
      shipping_fee: 0,
      total_amount: subtotal,
      amount_paid: o.amount_paid,
      balance_due: balanceDue,
      sales_person_id: salesUserId,
      sales_person_name: 'Mara Santos',
      created_at: createdAt,
      order_date: createdAt,
      is_printed: o.is_printed,
      tracking_number: o.tracking_number ?? null,
      notes: o.notes ?? null,
      installment_months: o.installment_months ?? null,
      next_due_date: o.next_due_date_days ? daysFromNowIso(o.next_due_date_days) : null,
      shipping_name: customer.full_name,
      shipping_phone: customer.mobile_number,
      shipping_address: {
        address_line: customer.address_line,
        city: customer.city,
        province: customer.province,
        region: customer.region,
      },
      packed_at: ['Packed', 'For Shipping', 'Shipped', 'Completed', 'Payment Received (COD)'].includes(o.status)
        ? createdAt
        : null,
      shipped_at: ['Shipped', 'Completed', 'Payment Received (COD)'].includes(o.status) ? createdAt : null,
      completed_at: ['Completed', 'Payment Received (COD)'].includes(o.status) ? createdAt : null,
    });
    if (orderErr) throw orderErr;

    const itemRows = o.items.map((item) => {
      const prod = DEMO_PRODUCTS[item.productIndex];
      return {
        order_id: o.id,
        product_id: prod.id,
        product_name: prod.name,
        quantity: item.quantity,
        unit_price: item.unitPrice,
        cost_price_at_sale: prod.initial_unit_cost,
        selling_price_at_sale: prod.selling_price,
        discount: 0,
        is_packed: item.isPacked,
        price_type: o.payment_method === 'Lay-away' ? 'installment' : prod.is_on_sale ? 'sale' : 'regular',
      };
    });
    const { error: itemErr } = await supabase.from('order_items').insert(itemRows);
    if (itemErr) throw itemErr;

    if (o.payment) {
      const { error: payErr } = await supabase.from('payments').upsert(
        {
          id: o.payment.id,
          order_id: o.id,
          amount: o.payment.amount,
          payment_date: createdAt,
          payment_method: o.payment.method,
          status: o.payment.status,
          reference_number: o.payment.reference,
          ocr_amount: o.payment.amount,
          fee_amount: 0,
          notes: 'Demo showcase payment',
        },
        { onConflict: 'id' },
      );
      if (payErr) throw payErr;
    }
  }

  // Re-sync intended demo shelf counts after order_items triggers fire
  for (const p of DEMO_PRODUCTS) {
    await supabase
      .from('products')
      .update({ stock_level: p.stock_level, shelf_stock: p.shelf_stock })
      .eq('id', p.id);
  }
}

async function seedOperationsAndAi(ownerUserId: string, salesUserId: string) {
  for (const exp of DEMO_EXPENSES) {
    const { error } = await supabase.from('expenses').upsert(
      {
        id: exp.id,
        expense_date: daysAgoIso(exp.daysAgo),
        amount: exp.amount,
        category: exp.category,
        description: exp.description,
      },
      { onConflict: 'id' },
    );
    if (error) throw error;
  }

  for (const rule of DEMO_AI_RULES) {
    const { error } = await supabase
      .from('messenger_ai_action_rules')
      .upsert(rule, { onConflict: 'action_type' });
    if (error) throw error;
  }

  for (const log of DEMO_CONVERSATION_LOGS) {
    const { error } = await supabase.from('conversation_logs').upsert(
      {
        id: log.id,
        customer_psid: log.customer_psid,
        customer_name: log.customer_name,
        message_text: log.message_text,
        sender_type: log.sender_type,
        created_at: daysAgoIso(0, Math.max(0, 12 - log.hoursAgo)),
        metadata: { demo: true },
      },
      { onConflict: 'id' },
    );
    if (error) throw error;
  }

  for (const card of DEMO_COPILOT_ACTIONS) {
    const customer = DEMO_CUSTOMERS[card.customerIndex];
    const { error } = await supabase.from('messenger_ai_actions').upsert(
      {
        id: card.id,
        psid: card.psid,
        customer_id: customer.id,
        customer_name: customer.full_name,
        order_id: card.orderId,
        source_log_ids: card.sourceLogIds,
        chat_excerpt: card.chatExcerpt,
        action_type: card.actionType,
        execution_mode: 'stage_confirm',
        confidence: card.confidence,
        ambiguous_order: false,
        ai_reasoning: card.aiReasoning,
        summary_taglish: card.summaryTaglish,
        draft_reply: card.draftReply,
        before_snapshot: {},
        proposed_payload: card.proposedPayload,
        open_orders_snapshot: card.openOrdersSnapshot,
        status: 'pending_confirm',
        assignee_ids: [salesUserId, ownerUserId],
        assignee_name: 'Mara Santos',
        guard_verdict: 'ok',
        guard_notes: [],
      },
      { onConflict: 'id' },
    );
    if (error) throw error;
  }

  const sampleTasks = [
    {
      id: '00000000-0000-4000-f200-000000000001',
      message: 'Confirm restock ETA for Demo 6-Layer Dish Rack 120cm (2 paid orders waiting).',
      order_id: '00000000-0000-4000-c000-000000000104',
      assignee_ids: [salesUserId],
      assignee_name: 'Mara Santos',
      assigned_by_id: ownerUserId,
      assigned_by_name: 'Demo Owner',
      due_at: daysFromNowIso(1),
      status: 'open',
      progress: 'waiting',
      kind: 'general',
      needs_answer: true,
    },
    {
      id: '00000000-0000-4000-f200-000000000002',
      message: 'Review 4 pending Messenger AI Copilot cards in Approval Queue.',
      order_id: null,
      assignee_ids: [ownerUserId, salesUserId],
      assignee_name: 'Demo Owner',
      assigned_by_id: ownerUserId,
      assigned_by_name: 'Demo Owner',
      due_at: daysFromNowIso(0),
      status: 'open',
      progress: 'working',
      kind: 'general',
      needs_answer: false,
    },
  ];
  for (const task of sampleTasks) {
    const { error } = await supabase.from('staff_tasks').upsert(task, { onConflict: 'id' });
    if (error) throw error;
  }

  const sampleNotifications = [
    {
      id: '00000000-0000-4000-f300-000000000001',
      sales_person_name: 'Mara Santos',
      title: 'New AI Copilot Payment Proof',
      message: 'Elena Reyes sent ₱1,590 GCash proof (Ref: DEMO-GC-902001).',
      is_read: false,
      link: '/dashboard/approval-queue',
      source: 'messenger_ai',
    },
    {
      id: '00000000-0000-4000-f300-000000000002',
      sales_person_name: 'Demo Owner',
      title: 'Out-of-Stock Priority Alert',
      message: 'Demo 6-Layer Dish Rack 120cm is out of stock with 2 paid orders waiting.',
      is_read: false,
      link: '/dashboard/priority',
      source: 'priority',
    },
  ];
  for (const notif of sampleNotifications) {
    const { error } = await supabase.from('notifications').upsert(notif, { onConflict: 'id' });
    if (error) throw error;
  }
}

async function main() {
  console.log(`Seeding Portfolio Demo data into ${supabaseUrl}...`);
  const userIds = await upsertDemoUsers();
  await seedReferenceTables();
  await seedCustomersAndOrders(userIds.sales);
  await seedOperationsAndAi(userIds.owner, userIds.sales);
  console.log('Demo seed complete:', Object.keys(userIds).join(', '));
}

main().catch((err) => {
  console.error('Demo seed failed:', err);
  process.exit(1);
});
