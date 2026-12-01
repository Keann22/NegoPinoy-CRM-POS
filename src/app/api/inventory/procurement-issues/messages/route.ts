import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { fanOutStaffNotifications, resolveRecipientNames } from '@/lib/services/staff-message-service';

export async function POST(req: Request) {
  try {
    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
    );
    
    const { issueId, senderRole, senderName, message, skipBell } = await req.json();

    if (!issueId || !message || !senderRole) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const resolvedSenderName = senderName || (senderRole === 'sales' ? 'Sales' : 'Procurement');

    const { error } = await supabase
      .from('procurement_issue_messages')
      .insert({
        issue_id: issueId,
        sender_role: senderRole,
        sender_name: resolvedSenderName,
        message: message
      });

    if (error) throw error;

    if (!skipBell) {
      const { data: prior } = await supabase
        .from('procurement_issue_messages')
        .select('sender_name')
        .eq('issue_id', issueId);
      const rawNames = (prior || [])
        .map((r: any) => String(r.sender_name || '').trim())
        .filter((n) => n && n.toLowerCase() !== 'system');
      const recipientNames = resolveRecipientNames(rawNames, resolvedSenderName);
      if (recipientNames.length > 0) {
        await fanOutStaffNotifications(supabase, recipientNames, {
          senderName: resolvedSenderName,
          message,
          title: `${resolvedSenderName} replied in a procurement note`,
          link: '/dashboard',
        });
      }
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error('Error adding message:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
