import type { SupabaseClient } from '@supabase/supabase-js';
import { staffRoleNames } from '@/lib/auth/staff-roles';
import { staffAccounts } from '@/lib/services/staff-tasks/task-people';
import type { OwnerActionKind } from '@/types/staff-tasks.types';

export const OWNER_ACTION_KINDS: readonly OwnerActionKind[] = [
  'owner_cancel_request',
  'owner_refund',
  'owner_action',
];

export function isOwnerActionKind(kind?: string | null): kind is OwnerActionKind {
  return !!kind && (OWNER_ACTION_KINDS as readonly string[]).includes(kind);
}

/** Resolves all Owner/Admin user IDs from `app_metadata` roles (excluding .test accounts). */
export async function ownerAccountIds(supabase: SupabaseClient): Promise<string[]> {
  const accounts = await staffAccounts(supabase);
  return accounts
    .filter((u) => staffRoleNames(u).some((r) => r === 'Admin' || r === 'Owner'))
    .map((u) => u.id);
}

export interface CreateOwnerActionTaskInput {
  kind: OwnerActionKind;
  message: string;
  orderId?: string | null;
  assignedById?: string | null;
  assignedByName: string;
  dueAt?: string | null;
  dedupeByOrderAndKind?: boolean;
}

async function findOpenOwnerTaskId(
  supabase: SupabaseClient,
  orderId: string,
  kind: OwnerActionKind,
): Promise<string | null> {
  const { data } = await supabase
    .from('staff_tasks')
    .select('id')
    .eq('order_id', orderId)
    .eq('kind', kind)
    .eq('status', 'open')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data?.id as string) || null;
}

async function updateExistingOwnerTask(
  supabase: SupabaseClient,
  existingId: string,
  message: string,
  ownerIds: string[],
  input: CreateOwnerActionTaskInput,
): Promise<string> {
  const { error } = await supabase
    .from('staff_tasks')
    .update({
      message,
      assigned_by_id: input.assignedById || null,
      assigned_by_name: input.assignedByName,
      assignee_ids: ownerIds,
      assignee_name: 'Owners',
      team: 'owners',
      seen_at: null,
      seen_by_name: null,
      ...(input.dueAt !== undefined ? { due_at: input.dueAt } : {}),
    })
    .eq('id', existingId);
  if (error) throw error;
  return existingId;
}

/**
 * Creates (or updates, when `dedupeByOrderAndKind` is true) a shared `staff_tasks`
 * row for the Owners team so discrete owner decisions surface immediately in
 * StaffTaskPopup, TasksNavBadge, MyTasksCard, and /dashboard/tasks.
 */
export async function createOwnerActionTask(
  supabase: SupabaseClient,
  input: CreateOwnerActionTaskInput,
): Promise<string | null> {
  const ownerIds = await ownerAccountIds(supabase);
  if (ownerIds.length === 0) return null;

  const message = String(input.message || '').trim().slice(0, 1000);
  if (!message) return null;

  if (input.dedupeByOrderAndKind && input.orderId) {
    const existingId = await findOpenOwnerTaskId(supabase, input.orderId, input.kind);
    if (existingId) {
      return updateExistingOwnerTask(supabase, existingId, message, ownerIds, input);
    }
  }

  const { data, error } = await supabase
    .from('staff_tasks')
    .insert({
      message,
      order_id: input.orderId || null,
      assignee_ids: ownerIds,
      assignee_name: 'Owners',
      assigned_by_id: input.assignedById || null,
      assigned_by_name: input.assignedByName,
      due_at: input.dueAt || null,
      kind: input.kind,
      team: 'owners',
      status: 'open',
    })
    .select('id')
    .single();

  if (error) {
    if (error.code === '23505' && input.dedupeByOrderAndKind && input.orderId) {
      const racedId = await findOpenOwnerTaskId(supabase, input.orderId, input.kind);
      if (racedId) {
        return updateExistingOwnerTask(supabase, racedId, message, ownerIds, input);
      }
    }
    throw error;
  }
  return (data?.id as string) || null;
}

/**
 * Marks open (or just-cancel-cleaned) owner action tasks on an order as Done.
 * Handles rows flipped to `cancelled` by `trg_order_cancel_cleanup` when `done_at IS NULL`.
 */
export async function completeOwnerOrderTasks(
  supabase: SupabaseClient,
  orderId: string,
  kinds: OwnerActionKind[],
  doneByName: string,
  doneNote?: string | null,
): Promise<void> {
  if (!orderId || kinds.length === 0) return;
  const now = new Date().toISOString();
  const { error } = await supabase
    .from('staff_tasks')
    .update({
      status: 'done',
      done_at: now,
      done_by_name: doneByName,
      done_note: doneNote ? String(doneNote).trim().slice(0, 500) : null,
      cancelled_at: null,
    })
    .eq('order_id', orderId)
    .in('kind', kinds)
    .in('status', ['open', 'cancelled'])
    .is('done_at', null);

  if (error) {
    console.error('completeOwnerOrderTasks failed:', error);
  }
}
