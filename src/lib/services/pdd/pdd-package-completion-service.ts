import type { SupabaseClient } from '@supabase/supabase-js';
import type { Editor } from '@/lib/services/receipt-correction-service';
import {
  fanOutStaffNotifications,
  getAdminAndInventoryLeadNames,
  resolveRecipientNames,
} from '@/lib/services/staff-message-service';

export async function completePackageUnbox(
  supabase: SupabaseClient,
  input: { packageId: string; notes?: string | null },
  editor: Editor
) {
  const { data, error } = await supabase.rpc('complete_package_unbox', {
    p_package_id: input.packageId,
    p_staff_name: editor.name,
    p_notes: input.notes || null,
  });
  if (error) throw error;

  const result = data as {
    package_id: string;
    status: string;
    missing_parcels_count: number;
    short_lines_count?: number;
    created_claim_ids: string[];
  };
  if ((result.created_claim_ids || []).length > 0) {
    const recipients = resolveRecipientNames(await getAdminAndInventoryLeadNames(supabase), editor.name);
    if (recipients.length > 0) {
      await fanOutStaffNotifications(supabase, recipients, {
        senderName: editor.name,
        title: 'Online Unbox Discrepancy Flagged',
        message: result.missing_parcels_count > 0
          ? `${result.missing_parcels_count} parcel(s) missing from bag — 7-day Refund Guard claim opened.`
          : 'Unbox completed with shortage/damage — check Refund Guard.',
        link: '/dashboard/inventory/pdd-disputes',
      }).catch((e) => console.error('Unbox notification failed:', e));
    }
  }
  return result;
}

export async function transferPackage4aTo3c(
  supabase: SupabaseClient,
  packageId: string,
  editor: Editor
) {
  const { data, error } = await supabase.rpc('transfer_package_4a_to_3c', {
    p_package_id: packageId,
    p_staff_name: editor.name,
  });
  if (error) throw error;
  return data as { package_id: string; transfer_id: string | null; total_pieces: number; item_count: number };
}
