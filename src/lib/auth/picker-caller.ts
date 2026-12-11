import { createClient as createSessionClient } from '@/lib/supabase/server';
import { staffRolesOf } from '@/lib/auth/staff-roles';
import { isManagementUser } from '@/lib/services/purchase-summary-service';

/** Roles that pick (owner, 2026-12-12: inventory staff, owners and admins; not sales). */
const PICKER_ROLES = ['owner', 'admin', 'inventory'];

export interface PickerCaller {
  name: string;
  isManagement: boolean;
}

/** The logged-in picker, from app_metadata roles (never user_metadata); null if not allowed. */
export async function getPickerCaller(): Promise<PickerCaller | null> {
  const sessionClient = await createSessionClient();
  const { data: { user } } = await sessionClient.auth.getUser();
  if (!user) return null;
  if (!staffRolesOf(user).some((r) => PICKER_ROLES.includes(r))) return null;
  const meta = (user.user_metadata || {}) as { first_name?: string; last_name?: string };
  return {
    name: `${meta.first_name || ''} ${meta.last_name || ''}`.trim() || user.email || 'Picker',
    isManagement: isManagementUser(user),
  };
}
