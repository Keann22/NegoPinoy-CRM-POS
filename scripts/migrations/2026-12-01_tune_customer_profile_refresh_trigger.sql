-- Narrow the orders trigger so routine fulfillment steps (Pending -> Picked -> Packed -> Shipped)
-- do not endlessly flag customer_profiles.needs_refresh = true.
-- Only flag on:
--   1. New order (INSERT)
--   2. Amount/balance change (total_amount or balance_due)
--   3. Meaningful status transitions: Cancelled/Returned (in or out), or
--      Completed/Shipped on Lay-away/Installment orders (clears overdue follow-up).

create or replace function public.mark_customer_profile_refresh_on_order()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_should_flag boolean := false;
begin
  if new.customer_id is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    v_should_flag := true;
  elsif tg_op = 'UPDATE' then
    v_should_flag :=
      (new.total_amount is distinct from old.total_amount)
      or (new.balance_due is distinct from old.balance_due)
      or (
        new.status is distinct from old.status
        and (
          new.status in ('Cancelled', 'Returned')
          or old.status in ('Cancelled', 'Returned')
          or (
            new.status in ('Completed', 'Shipped')
            and coalesce(new.payment_method, '') in ('Lay-away', 'Installment')
          )
        )
      );
  end if;

  if v_should_flag then
    update public.customer_profiles
       set needs_refresh = true,
           needs_refresh_reason = 'order_changed',
           needs_refresh_at = coalesce(needs_refresh_at, now())
     where customer_id = new.customer_id
       and needs_refresh = false;
  end if;

  return new;
end;
$$;

notify pgrst, 'reload schema';
