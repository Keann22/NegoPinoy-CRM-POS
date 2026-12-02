import { createClient } from '@supabase/supabase-js';
import { createClient as createSessionClient } from '@/lib/supabase/server';
import { staffRolesOf } from '@/lib/auth/staff-roles';
import { editorFromUser, type Editor } from '@/lib/services/receipt-correction-service';

export const serviceSupabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

export type PddCaller = {
  editor: Editor;
  isManagement: boolean;
  isInventoryOrManagement: boolean;
};

export async function getPddCaller(): Promise<PddCaller | null> {
  const sessionClient = await createSessionClient();
  const { data: { user } } = await sessionClient.auth.getUser();
  if (!user) return null;
  const editor = editorFromUser(user);
  if (!editor) return null;
  const roles = staffRolesOf(user);
  const isManagement = roles.includes('owner') || roles.includes('admin');
  const isInventoryOrManagement = isManagement || roles.includes('inventory');
  return { editor: { ...editor, isManagement }, isManagement, isInventoryOrManagement };
}
