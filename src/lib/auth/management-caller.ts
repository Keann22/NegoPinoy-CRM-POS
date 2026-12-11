import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createClient as createSessionClient } from '@/lib/supabase/server';
import { isStaffUser } from '@/lib/auth/staff-roles';
import { isManagementUser } from '@/lib/services/purchase-summary-service';

export interface ManagementCaller {
  id: string;
  email: string;
  name: string;
}

/** Creates a server-side Supabase service-role client for privileged mutations. */
export function createServiceRoleClient(): SupabaseClient {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  );
}

/** Verifies the current session belongs to an Owner or Admin staff user. */
export async function getManagementCaller(): Promise<ManagementCaller | null> {
  const session = await createSessionClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user || !isStaffUser(user) || !isManagementUser(user)) return null;
  const meta: Record<string, unknown> = user.user_metadata || {};
  const email = user.email || '';
  const name = `${meta.first_name || ''} ${meta.last_name || ''}`.trim() || email || 'Owner';
  return { id: user.id, email, name };
}

/** Parses a JSON request body safely, returning null on malformed JSON. */
export async function parseJsonBody<T = Record<string, unknown>>(req: Request): Promise<T | null> {
  try {
    const data = await req.json();
    if (!data || typeof data !== 'object') return null;
    return data as T;
  } catch {
    return null;
  }
}
