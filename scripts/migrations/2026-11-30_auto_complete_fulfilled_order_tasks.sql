-- Auto-complete order-linked staff tasks when the order is booked/shipped/finished (owner, 2026-11-30).
-- Mirrors trg_zz_order_cancel_cleanup (which cancels tasks on Cancelled orders).
--
-- When an order transitions into a booked/shipped/finished status
-- ('For Pick-up', 'Shipped', 'Delivered', 'Completed', 'Payment Received (COD)', 'Returned'),
-- any open non-put-back task or order note on that order is fulfilled and automatically marked 'done'
-- by System so it clears from staff's open list and the owner's Tasks board without needing manual clicks.
--
-- Undo:
--   drop trigger if exists trg_zz_order_auto_complete_tasks on public.orders;
--   drop function if exists public.trg_order_auto_complete_tasks();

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
       and coalesce(kind, '') <> 'put_back';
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

drop trigger if exists trg_zz_order_auto_complete_tasks on public.orders;
create trigger trg_zz_order_auto_complete_tasks
  after update of status on public.orders
  for each row
  when (
    old.status is distinct from new.status
    and new.status in ('For Pick-up', 'Shipped', 'Delivered', 'Completed', 'Payment Received (COD)', 'Returned')
  )
  execute function public.trg_order_auto_complete_tasks();

-- One-time backfill: mark open non-put-back tasks on already-booked/shipped/finished orders as done.
update public.staff_tasks t
   set status = 'done',
       done_at = now(),
       done_by_name = 'System',
       done_note = 'Auto-completed: order is ' || o.status,
       seen_at = coalesce(t.seen_at, now()),
       seen_by_name = coalesce(t.seen_by_name, 'System'),
       owner_read_at = now()
  from public.orders o
 where o.id = t.order_id
   and t.status = 'open'
   and coalesce(t.kind, '') <> 'put_back'
   and o.status in ('For Pick-up', 'Shipped', 'Delivered', 'Completed', 'Payment Received (COD)', 'Returned');
