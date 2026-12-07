-- 2026-12-07: 12-digit 98… numbers are the consolidator's number, not China boxes (owner).
-- affd423 (same morning) filed every 98… number as a China box, so the 10:16-10:17 AM sync
-- added a second "box" with the consolidator number to 7 POs (980332297729 on 3 POs,
-- 985814233258 on 2, 982986590768, 988500532454). Each PO already has its real box,
-- and these copies have no lines: delete them. Two older parcels (Dec 2) carry a
-- consolidator number as their box #: keep the parcel and its lines, clear the number.
-- The app now treats 12-digit 98… as a bag-type number (like the J&T 91… number);
-- 13-14 digit 98… stay China boxes (they are printed among the boxes on the J&T sticker).
-- Backup (local only): scripts/reports/2026-12-07-consolidator-98-parcels-backup.json

delete from public.inbound_parcels p
where p.china_tracking_no ~ '^98[0-9]{10}$'
  and p.package_id is null
  and p.scanned_at is null
  and not exists (select 1 from public.inbound_parcel_items i where i.parcel_id = p.id)
  and not exists (select 1 from public.pdd_dispute_claims c where c.parcel_id = p.id)
  and exists (
    select 1 from public.inbound_parcels o
    where o.po_id = p.po_id and o.id <> p.id and o.china_tracking_no is not null
  );

update public.inbound_parcels
set china_tracking_no = null, updated_at = now()
where china_tracking_no ~ '^98[0-9]{10}$';
