import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { parseJsonBody } from '@/lib/auth/management-caller';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';
import { ownerNames, people } from '@/lib/services/staff-tasks/task-people';
import {
  deleteUserNotification,
  listUserNotifications,
  markAllUserNotificationsRead,
  parseCategory,
  parseDateRange,
  parseReadFilter,
  resolveNotificationOrderId,
  updateNotificationReadState,
} from '@/lib/services/notifications/notification-query-service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

async function getAuthorizedCaller() {
  const caller = await getTaskCaller();
  if (!caller || !caller.name) return { caller: null, forbidden: false };
  // Block non-management staff from reading/mutating owner notifications via self-edited name.
  if (!caller.isManagement) {
    const owners = await ownerNames(supabase);
    const lower = caller.name.trim().toLowerCase();
    if (owners.some((n) => n.trim().toLowerCase() === lower)) {
      return { caller: null, forbidden: true };
    }
  }
  return { caller, forbidden: false };
}

export async function GET(req: Request) {
  try {
    const { caller, forbidden } = await getAuthorizedCaller();
    if (forbidden) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { searchParams } = new URL(req.url);
    const page = Number(searchParams.get('page') || 1);
    const pageSize = Number(searchParams.get('pageSize') || 30);
    const readFilter = parseReadFilter(searchParams.get('readFilter'));
    const category = parseCategory(searchParams.get('category'));
    const dateRange = parseDateRange(searchParams.get('dateRange'));
    const search = searchParams.get('search') || '';

    const data = await listUserNotifications(supabase, caller.name, {
      page,
      pageSize,
      readFilter,
      category,
      dateRange,
      search,
    });
    return NextResponse.json(data);
  } catch (e) {
    console.error('GET /api/notifications error:', e);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to load notifications' },
      { status: 500 },
    );
  }
}

export async function PATCH(req: Request) {
  try {
    const { caller, forbidden } = await getAuthorizedCaller();
    if (forbidden) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await parseJsonBody(req);
    if (!body) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });

    const action = String(body.action || '');
    if (action === 'mark_all_read') {
      await markAllUserNotificationsRead(supabase, caller.name);
      return NextResponse.json({ ok: true });
    }
    if (action === 'mark_read' || action === 'mark_unread') {
      const id = String(body.id || '').trim();
      if (!id) return NextResponse.json({ error: 'Missing notification id' }, { status: 400 });
      await updateNotificationReadState(supabase, caller.name, id, action === 'mark_read');
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  } catch (e) {
    console.error('PATCH /api/notifications error:', e);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to update notification' },
      { status: 500 },
    );
  }
}

export async function DELETE(req: Request) {
  try {
    const { caller, forbidden } = await getAuthorizedCaller();
    if (forbidden) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { searchParams } = new URL(req.url);
    const id = String(searchParams.get('id') || '').trim();
    if (!id) return NextResponse.json({ error: 'Missing notification id' }, { status: 400 });

    await deleteUserNotification(supabase, caller.name, id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error('DELETE /api/notifications error:', e);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to delete notification' },
      { status: 500 },
    );
  }
}

export async function POST(req: Request) {
  try {
    const { caller, forbidden } = await getAuthorizedCaller();
    if (forbidden) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    if (!caller) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await parseJsonBody(req);
    if (!body) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });

    if (body.action !== 'promote_to_task') {
      return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
    }

    const notificationId = String(body.notificationId || '').trim();
    if (!notificationId) {
      return NextResponse.json({ error: 'Missing notificationId' }, { status: 400 });
    }

    const { data: notif, error: notifErr } = await supabase
      .from('notifications')
      .select('id, title, message, link, sales_person_name')
      .eq('id', notificationId)
      .eq('sales_person_name', caller.name)
      .maybeSingle();

    if (notifErr) throw notifErr;
    if (!notif) {
      return NextResponse.json({ error: 'Notification not found' }, { status: 404 });
    }

    const { data: existingTask } = await supabase
      .from('staff_tasks')
      .select('id')
      .eq('source_notification_id', notif.id)
      .eq('assigned_by_id', caller.id)
      .eq('status', 'open')
      .limit(1)
      .maybeSingle();

    if (existingTask?.id) {
      await updateNotificationReadState(supabase, caller.name, notif.id, true);
      return NextResponse.json({ ok: true, taskId: existingTask.id, alreadyExists: true });
    }

    const allPeople = await people(supabase);
    const person = allPeople.find((p) => p.ids.includes(caller.id));
    const assigneeIds = person?.ids.length ? person.ids : [caller.id];
    const assigneeName = person?.name || caller.name;

    const now = new Date().toISOString();
    const orderId = await resolveNotificationOrderId(supabase, notif);
    const linkSuffix = !orderId && notif.link && notif.link !== '/dashboard' ? `\nPage: ${notif.link}` : '';
    const taskMessage = `${notif.title}: ${notif.message}${linkSuffix}`.slice(0, 1000);

    const { data: taskRow, error: taskErr } = await supabase
      .from('staff_tasks')
      .insert({
        message: taskMessage,
        order_id: orderId,
        source_notification_id: notif.id,
        assignee_ids: assigneeIds,
        assignee_name: assigneeName,
        assigned_by_id: caller.id,
        assigned_by_name: caller.name,
        seen_at: now,
        seen_by_name: caller.name,
        status: 'open',
      })
      .select('id')
      .single();

    if (taskErr) {
      if (taskErr.code === '23505') {
        const { data: raced } = await supabase
          .from('staff_tasks')
          .select('id')
          .eq('source_notification_id', notif.id)
          .eq('assigned_by_id', caller.id)
          .eq('status', 'open')
          .limit(1)
          .maybeSingle();
        if (raced?.id) {
          await updateNotificationReadState(supabase, caller.name, notif.id, true);
          return NextResponse.json({ ok: true, taskId: raced.id, alreadyExists: true });
        }
      }
      throw taskErr;
    }

    await updateNotificationReadState(supabase, caller.name, notif.id, true);
    return NextResponse.json({ ok: true, taskId: taskRow.id });
  } catch (e) {
    console.error('POST /api/notifications error:', e);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to create task' },
      { status: 500 },
    );
  }
}
