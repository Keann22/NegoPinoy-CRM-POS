import assert from 'node:assert/strict';
import {
  classifyNotification,
  extractOrderIdFromLink,
  parseCategory,
  parseDateRange,
  parseReadFilter,
} from '@/lib/services/notifications/notification-query-service';
import { isOwnerActionKind } from '@/lib/services/staff-tasks/owner-action-task-service';
import { toTask, type TaskRow } from '@/lib/services/staff-tasks/staff-task-service';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

console.log('Running notifications-and-owner-tasks tests...');

test('classifies paid order cancel request (with store credit/refund text) as orders + actionable', () => {
  const res = classifyNotification({
    title: 'Paid order cancel request',
    message: 'Czarina Suyat requested to cancel #0BC869F (Leny Germino) with ₱480.00 paid. Reason: Out of stock. Decide store credit or refund.',
    link: '/dashboard/orders/0bc869fb-226a-40eb-a2e2-1ee0b9689286',
  });
  assert.equal(res.category, 'orders');
  assert.equal(res.isActionable, true);
});

test('classifies return refund notification as returns + actionable', () => {
  const res = classifyNotification({
    title: 'Return #70: refund needed',
    message: 'Customer return #70 needs refund decision.',
    link: '/dashboard/inventory/returns',
  });
  assert.equal(res.category, 'returns');
  assert.equal(res.isActionable, true);
});

test('enum parsers reject invalid values back to all', () => {
  assert.equal(parseReadFilter('unread'), 'unread');
  assert.equal(parseReadFilter('actionable'), 'actionable');
  assert.equal(parseReadFilter('bogus'), 'all');
  assert.equal(parseCategory('payments'), 'payments');
  assert.equal(parseCategory('bogus'), 'all');
  assert.equal(parseDateRange('7d'), '7d');
  assert.equal(parseDateRange('bogus'), 'all');
});

test('classifies refund needed as payments + actionable', () => {
  const res = classifyNotification({
    title: 'Refund needed: cancelled paid order',
    message: '#11960CA cancelled by Keneth Ornos. Refund ₱1,398.85.',
    link: '/dashboard/orders/11960cac-be8b-4f2a-b75d-304610c26a77',
  });
  assert.equal(res.category, 'payments');
  assert.equal(res.isActionable, true);
});

test('classifies order fully paid as payments + non-actionable', () => {
  const res = classifyNotification({
    title: 'Order is now fully paid',
    message: 'Order #1234567 is now paid in full.',
    link: '/dashboard/orders/12345678-1234-1234-1234-123456789012',
  });
  assert.equal(res.category, 'payments');
  assert.equal(res.isActionable, false);
});

test('classifies return damaged pieces as returns + actionable', () => {
  const res = classifyNotification({
    title: 'Return #70: damaged pieces',
    message: 'Check damaged items and decide.',
    link: '/dashboard/inventory/returns',
  });
  assert.equal(res.category, 'returns');
  assert.equal(res.isActionable, true);
});

test('classifies picker found more as inventory + non-actionable', () => {
  const res = classifyNotification({
    title: 'Picker found more than the system expected',
    message: 'Al counted 5 instead of 3.',
    link: '/dashboard/inventory/recount',
  });
  assert.equal(res.category, 'inventory');
  assert.equal(res.isActionable, false);
});

test('classifies staff message as messages', () => {
  const res = classifyNotification({
    title: 'New message from Jasmin Urs',
    message: 'Hi po, check this item.',
    source: 'staff_message',
  });
  assert.equal(res.category, 'messages');
  assert.equal(res.isActionable, false);
});

test('extractOrderIdFromLink parses valid UUIDs and ignores non-order links', () => {
  assert.equal(
    extractOrderIdFromLink('/dashboard/orders/0bc869fb-226a-40eb-a2e2-1ee0b9689286'),
    '0bc869fb-226a-40eb-a2e2-1ee0b9689286',
  );
  assert.equal(extractOrderIdFromLink('/dashboard/inventory/returns'), null);
  assert.equal(extractOrderIdFromLink(null), null);
});

test('isOwnerActionKind recognizes owner action kinds only', () => {
  assert.equal(isOwnerActionKind('owner_cancel_request'), true);
  assert.equal(isOwnerActionKind('owner_refund'), true);
  assert.equal(isOwnerActionKind('owner_action'), true);
  assert.equal(isOwnerActionKind('put_back'), false);
  assert.equal(isOwnerActionKind('note'), false);
  assert.equal(isOwnerActionKind(null), false);
});

test('toTask maps ownerActionKind and team=owners cleanly', () => {
  const row: TaskRow = {
    id: 't1',
    message: 'Cancel request for #0BC869F',
    order_id: '0bc869fb-226a-40eb-a2e2-1ee0b9689286',
    assignee_name: 'Owners',
    assigned_by_name: 'Czarina Suyat',
    due_at: null,
    status: 'open',
    seen_at: null,
    seen_by_name: null,
    progress: null,
    progress_note: null,
    progress_at: null,
    progress_by_name: null,
    done_at: null,
    done_by_name: null,
    done_note: null,
    done_photo_url: null,
    created_at: '2026-12-14T04:00:00Z',
    group_id: null,
    kind: 'owner_cancel_request',
    team: 'owners',
    last_message_at: null,
    last_message_from_owner: null,
    staff_read_at: null,
    owner_read_at: null,
    orders: { status: 'Picked (with issue)', customers: { full_name: 'Leny Germino' } },
  };
  const task = toTask(row);
  assert.equal(task.ownerActionKind, 'owner_cancel_request');
  assert.equal(task.team, 'owners');
  assert.equal(task.isNote, false);
  assert.equal(task.auto, false);
  assert.equal(task.orderShortId, '#0BC869F');
  assert.equal(task.orderCustomer, 'Leny Germino');
});

console.log(`All ${passed} tests passed!`);
