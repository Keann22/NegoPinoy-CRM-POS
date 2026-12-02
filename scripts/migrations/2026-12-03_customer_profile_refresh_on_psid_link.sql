-- Automatically flag customer_profiles.needs_refresh = true whenever a Messenger PSID
-- is newly linked or changed on public.customers, so newly linked chat history gets
-- folded into the customer's AI persona.

create or replace function public.mark_customer_profile_refresh_on_psid_link()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.psid is distinct from old.psid
     and new.psid is not null
     and trim(new.psid) <> '' then
    update public.customer_profiles
       set needs_refresh = true,
           needs_refresh_reason = 'psid_linked',
           needs_refresh_at = coalesce(needs_refresh_at, now())
     where customer_id = new.id
       and (psid is null or psid <> new.psid);
  end if;
  return new;
end;
$$;

do $$
begin
  if not exists (
    select 1
      from pg_trigger
     where tgname = 'trg_customer_profile_refresh_psid'
       and tgrelid = 'public.customers'::regclass
  ) then
    create trigger trg_customer_profile_refresh_psid
      after update of psid on public.customers
      for each row
      execute function public.mark_customer_profile_refresh_on_psid_link();
  end if;
end;
$$;

notify pgrst, 'reload schema';
