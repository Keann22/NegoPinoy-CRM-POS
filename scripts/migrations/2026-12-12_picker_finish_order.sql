-- Picker → Find by product: the Finish tap (owner, 2026-12-12).
-- Plan: docs/handover/2026-12-12_picker_by_product_phase1_plan.md
--
-- One tap finishes a whole order, in one transaction:
--   Processing order whose only line is this product      → status Picked
--   Picked (with issue) whose only missing item is it     → its reports resolved, status Picked
-- Nothing else is changed here: the shelf number moves through the existing triggers
-- (trg_shelf_sync_orders / trg_shelf_sync_order_issues), so there's no second deduction.
--
-- The caller says what it saw (status, line ids, qty, report ids). If anything differs now
-- (another phone, the full Picker, an edit by sales), the call fails and nothing is saved.
-- The app checks holds, lay-away %, the shelf count and replacement reservations before
-- calling; this function only guards the order itself.

create or replace function public.picker_finish_order(
  p_order_id uuid,
  p_product_id uuid,
  p_expected_status text,
  p_expected_line_ids uuid[],
  p_expected_qty integer,
  p_expected_issue_ids uuid[],
  p_actor text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order orders%rowtype;
  v_line record;
  v_line_ids uuid[];
  v_issue_ids uuid[];
  v_other_issues integer;
  v_missing integer;
  v_rows integer;
  v_product_name text;
  v_items jsonb;
begin
  select * into v_order from orders where id = p_order_id for update;
  if not found then
    raise exception 'ORDER_CHANGED: order not found';
  end if;
  if v_order.status is distinct from p_expected_status then
    raise exception 'ORDER_CHANGED: the order is now %', v_order.status;
  end if;

  select coalesce(nullif(trim(case when coalesce(p.variant_name, '') = '' or p.name ilike '%' || p.variant_name || '%'
                                   then p.name else p.name || ' - ' || p.variant_name end), ''), p.sku, 'Item')
    into v_product_name from products p where p.id = p_product_id;

  if p_expected_status = 'Processing' then
    select array_agg(id order by id) into v_line_ids from order_items where order_id = p_order_id;
    if coalesce(array_length(v_line_ids, 1), 0) <> 1
       or v_line_ids is distinct from (select array_agg(x order by x) from unnest(p_expected_line_ids) x) then
      raise exception 'ORDER_CHANGED: the order''s items changed';
    end if;
    select oi.id, oi.product_id, coalesce(oi.quantity, 0) as qty, coalesce(oi.is_packed, false) as packed,
           (jsonb_typeof(p.assembly_recipe) = 'array' and jsonb_array_length(p.assembly_recipe) > 0) as is_set
      into v_line
      from order_items oi left join products p on p.id = oi.product_id
     where oi.id = v_line_ids[1];
    if v_line.product_id is distinct from p_product_id or v_line.qty <> p_expected_qty
       or v_line.packed or coalesce(v_line.is_set, false) then
      raise exception 'ORDER_CHANGED: the item or quantity changed';
    end if;
    if exists (select 1 from order_issues where order_id = p_order_id and status = 'open') then
      raise exception 'ORDER_CHANGED: the order has an open issue';
    end if;

  elsif p_expected_status = 'Picked (with issue)' then
    if coalesce(array_length(p_expected_issue_ids, 1), 0) = 0 then
      raise exception 'ORDER_CHANGED: no missing item to finish';
    end if;
    select count(*) into v_other_issues
      from order_issues
     where order_id = p_order_id and status = 'open'
       and (product_id is null or product_id <> p_product_id or issue_type is distinct from 'order');
    if v_other_issues > 0 then
      raise exception 'ORDER_CHANGED: other items are still missing';
    end if;
    select array_agg(id order by id), max(coalesce(nullif(out_of_stock_qty, 0), 1))
      into v_issue_ids, v_missing
      from order_issues
     where order_id = p_order_id and status = 'open' and product_id = p_product_id;
    if v_issue_ids is distinct from (select array_agg(x order by x) from unnest(p_expected_issue_ids) x)
       or v_missing is distinct from p_expected_qty then
      raise exception 'ORDER_CHANGED: the missing items changed';
    end if;

    update order_issues set status = 'resolved', updated_at = now()
     where id = any(v_issue_ids) and status = 'open';
    get diagnostics v_rows = row_count;
    if v_rows <> array_length(v_issue_ids, 1) then
      raise exception 'ORDER_CHANGED: the missing items changed';
    end if;
    insert into order_logs (order_id, status, user_name, snapshot_data)
      values (p_order_id, 'Issue Resolved', coalesce(p_actor, 'Picker'),
              jsonb_build_object('productName', v_product_name, 'source', 'phone_by_product',
                                 'note', 'Finished from phone (by product)'));
  else
    raise exception 'ORDER_CHANGED: % orders can''t be finished from here', p_expected_status;
  end if;

  update orders set status = 'Picked' where id = p_order_id and status = p_expected_status;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'ORDER_CHANGED: the order changed';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'product_id', product_id, 'product_name', product_name,
                                               'quantity', quantity) order by id), '[]'::jsonb)
    into v_items from order_items where order_id = p_order_id;
  insert into order_logs (order_id, status, user_name, snapshot_data)
    values (p_order_id, 'Picked', coalesce(p_actor, 'Picker'),
            jsonb_build_object('items', v_items, 'source', 'phone_by_product',
                               'note', 'Finished from phone (by product)',
                               'product_id', p_product_id, 'productName', v_product_name,
                               'qty', p_expected_qty, 'from_status', p_expected_status));

  return jsonb_build_object('status', 'Picked', 'is_printed', coalesce(v_order.is_printed, false));
end;
$$;

revoke all on function public.picker_finish_order(uuid, uuid, text, uuid[], integer, uuid[], text) from public, anon, authenticated;
grant execute on function public.picker_finish_order(uuid, uuid, text, uuid[], integer, uuid[], text) to service_role;
