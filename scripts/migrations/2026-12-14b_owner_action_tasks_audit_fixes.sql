-- Build-audit fixes (2026-12-14):
-- 1) Exempt owner_cancel_request / owner_refund / owner_action from order-status auto-complete & cancel-cleanup triggers
--    (preserves pending payments behavior from 2026-11-28_cancel_keeps_pending_payments.sql).
-- 2) Add atomic partial unique index for open owner action tasks per (order_id, kind).
-- 3) Add source_notification_id + partial unique index for notification-to-task deduplication.

create or replace function public.trg_order_auto_complete_tasks()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  begin
    update public.staff_tasks
       set status = 'done',
           done_at = now(),
           done_by_name = 'System',
           done_note = 'Auto-completed: order is ' || new.status,
           seen_at = coalesce(seen_at, now()),
           seen_by_name = coalesce(seen_by_name, 'System'),
           owner_read_at = now()
     where order_id = new.id
       and status = 'open'
       and coalesce(kind, '') not in ('put_back', 'owner_cancel_request', 'owner_refund', 'owner_action');
  exception when others then
    begin
      insert into public.shelf_stock_errors (order_id, context, message)
      values (new.id, 'auto_complete_tasks', SQLERRM);
    exception when others then null;
    end;
  end;
  return null;
end;
$function$;

create or replace function public.trg_order_cancel_cleanup()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_src record;
  v_new_expected integer;
begin
  begin
    -- 1) Close open non-put-back/non-owner-action tasks and order notes on this order.
    update public.staff_tasks
       set status = 'cancelled',
           cancelled_at = now()
     where order_id = new.id
       and status = 'open'
       and coalesce(kind, '') not in ('put_back', 'owner_cancel_request', 'owner_refund', 'owner_action');

    -- 2) Close open order change alerts.
    update public.order_change_alerts
       set handled_at = now(),
           handled_by = 'System',
           handled_how = 'closed'
     where order_id = new.id
       and handled_at is null;

    -- 3) Resolve open pick skips.
    update public.order_pick_skips
       set resolved_at = now(),
           resolved_by_name = 'System',
           resolution = 'cancelled'
     where order_id = new.id
       and resolved_at is null;

    -- 4) Resolve open order issues.
    update public.order_issues
       set status = 'resolved'
     where order_id = new.id
       and status = 'open';

    -- 5) Reset stale is_packed flags on cancelled order items.
    update public.order_items
       set is_packed = false
     where order_id = new.id
       and is_packed = true;

    -- 6) Clear stale hold text on the cancelled order row.
    if coalesce(new.not_for_shipping_reason, '') <> '' then
      update public.orders
         set not_for_shipping_reason = null
       where id = new.id;
    end if;

    -- 7) Remove bus shipping waiting request if any.
    delete from public.bus_ship_requests
     where order_id = new.id;

    -- 8) Clean up STAFF_DRAFT procurement sources linked to this cancelled order.
    for v_src in
      select s.id as src_id, s.purchase_order_item_id, s.quantity
      from public.procurement_request_sources s
      join public.purchase_order_items poi on poi.id = s.purchase_order_item_id
      join public.purchase_orders po on po.id = poi.po_id
      where s.order_id = new.id
        and po.notes = 'STAFF_DRAFT'
        and po.status = 'pending_receipt'
    loop
      delete from public.procurement_request_sources where id = v_src.src_id;

      update public.purchase_order_items
         set expected_qty = expected_qty - v_src.quantity
       where id = v_src.purchase_order_item_id
       returning expected_qty into v_new_expected;

      if found and coalesce(v_new_expected, 0) <= 0 then
        delete from public.purchase_order_items where id = v_src.purchase_order_item_id;
      end if;
    end loop;

    -- (Pending payments are left for the owners to verify against the GCash statement.)

  exception when others then
    begin
      insert into public.shelf_stock_errors (order_id, context, message)
      values (new.id, 'cancel_cleanup', SQLERRM);
    exception when others then null;
    end;
  end;
  return null;
end;
$function$;

with ranked as (
  select id,
         row_number() over (partition by order_id, kind order by created_at desc, id desc) as rn
    from public.staff_tasks
   where order_id is not null
     and status = 'open'
     and kind in ('owner_cancel_request', 'owner_refund', 'owner_action')
)
update public.staff_tasks t
   set status = 'cancelled', cancelled_at = now()
  from ranked r
 where t.id = r.id and r.rn > 1;

create unique index if not exists staff_tasks_open_owner_action_idx
  on public.staff_tasks (order_id, kind)
  where order_id is not null
    and status = 'open'
    and kind in ('owner_cancel_request', 'owner_refund', 'owner_action');

alter table public.staff_tasks
  add column if not exists source_notification_id uuid;

create unique index if not exists staff_tasks_open_source_notif_idx
  on public.staff_tasks (source_notification_id, assigned_by_id)
  where source_notification_id is not null
    and status = 'open';

notify pgrst, 'reload schema';
