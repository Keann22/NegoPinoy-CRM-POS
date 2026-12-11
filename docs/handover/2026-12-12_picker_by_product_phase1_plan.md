# Picker: Find by Product, phase 1 (plan, 2026-12-12)

Status: **built 2026-12-12** (Claude) with the owner's answers at the bottom. Owners test it
first for a few days, then Jas and the helpers.
Replaces the larger "Pick Wave + By Product + Priority Queue" plan. That plan was
reviewed on 2026-12-12 and is too risky to build as one piece (see "Why smaller").

## Goal

Someone standing in front of a carton or shelf (owner, Jas, any helper) looks up the
product on their phone and sees which orders that piece can **finish right now**, in
the same order the shelf is shared out. One tap finishes the order and sends it on to
packing. This frees space in the warehouse and lets anyone help pick without knowing
what's in Tess's head.

## Why smaller

The big plan's riskiest part was picking **part** of an order that's still Processing
(`order_items.is_packed = true` on some lines) and leaving the piece somewhere. In
the code today:

- **Edit Order clears it.** `process_order_transaction` deletes every line and inserts it
  again without `is_packed` (`2026-12-09b_store_credit_followups.sql`). The shelf goes back
  up by a piece that's in a bag somewhere, and "Already picked" is lost, so the piece
  gets picked twice.
- **Merge and Split refuse** unpicked orders with only some lines packed
  (`order-merge-service.ts:201`, `2026-12-10d_split_order_status_os.sql:178`).
- **No place for the loose piece** while the rest of the order waits.

Phase 1 only allows taps that **finish** an order, so `is_packed` isn't used at all: the
order goes straight to Picked and the existing status trigger moves the shelf number.

## What staff see

Picker page, when no order is open: the Scan Order QR card stays on top, and under it
a new **Find by product** box (search by name, variant or SKU; main products list
their variants, as orders are always on the variant).

Picking a product shows:

- Photo (tap to enlarge), name and variant, the **3C / 4A** numbers, and two warnings
  when they apply: **delivery waiting on Receiving** and **reserved for a replacement**.
- **Finish now** (one tap finishes the order):
  - a Processing order whose only line is this product (any qty, not a set);
  - a Picked (with issue) order whose only open missing item is this product.
- **Ready, open in Picker**: other ready orders that need this product (more lines,
  a set, or other missing items too). **Open in Picker** opens the order exactly as if
  its QR was scanned.
- **Not ready yet** (collapsed, with a count), each with its reason: Lay-away · 45% paid
  (picked from 90%), On hold, Ship on Dec 20 (picked from Dec 17), Don't pick yet
  (waiting for sales), Pending Payment, Waiting for Stock.

Both ready lists are sorted **Send today** first (book by the 2 PM pickup), then **OK to
ship / Urgent**, then **paid**, then **oldest** (owner, 2026-12-12). Ready to Pick and the
Priority List keep their own shelf sharing (paid first, then oldest). Each row shows its
tags: Send today, OK to ship, Urgent, Paid / lay-away %, On hold (non-date hold), Not
printed. Orders are listed even when the shelf number is 0 (it's ~60% right on the floor);
the shelf line on top says what the system has, and the count on Finish fixes it.

**Holds that aren't a ship date** (ship with other orders, waiting for payment, customer
will add more) **stay pickable**, with an "On hold: …" tag: same as Ready to Pick, and the
warehouse packs it while it waits (owner, 2026-11-25 rule "pack it while waiting"). Only a
"ship on a date" hold (until 3 days before) and an unanswered "Don't pick yet" park it.

**Before typing:** the box lists the ~10 products that finish the most orders right now
(tap one), and above it **"Finished on a phone, form not printed yet"**.

## The Finish tap

1. **Qty check:** "Do you have all 3 pieces?" when the line needs more than 1. Fewer →
   Open in Picker (Found some + OS, as today).
2. **Shelf check** (same rules as the Picker's Found):
   - Shelf has enough → go on.
   - Shelf short and a delivery of it is waiting on Receiving → ask first: "Is this piece
     from a delivery not received yet?" Yes → stop: receive it on Receiving first
     (receipt-first). No → count.
   - Shelf short → **blind count** of the 3C shelf (pieces in hand included), using the
     existing count dialog and `savePickerShelfCount` (saves at once, 50+ asks again).
     The count covers the order → go on; doesn't → "Open in Picker to report OS".
3. **Replacement reservation:** blocked when the pieces are reserved for another order's
   replacement; owners can override with a reason (`logReservationOverride`), like today.
4. **Save, all in one database transaction** (new RPC, see Files):
   - Locks the order and checks nothing changed since the list loaded: same status, same
     lines **and qty** (`p_expected_qty`: the line qty, or the largest open missing count),
     same open missing items; for Picked (with issue) the report ids can't be empty and every
     open report on the order must be this product's (none order-level, none another product). Otherwise: "This order changed, refresh" and nothing
     is saved. Two phones tapping the same order: the second one gets this message.
   - Processing → status **Picked**.
   - Picked (with issue) → the product's open issue rows are set to **resolved** (never
     left open at qty 0: `shelf_order_targets` reads an open 0 as 1), then status
     **Picked**. Rows with `issue_type = 'direct'` are never touched.
   - `order_logs` row `Picked` (and `Issue Resolved` for a missing item); the note "Finished
     from phone (by product)" and `source: phone_by_product` are inside `snapshot_data`
     (order_logs has no notes column). My Activity already counts `Picked`. Order history and the cancel
     put-back task work as they do for any picked order.
   - The shelf number moves through the existing `trg_shelf_sync_orders` /
     `trg_shelf_sync_order_issues` triggers. No direct shelf write.
5. After saving: `syncUnit2AfterPick` (4A can't show more than the shelf), as the Picker does.
6. **Print:** the Packer works by scanning the form's QR. If the order was never printed,
   the success screen says **"Print the order form now"** (reuses `useReprintOrders`),
   and the Find by product box lists **"Finished on phone, not printed yet (N)"** until
   each is printed. This first print has no "Reprint" banner, and "Yes, it printed" sets
   `orders.is_printed = true` (clears it from the list). An order that was already printed:
   pull its form from the pile (the Picker's submit re-check catches a missed one).
7. Where the pieces go: with the printed form to the packing area, like any picked order
   (owner to confirm, question 3).

**The full Picker also checks before submitting.** `handleSubmitPicking`
(`usePickerData.ts:252`) re-reads the order's status first; if it changed since the order
was opened (finished on a phone), it stops with "This order was just picked on another
phone. Reload." This also stops two people submitting the same order today.

Who can tap Finish: inventory, owners, admins (checked on the server with
`staffRolesOf`). The lookup shows no supplier names or costs.

## Files

- **Shared rules (pure, tested):** `src/lib/inventory/pick-eligibility.ts`.
  Move `paidRatioOf`, `isOrderPaid`, `isEligibleOrder`, `MIN_LAYAWAY_PAID_RATIO` out of
  `ready-to-pick-service.ts` (it imports them back; behaviour unchanged) and add
  `classifyOrderForProduct()` → `finish_now` | `open_in_picker` | `not_ready` + reason.
  Lay-away uses `layawayItemsPaid` (insurance and SF don't count), as Ready to Pick does.
- **Lookup service:** `src/lib/services/inventory/picker-product-lookup-service.ts`.
  Product search (staff-safe columns only) and the order breakdown for one product:
  open orders with the product as a line **or as a set component** (`assembly_recipe`),
  parked with the exported `parkOrders` (ship later, pick skips), sorted with
  `coverageOrderCompare`, plus `getShelfForProducts`, `getProductsWithPendingDelivery`,
  `getReservations`, and Send today / OK to ship / Urgent tags. Queries only this
  product's lines, not the whole Priority List.
- **Database:** `scripts/migrations/2026-12-12_picker_finish_order.sql`: RPC
  `picker_finish_order(p_order_id, p_product_id, p_expected_status, p_expected_line_ids,
  p_expected_issue_ids, p_actor)`, `SECURITY DEFINER`, `SELECT ... FOR UPDATE` on the
  order, conditional updates (`WHERE status = p_expected_status`, `AND status = 'open'`)
  with row counts checked; raises a clear error when anything changed.
- **Finish service:** `src/lib/services/inventory/picker-finish-service.ts` (eligibility
  re-check: holds, skips, lay-away; shelf / delivery / reservation checks; RPC; Unit 2 sync).
- **API:** `GET /api/picker/product-orders` (`?q=` search, `?productId=` breakdown),
  `POST /api/picker/finish-order` (returns `needs_count`, `delivery_waiting`, `reserved`,
  `changed` or `done` + `needsPrint`).
- **UI:** `src/hooks/picker/usePickerByProduct.ts`,
  `src/components/dashboard/picker/picker-by-product-panel.tsx` (+ a row component),
  reusing `shelf-guard-dialog.tsx` / `os-shelf-check.tsx` for the count and
  `reserved-piece-dialog.tsx`. `src/app/dashboard/pick/page.tsx` (428 lines) shows the
  panel when no order is open; move the idle view out if it passes the 400-line check.
- **Picker submit re-check:** `src/hooks/picker/usePickerData.ts`.
- **Docs:** BUSINESS_WORKFLOW.md (picking section), PROGRESS.md.

## Tests

- `scripts/tests/picker-by-product-rules.test.ts`: 1-line Processing → finish; set line,
  2+ lines, qty more than in hand → open in Picker; Picked (with issue) last missing item →
  finish, other items missing too → open; lay-away 85% → not ready, lay-away with only the
  ₱28 insurance left → ready; ship later before / within 3 days; pick skip; On-Hold;
  Pending Payment; paid order listed before an older unpaid one; component of a set
  finds the set's orders.
- **Database tests on live orders, rolled back** (as the merge and split tests did):
  shelf drops by exactly the line qty on a Processing finish; Picked (with issue) finish
  lowers the shelf by the missing qty and leaves no open issue; a second call with the
  old expected status is refused and changes nothing; cancelling a phone-finished order
  makes the put-back task; Edit Order on it keeps the shelf right (status-based).
- Full Picker submit on an order finished on another phone is refused.
- `npm run typecheck`, `npm run check:lines`, `npm run build`.
- On an iPhone and a Huawei: search, count dialog, finish, print button.

## Rollout

The owners try it first for a few days. Check every "Finished from phone" log against the
orders and the shelf counts, then give it to Jas and the helpers.

## Not in phase 1 (and why)

- **Partial picks on Processing orders**: needs Edit Order, Merge and Split to keep the
  picked flag, and a fixed spot for loose picked pieces first.
- **Re-picking one of several missing items** on a Picked (with issue) order: safe
  (status-based shelf), so it's the first candidate for phase 2 if phase 1 is used.
- **Pick Wave dialog, cheat-sheet, priority-stamped forms, Priority Queue tab**: these
  overlap with Ready to Pick (still marked "temporary") and the Priority List's Print
  list. Decide what to keep before adding more lists. If forms get a stamp, stamp the
  reason and date (SEND TODAY · PAID · Dec 12), not a rank that changes by tomorrow,
  and never print a second copy without "replaces the earlier copy".

## Owner answers (2026-12-12)

1. **Order:** Send today first (2 PM pickup), then OK to ship / Urgent, then paid → oldest.
   Ready to Pick / Priority List shelf sharing unchanged.
2. **Who:** inventory staff, owners and admins (not sales).
3. **Pieces:** with the printed form to the packing area; print right away if never printed.
4. **Tess + helpers:** owners test first. Finishing an already-printed order: pull its slip
   from the pile; the Picker's submit re-check catches a missed one.
5. **~60% accurate** means physical stock vs the system number (the November 2,908/2,920
   check was the stored column vs the formula). So orders aren't hidden at shelf 0, and the
   blind 3C count stays on Finish.

## Built (2026-12-12)

- `src/lib/inventory/pick-eligibility.ts` (shared with Ready to Pick), tests in
  `scripts/tests/picker-by-product-rules.test.ts`.
- `scripts/migrations/2026-12-12_picker_finish_order.sql` (applied live; service role only).
  Tested on live orders in a rolled-back transaction: wrong qty refused; Processing finish
  drops the shelf once (42 → 36 for 6 pcs) and logs `Picked`; a second tap refused; deleting
  and re-inserting the line afterwards (Edit Order) leaves the shelf alone; cancelling puts the
  6 back and makes the put-back task; Picked (with issue) with no report ids refused, then
  finished (reports resolved, `Issue Resolved` logged).
- `picker-product-lookup-service.ts`, `picker-finish-service.ts`, `GET /api/picker/product-orders`,
  `POST /api/picker/finish-order`, `src/lib/auth/picker-caller.ts`.
- `picker-by-product-panel.tsx` (+ `-home`, `-order-row`), `usePickerByProduct.ts`, on the
  Picker page when no order is open; `useReprintOrders` `firstPrint`; `ShelfGuardDialog` `texts`.
- Picker submit (`usePickerData.ts`) only saves if the order's status is still what it was
  when opened.
- Not tapped on a live order in the app (Finish changes real orders): owners test first.
