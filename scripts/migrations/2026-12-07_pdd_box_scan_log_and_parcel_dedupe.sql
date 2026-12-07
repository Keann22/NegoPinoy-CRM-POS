-- 2026-12-07: Scan-to-Unbox box scan log + duplicate China box cleanup.
--
-- 1) pdd_box_scan_log: every inner-box scan and outer-sticker read writes one row
--    (what the camera / OCR read, which box it matched, the outcome), so the next
--    "I scanned it and it didn't link" can be checked. Server (service role) only.
-- 2) Two PDD syncs running at once (Dec 7, 9:07 AM PHT) saved the same China box
--    twice on 3 POs (YT0734909796960, JT5555267838794, JT5555267838998), each copy
--    with its own uncounted line. Opened into a bag, the item would show twice.
--    Keep the oldest copy, delete the newer one (its lines go with it: ON DELETE
--    CASCADE), then a unique index stops it happening again.
--    Backup (local only): scripts/reports/2026-12-07-pdd-duplicate-parcels-backup.json

create table if not exists public.pdd_box_scan_log (
  id uuid primary key default gen_random_uuid(),
  package_id uuid references public.inbound_packages(id) on delete set null,
  scanned_code text,
  matched_code text,
  outcome text,
  source text,
  staff_name text,
  created_at timestamptz not null default now()
);
create index if not exists pdd_box_scan_log_package_idx on public.pdd_box_scan_log (package_id, created_at desc);
alter table public.pdd_box_scan_log enable row level security;

-- Only delete newer copies that were never counted, bagged or disputed.
with ranked as (
  select ip.id,
         row_number() over (
           partition by ip.po_id, lower(trim(ip.china_tracking_no))
           order by ip.created_at, ip.id
         ) as rn
  from public.inbound_parcels ip
  where ip.china_tracking_no is not null and ip.po_id is not null
)
delete from public.inbound_parcels p
using ranked r
where p.id = r.id
  and r.rn > 1
  and p.package_id is null
  and p.scanned_at is null
  and not exists (select 1 from public.pdd_dispute_claims c where c.parcel_id = p.id)
  and not exists (
    select 1 from public.inbound_parcel_items i
    where i.parcel_id = p.id
      and (coalesce(i.received_qty, 0) > 0 or coalesce(i.damaged_qty, 0) > 0
           or coalesce(i.wrong_item_qty, 0) > 0 or i.movement_id is not null)
  );

create unique index if not exists inbound_parcels_po_china_no_uniq
  on public.inbound_parcels (po_id, lower(trim(china_tracking_no)))
  where china_tracking_no is not null;
