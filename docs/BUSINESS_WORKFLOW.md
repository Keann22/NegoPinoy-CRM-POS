# How NegoPinoy actually works

Read this before designing or changing any feature. Build around how the team
really works, not around how an ideal warehouse would work. If a request
conflicts with something here, ask before building.

Keep this file current: when the owner explains a workflow, add it here.

## Our customers (owner confirmed, 2026-11-01)

- **Nanay / misis** buying appliances and gamit for the home.
- **Small negosyo**: sari-sari stores, eateries, home bakers.
- **OFWs** buying for their family back home.
- They order through **Facebook / Messenger**, often **COD**, and many pay by
  **hulugan (lay-away)**.

## People and roles

- **Owners (husband and wife, Admin accounts)** do the buying themselves and run
  the business. They are tired after a buying trip, so anything they must do
  after buying has to take seconds, not minutes. Recording purchases has
  historically been skipped for this reason.
- **Jas** handles receiving and is one of the price managers (selling prices).
  Jas does not get supplier or cost information.
- **Warehouse staff** help Jas unpack and count, and also pick and pack orders.

## Confidential: suppliers and costs

- Supplier identities and purchase costs are **owner/admin only**.
- Staff, including Jas, must never see supplier names, unit costs, totals, or
  receipt photos. Group things "by purchase" for staff if needed, never by a
  named supplier.
- Do not store receipt photos anywhere staff can open them (no public bucket
  URLs on staff screens).

## Purchasing

Where we buy:

1. **Divisoria (in person)**: the most common. The owners buy, then bring the
   goods to the warehouse themselves. By the time staff start counting, the
   buying is already finished.
2. **Pinduoduo and Shopee (online)**: tracked as online orders with shipment
   stages on purchase orders (in-transit chip).

Receipts:

- Divisoria receipts often have **no supplier name** on them.
- Sometimes there is **no receipt at all**; then the purchase has to be encoded
  by hand.
- Receipt lines are often cryptic abbreviations.

## Lay-away and Need to Buy (owner, 2026-11-04)

- A lay-away still being paid off is **not** bought for: it uses stock on the
  shelf but never goes on the Procurement Sheet's Need to Buy.
- Once the customer has **paid for the items**, it goes on Need to Buy like any
  other order (and is marked paid, so it is listed first). **Insurance and
  shipping fee don't count**: a lay-away with only the ₱28 insurance left is
  paid for (found 2026-11-04, #924BB26 rice cooker missing from the sheet).

## Receiving and counting

- Staff count **only after everything has arrived** and the unpacking is done,
  not item by item as goods come in.
- They write counts **on paper** first, then encode them in the app afterwards.
- **Counting mistakes are common.** Any design must assume the first count can
  be wrong and give a way to catch it.
- If staff can see the expected (bought) quantity, they tend to copy it, so the
  count stops being a real check.
- **Pinduoduo 2-Stage Scan-to-Unbox (2026-12-03):** When unboxing a J&T/PH consolidated
  bag at 4A (`UNIT2`), scan the **outer PH bag barcode** first, then scan each **inner
  China box barcode** inside (`Scan Inner China Box`). Matched boxes highlight and mark
  `Scanned ✓`; unlinked boxes matching another open PO auto-bind into the bag; if a box's
  China tracking # is unrecognized, the unboxer searches the product/variant directly and
  the system **auto-matches** in order: (1) an open/short item already in the same bag
  (split box — closes false shortage claims), (2) an open `china_import` PO for that same
  product, or (3) direct entry into `4A` inventory (all flowing into the `4A → 3C` bag
  handoff; or log as an **Extra / Unlinked Box** with no stock added if unknown).
- **PDD Sync v2 — 24-Stage Status, Product Link Learning & Price Review (2026-12-05):**
  Browsing Pinduoduo with `extensions/pdd-sync/` passively advances matched POs forward
  across all 24 `china_import` stages (never backwards) and flags cancelled/refunded
  orders. It also memorizes `PDD goods_id + sku_id → CRM product` in `pdd_product_links`,
  converts RMB (`¥`) to PHP (`₱`) using the owner-editable `cny_to_php_rate` (default `8.20`),
  auto-fills `₱0` prices, and queues price differences or brand-new unmapped PDD products
  for owner review on `/dashboard/inventory/pdd-prices` (never overwriting non-zero
  Procurement Sheet prices without approval).
- **Missed / Unencoded PDD Order Alerts (2026-12-05):** Any non-cancelled PDD order
  captured by PDD Sync with no matching PO in the CRM is queued under `kind = 'missing_order'`,
  surfaces in **Owner To-Do** (`Encode missed Pinduoduo orders`), sends an owner-only
  Notification Bell alert, and shows an alert banner in the Chrome extension popup. Owners
  can either **Encode PO into CRM** in 1 tap (auto-creating `purchase_orders`,
  `purchase_order_items`, tracking stages, and `inbound_parcels`) or dismiss personal
  orders permanently (`Personal / Ignore`).
  **Review fixes (2026-12-05, before the first sync):**
  - **Already encoded? Link it.** Most PDD POs were encoded without the PDD order #, so a
    "missed" order is often an open PO already. The card lists open Pinduoduo POs with no
    order # (for the memorized product, or near the qty / price) with **Link to this PO**:
    it puts the order # on that PO (tracking syncs from then on) instead of making a second
    PO for the same goods. Encode only when none of them is this order.
  - **Only recent orders alert.** PDD Sync sends no order or delivery date, so the age comes
    from the order # (it starts with the order date, YYMMDD). Orders placed **more than 30
    days ago** never raise a new alert (owner: "skip orders delivered more than 7 days ago";
    shipments take about 2-3 weeks). Without this the first sync would flag every old order.
  - **Cancelled on PDD closes the alert**; a **refunded** order still alerts (we keep the item).
  - **An order with a 2nd item:** encoding it adds the item to the order's PO, never a
    second PO, and a PO for the order closes only the alerts it covers.
  **Review fixes (same day, before the first sync):**
  - **A PH waybill doesn't mean J&T has it.** The consolidator gives the J&T 91… number
    when it bags the boxes in China, so it only proves "Dispatched from warehouse"
    (24 POs at China/PH customs or the port already had one and would have jumped to
    "Received by J&T", never to come back).
  - **签收 / 派送 in China isn't our delivery.** The China courier signs and "delivers"
    to the consolidator warehouse ("集运仓已签收"). Those words count as Delivered /
    Out for delivery only on a Philippine event (J&T, Pasig, Manila...), or J&T's English
    "parcel has been delivered". Delivered starts the 7-day Refund Guard clock.
  - **A refund isn't a cancellation.** PDD settles disputes with a (partial) refund while
    we keep the item, so a refunded order keeps tracking (one note on the PO). Only
    cancelled / closed orders stop. Each warning note is written once, not every sync.
    Cancelled or refunded orders don't change prices.

- **Shopee Sync & Direct-to-3C Unbox (2026-12-05):**
  - **Combined Chrome Extension (`extensions/pdd-sync/` v2.0.0 — "NegoPinoy PDD & Shopee Sync"):** Passively reads Shopee PH v4 order & tracking JSON (`fetch`/`XHR`) while you browse `shopee.ph/user/purchase` (zero automated clicks/polling). Captures `order_sn`, `item_id`, `model_id`, PHP unit/total prices (`1/100000` PHP), PH courier waybills (`SPEPH...`, J&T, Flash, NinjaVan), `ctime`, and delivery/cancel/return-refund status.
  - **7-Stage Local Status Sync & PHP Price Check (`src/lib/shopee-status-mapper.ts`, `shopee-extension-sync-service.ts`, `shopee-price-match-service.ts`):** Updates `tracking_route = 'local'` POs forward-only across `ordered → packed → shipped_by_seller → in_transit → arrived_hub → out_for_delivery → delivered`. Compares PHP prices directly (no FX rate) against the PO item and `Shopee` supplier price, auto-learning `(Shopee, item_id, model_id) → product_id` in `pdd_product_links` and flagging mismatches/unmatched items/missed orders (>30 days skipped) on `/dashboard/inventory/pdd-prices`.
  - **Direct to 3C (`UNIT1`) — no 4A handoff (owner, 2026-12-05):** Shopee packages deliver straight to the 3C warehouse (`UNIT1`), so `lookup_or_start_package_unbox` and `syncCapturedShopeeOrders` assign `platform = 'Shopee'` + `warehouse_id = UNIT1` (never overwritten by the 4A picker) and `complete_package_unbox` leaves `handoff_status = 'none'`. Shared dashboard pages (`/dashboard/inventory/pdd-{unbox,prices,disputes,aging}`) provide an **All / PDD / Shopee** filter and English Shopee dispute packets.
- **Outer Bag Sticker OCR Auto-Link & `98...` China Post Fix (2026-12-07):** Snapping the outer J&T consolidated sticker via **Snap Outer Sticker & Load Contents** (`pdd-bag-sticker-ocr-service.ts`) saves the outer proof photo, reads the printed China tracking #s via Google Vision OCR (Tesseract fallback), and pre-links matching open POs into the bag before cutting it open (keeping `scanned_at = null` until physical inner-box scan). 13-14 digit `98…` (China Post) is classified as `china_express`; 12-digit `98…` is the consolidator's number (see below).
- **Bag shows nothing / box "not linked" (owner report, 2026-12-07; fixed same day).**
  Bag J&T 910664264646 opened empty and a known box scanned as "not linked". Why:
  - **Pinduoduo often never shows the J&T 91… bag number**, only the consolidator's number,
    so the bag isn't known until its boxes are linked (the bag that "worked before",
    910661361587, had its 91… number typed on the POs).
  - **The sticker scan linked nothing:** OCR drops the "|" between the printed box numbers
    and glues them together. It now looks for every box number we know inside the text
    (one misread character allowed when only one box fits), links those, and lists the
    printed numbers no order has yet, each with a **Link** button.
  - **The phone camera misreads long barcodes** (an extra, missing or wrong digit), and the
    match was exact. A box scan that matches nothing is now matched to a known box when it
    is the only one that fits (the scan contains it, or one character differs); the banner
    says "Read as X → matched box Y". Every box scan and sticker read is saved in
    `pdd_box_scan_log` (what was read, what it matched) so a "didn't link" can be checked.
  - **Only 3 of the 9 boxes were in the system:** the other orders were never opened in
    Pinduoduo with PDD Sync on. An unknown box now shows **Likely orders** (open Pinduoduo
    orders with no box # yet, oldest first; staff see items only): tap **This box** and the
    number is saved for the next scan and sync. Owners: PDD Aging → **Box # Missing** lists
    those orders with Copy order # / Open in PDD; open them in Pinduoduo with the extension
    on, then Sync Now.
  - Two syncs at once had saved the same China box twice on 3 POs (the item would show
    twice in a bag): merged, and a box can now be saved only once per PO.
  - **Bags from the PDD consolidation pages (extension v2.2.1, 2026-12-07).** When Pinduoduo shows
    a J&T bag with its boxes and orders, PDD Sync files those boxes into that bag and moves the
    orders' stage forward together. A bag is only a place with exactly **one** PH number: a page
    listing several bags, or a consolidator 98… number, is never one bag (the first build merged
    a whole order page into one bag). An order already showing a J&T number keeps it. A box in a
    bag that was already opened is never moved by a sync. Only the J&T number is written onto an
    order, never a box number from the bag list (it can be another order's box).
  - **Linking a 2nd or 3rd box to an order adds a new box** (it used to take over box #1, even out
    of the bag it was really in). **Likely orders** lists orders whose known box shares a long
    start with the scanned one first ("Batch prefix", e.g. 98407544…; same courier batch, a hint
    only), then orders already partly received ("Split waiting"), then orders with no box # yet.
  - **"Autofill stopped" (owner, 2026-12-07 afternoon): it never depended on the code.** A bag
    fills itself on the outer scan only when its J&T 91… number is already on the orders. The
    bag that worked (910661361587, Dec 3) had it on 5 POs; none of the 7 bags opened on Dec 7
    had their 91… number anywhere in the system (Pinduoduo didn't show it). For those, the
    **sticker photo** is the autofill: it reads the printed box numbers (it would have loaded 5
    of 9 boxes on 910664264646). But the bag screen had two buttons, a plain "Snap Outer
    Waybill Photo" and a separate "Read Sticker"; the plain one was used and only saved the
    picture. Now Pinduoduo bags have one button, **Snap Outer Sticker (Load Boxes)**, which
    saves the photo and loads the boxes. Box numbers typed or scanned in Link are saved
    upper-case (the camera read "Yt724522126169" for YT0724522126169; corrected).
  - **"A box scan takes long" (owner, 2026-12-07).** The database answers in ~40 ms; the wait was
    three server calls in a row (scan, reload the bag, reload the bag list) with nothing on screen.
    Now the screen says "Read <number> · checking box…" with a spinner the moment the camera reads
    it, the result shows after the first call, the hidden bag list isn't reloaded, and the scan
    button waits ("Please wait…") so a box isn't scanned twice. The camera uses the phone's own
    barcode reader where the browser has one (Android Chrome), a wider scan box for long labels,
    and a short vibration when it reads a code (not on iPhone).
  - **12-digit `98…` numbers are the consolidator's number (owner, 2026-12-07)**, one per
    batch of boxes (980332297729 was on 3 orders), so they count as a bag-type number like
    J&T's 91…, never as a China box. Only **13-14 digit** `98…` numbers are China boxes
    (they're printed among the boxes on the J&T bag sticker). That morning's change had
    filed every 98… number as a box: 7 extra "boxes" with the consolidator number were
    deleted and 2 boxes had the number cleared (backup local only).
  - **Review fixes (2026-12-05, before the first Shopee sync; extension v2.0.1):**
    - **One Shopee order can hold several items** (one cart). An item is linked to a CRM
      product from the PO only when the order has one item and the PO one product; with
      more, a remembered link decides, else it goes to Match New Products. The order total
      (all items + shipping) is never used as one item's cost.
    - **"Being delivered to you" isn't Delivered.** Only "has been / was / successfully
      delivered" or a completed order counts (Delivered can't be undone and starts the
      Refund Guard clock). A cancel the buyer only requested isn't a cancellation.
    - A tracking page seen before the order list no longer leaves a blank "missed order".
    - The extension (v2.2.3) keeps the 600 most-recently-seen orders and 100 bags in storage and sends all dirty orders in 25-order batches and dirty bags in 50-bag batches (fixing the old 200-order cap). `Awaiting review` / `待评价` / `交易成功` / `Order completed` (outside China warehouse events) are recognized as `delivered`.
  - **The exchange rate is set in one place at a time:** the extension sends its rate only
    right after the owner types it in the popup, so it never undoes a rate changed on
    PDD Prices & Match (reload the extension to get this).
  - **Closed reviews stay closed:** a dismissed ("keep CRM price"), applied or matched
    review doesn't come back on the next sync; a new PDD order of the item makes a new one.
  - **Picking a suggested PO** on Match New PDD Products also puts the PDD order # on that
    PO (if it has none), so its tracking syncs from then on.
  - **Split-box batch prefix matching & Consolidated Bag Sync (2026-12-07, extension v2.2.0):**
    - Bulky Pinduoduo orders often ship in multiple cartons sharing an 8–9 digit courier batch prefix (e.g. `98407544…`, `465826076…`, `465827488…`) while PDD only lists box #1. When an unknown inner box is scanned, **Likely orders** (`listLikelyOrdersForBox`) ranks **Batch prefix matches** first, then **Split waiting** POs, then **No box # yet** POs, and `bind_parcel_to_package` inserts a new split `inbound_parcels` row instead of overwriting box #1.
    - Opening a consolidated bag / logistics page in Pinduoduo passively captures bag-level PH waybills, inner China box #s, and customs/sea/PH port/J&T trace events (`extractConsolidatedBags`) and fans out forward stage updates to all matched open POs via `syncCapturedConsolidatedBags`. `orderFingerprint` also includes `traceEvents` so newly captured logistics traces always trigger auto-sync.
  - **Live Test Samples — No PO (2026-12-20):**
    - For trial items bought to test and live-sell first (no CRM product or PO yet), owners tap **Test / Live Sample** on Missed Orders (`/dashboard/inventory/pdd-prices?tab=missing`). This sets `pdd_sync_price_reviews.status = 'sample'` and creates a non-inventory `inbound_parcels` row (`po_id = NULL`, `sample_review_id` set) kept updated by PDD Sync.
    - Scanning the inner China box (or outer J&T bag sticker) in **Scan-to-Unbox** (`/dashboard/inventory/pdd-unbox`) highlights a violet **Live Test Sample · No PO** card with zoomable photo, title, spec, qty, and **Mark Sample Checked ✓** — **never adding CRM stock or triggering Refund Guard shortage claims**. Staff see only photo, title, spec, and qty (never order # or prices). If an unmarked `pending` Missed Order's China box is scanned first, Scan-to-Unbox surfaces it as a 1-tap **Add to Bag as Live Test Sample (No Stock)** match.

## Unallocated stock (owner rule, 2026-10-30, do not change)

- **Unallocated stock = what is physically on the shelf, ready to pick.**
- A sales order does **not** lower it. Only a picker marking the item Found does,
  because only then has it left the shelf.
- Formula and details: architecture.md, "Unallocated Stock = What Is on the Shelf
  (LOCKED)".

## Picking when the shelf says there's not enough (owner, 2026-10-31)

- If unallocated stock is **less than what the picker needs**, the picker can't
  just tap Found. They must either:
  - **Count the Unit 1 shelf** (including the pieces in their hand) without
    seeing the system's number. The count is saved like a Guardian count, and
    Found goes through for what the count covers (the rest is OS). Unit 2 is
    left as recorded.
  - Or say it came from a **delivery that isn't recorded yet**: blocked, mark OS,
    note it on Receiving and message the owners (receipt-first).
  - Or **check again**: it may be the wrong variant.
- **Picker shelf counts save immediately without owner hold (owner, 2026-11-26;
  replaces the 2026-11-12 hold rule).** Holding counts higher than the system
  number blocked pickers for ~8 days on average while 86% of resolved holds were
  real shelf stock (only 1 of 28 was an unrecorded purchase) and retries caused
  duplicate holds. Now every picker count saves directly to `shelf_stock` so the
  picker can tap Found immediately. Guardrails: counts of 50+ ask for a quick
  typo confirmation; Receiving still warns for 48 hours on items a picker counted;
  and positive jumps still send a non-blocking owner bell notification ("Picker
  found more than the system expected") and log to `My Activity` / audit history.
  Removed from Owner To-Do.
- **Don't count a delivery twice** (found 2026-10-31: 4 of the first 5 picker
  counts included goods from that day's buying trip, which Receiving then added
  again). The count asks pickers to leave out anything not received yet, and
  warns when a delivery of the item is waiting on Receiving. Receiving warns on
  any item a picker counted in the last 2 days: receive only the pieces that
  weren't already on the shelf.
- **OS when the shelf should have some (owner, 2026-11-04).** If the system says
  free pieces are on the shelf, tapping OS asks the picker to look again (Unit 1,
  nearby bins, Unit 2, the right size/color). If there are still none, they count
  the Unit 1 shelf (blind, 0 is fine) and confirm Unit 2 is empty; the count fixes
  the system number, then OS goes through for what's missing. Found 2026-11-04:
  52 open OS lines (32 products, e.g. KAISA VILLA BLENDER - Red) had been marked
  OS, and a purchase requested, while the system still showed shelf stock.
- **Found some, but not enough (owner, 2026-11-07).** In that OS pop-up the
  picker counts **everything they can find** (in hand, Unit 1, nearby bins,
  Unit 2). Found goes through for those pieces and the rest is OS. If the pieces
  can **finish another order** (it needs that many or fewer), the pop-up lists up
  to 3 such orders (oldest first) and the picker chooses: give the pieces to that
  order (this one becomes all OS, pick that order next) or keep them here. Found
  2026-11-07: one Korean Utensils Gold piece left, #38CDA89 needed 2 and
  #0E212665 needed 1; Tess worked around the pop-up to give it to #0E212665.
- **Unit 2 can't show more than the whole shelf (2026-11-07).** Orders take stock
  off Unit 1's number, so pieces picked from Unit 2 never lowered Unit 2: the
  pop-up said "Unit 2 has 3" when all 3 were gone. Found on 329 products (1,851
  pieces). Pickers now see at most the shelf total, and after each pick the extra
  is moved from Unit 2 to Unit 1 (a transfer; the total doesn't change).
- **One warehouse in practice (owner, 2026-11-07).** The two-unit setup (Unit 1
  shelf, Unit 2 reserve, runner transfers) isn't used yet; only a few SKUs are
  kept in Unit 2 (none right now). Receiving had put every delivery into Unit 2
  by default, so on 2026-11-07 all Unit 2 numbers (4,068 pieces, 550 products)
  were moved to Unit 1 and Receiving now defaults to Unit 1.
- **Unit 1 is called 3C and Unit 2 is called 4A (owner, 2026-11-14).** Every
  screen says 3C / 4A now.
- **3C and 4A show what's physically there (owner, 2026-11-14).** 3C + 4A =
  unallocated stock. The 3C number used to be "free to sell" (shelf minus orders
  not picked yet), so 334 products looked negative while the pieces were on the
  shelf (e.g. Ha130 Food Warmer 37cm: 40 on the shelf, shown as −21). The old
  number is still shown as "Free to sell".
- **Unit 2 reserve is free stock, not borrowing.** If unallocated stock is above
  zero, the picker can't borrow from another order until they confirm **both
  Unit 1 and Unit 2 are empty**; that confirmation is saved as a count of 0.

## Count accuracy (built 2026-11-09)

- Every shelf count (Guardian, picker, Pabilang, Procurement Sheet edit) is
  scored: **"Tugma sa shelf"** when the count equals the **shelf (unallocated)
  number the system showed** before it. Shown on Pabilang → Pag-usad ng Bilang
  (today, 14 days, per staff), on the Guardian card, and as "✓ Checked" on the
  Procurement Sheet.
- When stock is below zero the shelf shows 0, so **a count of 0 is a match**
  (found 2026-11-09: 54 such counts had been scored "+N").
- 2026-11-09: 157 Procurement Sheet edits made before the fix had saved the
  system stock instead of the typed shelf number; repaired from each record's
  note (backup in scripts/reports).

## Recount requests (owner, 2026-10-31)

- When the owners suspect a stock number is wrong, they ask Jas to count it.
  Jas gets a **sticky pop-up** on all her accounts with the owner's message and
  the products. She counts the **Unit 1 shelf only** (owner, 2026-11-04: Unit 2
  is rarely used; it is left as recorded), without seeing the system's numbers. It can be minimized while she counts but comes back
  every 30 minutes and on every page load until each product is saved.
- **Long lists go on a page (owner, 2026-11-04):** left menu →
  **Pabilang (Recount)**. Each product saves on its own, so Jas can stop and
  come back; it shows how many are done. With more than 5 products there is
  **no pop-up**: just a small red chip in the corner ("38 pabilang pa") that
  opens the page. Up to 5 products keep the sticky pop-up.
- The owner gets a **Telegram message as soon as Jas finishes** (her counts vs
  the old numbers), and a **reminder at 12 noon** if she hasn't finished by the
  due date (not on Sundays). No work Nov 1, holiday Nov 2 (2026): the first
  batch is due Tuesday, Nov 3.

## Products with variants (owner, 2026-11-16)

- An order must be on the **variant** (color, size, design), never on the main
  product: the picker can't match a main product to the shelf. New Order and
  Edit Order block the main product since 2026-11-09.
- **Cash / installment is not a variant.** Codes like "CASH BASIS" and
  "INSTALLMENT" under a product are old leftovers; the price type is picked on
  the order. Archived 2026-11-16 on 18L Kaisa Villa Air fryer Oven and
  Stainless Steamer/Casserole.
- 2026-11-16 cleanup: 36 open orders from before the block were on a main
  product. 15 were switched (plus one line of #9E3C443) where the variant was
  certain from the price charged, the saved item name, the chat or only one
  choice, and 4 air fryer orders were fixed by archiving the old codes. Backup:
  scripts/reports/2026-11-16-parent-variant-fix-backup.json. The rest wait for
  sales (colors). Two wait for the owners: the 6-layer 120cm rack has a
  5-layer rack filed under it (#A435801), and HK Bank has no plain variant
  (#DD58459).

## Devices

- Owners use **iPhone and Huawei** phones. Anything mobile must work on both,
  and must not depend on Android-only browser features without a fallback.

## Receipt-first receiving (built 2026-10-29)

- Staff can only receive what the owners recorded as bought (Procurement Sheet
  Buy or Scan receipt, or an online order).
- Anything else that arrives can't be received. Staff can note it at the
  bottom of Receiving ("Arrived but not on the list?"), then **message the
  owners on Facebook** to upload the receipt or encode the purchase, and keep
  it aside. Once recorded, it moves up to the list to be counted in. (The team
  asks through Facebook, not an in-app button.)
- Owners can receive unrecorded goods for urgent orders by giving a reason.
- Staff procurement requests (STAFF_DRAFT) are the shopping list, not
  deliveries. They live on the Procurement Sheet and Priority List, not on
  Receiving. Never delete them as "backlog".
- **Snap receipt** (owners, on the phone at the store): pick the supplier if
  known, photograph the receipt, done. Lines the system is sure about are
  recorded as bought immediately. Unsure lines appear on Receiving as
  "From receipts: match these" showing only the item text; staff match them
  while unpacking (no prices or supplier shown), and each match is remembered.
- The receipt still gets checked on **Purchases & Receipts** (admin only):
  scan each supplier's receipt against what was received.
- **Snap Receipt → Counter-Check** (owners/admins only, built 2026-12-02):
  second tab on `/dashboard/inventory/snap-receipt` that matches each snapped
  receipt line-by-line (`purchase_receipt_lines`) against what warehouse staff
  actually received (`purchase_order_items` incl. parent→variant splits +
  `inventory_movements`), shows the private receipt photos, lets owners edit
  OCR qty/cost or match unresolved lines inline, and lets owners **Mark Checked ✓**
  with an optional note once reviewed.
- **Sanitized Delivery Slips on Receiving** (owner decision, 2026-12-02):
  blind counting on snapped receipts caused staff to finish counting without
  catching shortages (`kulang`) in time. Every snapped receipt now generates a
  clean **Delivery Slip** (`Slip #1`, `Slip #2`…) on `/dashboard/inventory/receive`
  showing **only item name and expected/received quantity** (never supplier
  names, prices, totals, or original receipt photos), with inline product
  matching (`Pick the product` with `Main · splits variants` hint, `Split` for
  mixed-variety lines at the same price, `Not a product`, and `Not in our list`)
  right inside each slip (replacing the standalone "From receipts: match these" box).
  Owners can also preview or copy/download the slip image from Snap Receipt (**Staff Slip**).
- **Inline Receiving inside Delivery Slips (2026-12-11):**
  staff can also enter counted quantities, variant splits, shortage reasons, and `3C`/`4A` destination directly inside each Delivery Slip on `/dashboard/inventory/receive` (showing the same 48-hour picker count warnings and replacement reservations as Pending Incoming Items, with **Fill Blanks with Expected** and **Receive All Entered**), without leaving the slip to re-find items below. Once received on the slip, the item clears from Pending Incoming Items. Owner **Staff Slip** previews remain read-only.
  **Review fixes (same day):** Fill Blanks only fills lines left blank (it used to overwrite a count staff had typed, e.g. 4 of 5, with 5, so the shortage was never reported), and a qty it filled that nobody changed asks "Did you count every piece?" before it goes into stock (staff copy the expected number when they see it). **The same purchase line can't be received twice:** it shows on both the slip and Pending Incoming, on any of Jas's accounts, so each receive says how many pieces its screen showed as left; if someone received some since, the whole receive is refused ("refresh and enter only what is left") before anything is saved, and two receives at the same moment can't both go through. More than expected is still allowed (supplier sent extra), but the slip and Pending Incoming warn and ask "Did the supplier really send extra?" first.
  **Close short** (both screens) now says what it does: the pieces not delivered are dropped from the purchase and NOT added to stock (it used to say "marked complete"). It counts the whole purchase line, which can cover several slip lines. The short-delivery alert still closes by itself, but first gets a note "Closed short by Jas: N pcs not delivered", and if nothing had been received yet (no prior alert), owners get a bell notification and resolved audit note. Deleting a recorded purchase line (Trash on Pending Incoming) is owners/admins only; staff use Close Short. A slip line whose rest waits per variant points to Pending Incoming Items (no such case in the data on 2026-12-11).
  **Fill Blanks with Expected** stays only on Delivery Slips (never on Pending Incoming Items, which lists in-transit online orders across all buying days), and Pending Incoming keeps typed counts on remaining lines if a `409` refresh happens.
  **Only owners, admins and inventory** can receive stock or close short (sales and cashier accounts could through the API; the Receiving page was never in their menu). The "picker found more, held" banner is gone: held counts stopped on 2026-11-26 and none are open. Warehouse pickers say 3C / 4A.
- **Fixing a wrong match on a slip** (built 2026-12-04, `ac120a2` + fixes): staff tap
  **Change** (matched, nothing received yet), **Re-match** (Removed) or **Undo** (Not a
  product) to re-open the line. Nothing received can be changed. Undoing a match
  never deletes a staff request: if the purchase had taken over the product's request
  (half of receipt purchases do), the request and its order links go back on the
  shopping list. The wrong remembered text and the wrong supplier code are removed,
  so the next receipt doesn't repeat the match. A **Removed** line whose goods came in
  on another delivery shows "Received on another delivery" instead of Re-match (found
  2026-12-04: two such lines from Dec 3); only owners can re-open it, from Counter-Check.
  Not undone: the supplier/cost the wrong match saved on the product, and costs filled
  in on its waiting orders.
- **Delivery slip checks (2026-12-04, review fixes):**
  - A line can't be recorded twice: matching claims the line first, so two taps (Jas's
    accounts, or an owner on Counter-Check at the same time) can't record two purchases.
  - **Slip numbers stay the same** everywhere: every snapped receipt of that day counts,
    oldest first, so the owners' Staff Slip and Receiving say the same "Slip #3".
  - Lines still to match always show on Receiving, even from before the Dec 2 start
    (4 from Nov 14-28 had dropped off every staff screen).
  - **Plain text isn't remembered as one color or size.** "fruit try" had been remembered
    as Flower Fruit Tray GREEN, so a 5 and a 2 were both recorded green. A match onto one
    of several variants is remembered only when the text has a color, size or number
    ("green puto molder", "oil pot big", "CYG-2-24"); old ones without (24, e.g.
    "kaisa blender" → Red) are ignored, so those lines go to staff. Match such text to the
    **main product** instead: that is remembered, and Receiving splits it. Removed:
    "CYF-1-36" → Pressure cooker 8L and "CY-D7" → Zepter knife set (wrong matches).
  - Owner **Edit** on a line Receiving split into variants changes only the main-product
    remainder (it used to reset it to the whole quantity); if there is none, edit the
    variant lines.
  - Only owners, admins and inventory can match lines (sales could).
- **Deleting a mistaken Snap Receipt or photo (owners/admins only, 2026-12-23):**
  on `/dashboard/inventory/snap-receipt` (both the Snap Receipt tab and Counter-Check,
  including **Remove photo** inside the photo viewer), owners can delete a mistaken
  photo or entire receipt. It removes the private Storage photo, receipt lines, and
  unreceived pending PO items (emptying unused PO headers; claimed `STAFF_DRAFT`
  requests go back to the shopping list), while strictly refusing deletion if any
  stock was already received or closed short. Valid learned aliases are kept.

## Unallocated stock is kept and counted, not calculated (owner, 2026-10-30; on screens 2026-11-13)

**Live on every screen since 2026-11-13** (owner approved after the two-week
trial: 2,908 of 2,920 products matched, 0 errors). The Procurement Sheet,
Inventory List, Guardian, picker checks and Pabilang show the **stored** shelf
number; the formula is only a fallback for products without one and a nightly
drift check. Design: architecture.md, "Stored Shelf Stock and Physical Stock".
Not built yet: the physical stock breakdown (On the shelf → Picked → Packed →
Total).

- **What staff count is unallocated stock** (the Guardian asks three staff to
  count 5 products a day). So unallocated stock is the number the system keeps,
  and a count simply corrects it, one product at a time.
- **Daily Guardian count fixes (2026-12-09):** `computeGuardianDailyTarget`
  paginates past Supabase's 1,000-row cap and skips warehouse closed/holiday
  days when no assigned auditor worked (keeping the quota at 5/day instead of
  escalating to 20/day); products already confirmed at `0` on the shelf are
  skipped for 7 days unless stock changes or a newer picker shortage is
  reported; Jasmin, Al, and Tess receive disjoint 5-item daily slices; entering
  `0` when the system still expects shelf stock prompts a blind confirmation
  to check 3C/4A; and the `Backfill Purchase` tab is hidden from non-owners.
- **Owner Irregular Count Monitor (2026-12-09):** Owner/Admin-only monitor on
  `/dashboard/inventory/recount?tab=irregular` and **Owner To-Do**
  (`Review irregular stock counts`). It flags:
  - **Fast Guardian sessions that zeroed 2+ items the shelf said it had.** Speed
    alone isn't flagged: most of the queue is empty (ghost negative) shelves,
    confirming an empty bin takes seconds, and staff may count on paper first
    (checked 2026-12-09: every session of the week was "fast", 15 of 15).
  - **Count conflicts within 48 hours:** the 2nd count doesn't match the 1st
    count plus what the shelf log (`shelf_stock_movements`: picks, put-backs,
    receiving, returns) says happened in between. Order creation/edit movements
    ("sale" + "Order Edit Reversal") say nothing about the shelf and aren't used.
    Most common: a Guardian 0, then a picker finds pieces (31 of 42 that week had
    no shelf movement at all in between).
  - **Zeroed positive shelves (2+ pcs) and extreme spikes.**
  Each flag has **Recount** (queues a blind recount for Jas and counts as
  handled) and **Reviewed**. The To-Do line counts only flags not handled yet,
  so it clears by itself (`irregular_count_reviews`). The tab opens on the same
  last 7 days as the To-Do line (14 / 30 days on tap). The recount message Jas
  sees never shows the earlier counts, the shelf number or who counted (blind
  count: she would copy the number).
- It goes **up** when goods are received (purchases) or a return arrives back.
- It goes **down only when a picker picks the item** (taps Found).
- Sales orders, edits and cancellations of **unpicked** items do not change it.
- **No returns area:** when a picked order is cancelled, or picked items are
  removed from an order, the pieces go straight back on the shelf, so they are
  added back to unallocated stock.
- **Physical stock = unallocated stock + everything else still in the
  warehouse** (picked, photo check, packed, waiting for the courier or for
  pick-up). It drops when the courier or customer takes the order.
- System stock (today's `stock_level`) is unstable because orders move it while
  nothing physical moves. It stays only as a calculated "free to sell" number
  (unallocated − orders not picked yet).

## Returns to suppliers (owner, 2026-10-30; phase 1 built)

Page: Inventory Management → **Supplier Returns** (and a "Report damaged" icon on
the Inventory List). Design and later phases: architecture.md, "Supplier Returns".

- Bad items are returned to suppliers often, and **suppliers are slow to
  replace them**. Today nothing tracks what a supplier still owes.
- **Most bad items are found by a picker or on the shelf**, less often while
  unpacking or from customer returns.
- **The owners take items back** to the supplier, mostly on buying trips.
- **What the supplier gives back:** usually the **same item**. Sometimes a
  **refund**. Sometimes a **partial refund**, when the item still works but
  can't be sold, so we keep it. No vouchers or next-purchase discounts yet, but
  they could happen.
- **Shopee:** returned through the Shopee app. **Pinduoduo:** returns aren't
  possible, so we only get a discount (we keep the item).
- **"Waiting too long" is different per supplier.**
- Everyone should see what's waiting, but staff must not see supplier names or
  costs (see "Confidential" above).

## Customer returns (owner, 2026-10-30; phases 1-2 built)

Page: Inventory Management → **Returns**, and the **Returns** tab on the
Priority List. Open a case from the order (Orders → Process Return, or set the
status to Returned); courier sync opens one for every parcel it marks Returned.
Design and later phases: architecture.md, "Customer Returns".

Money and replacements (owner, 2026-10-31):

- A **replacement** is a one-tap **₱0 order** for the same customer and address;
  it goes through picking and packing like any order.
- **Who pays shipping on a replacement is decided each time** (we pay = free
  shipping, or the customer pays the shipping fee).
- A **refund** is recorded in **Expenses** (Customer Refund) with how it was paid.
- **Waiving what's still owed** (owner, 2026-11-05): on an installment or lay-away
  that arrived damaged, the owners sometimes let the customer stop paying the
  rest (#D4CEF54, Jazzly Luna: ₱973 forgiven). Decide **Partial refund / discount**,
  then **Take it off what they owe**. No money goes out, so nothing goes to
  Expenses: the amount is added to the order's **discount**, so the sale becomes
  what she paid and the balance drops. Only on return cases.
- **Store credit** goes on the customer's balance and is used on their next order.
- **Partial refund, customer keeps the damaged item** (owner, 2026-11-05): paid
  three ways, picked under "How?" when recording it: **Sent money** (GCash, bank,
  cash: an Expenses row), **Store credit** (used on the next order), or **Off what
  they owe** (waived, above). Store credit from a return is recorded as
  "Customer Refund (store credit)": P&L counts it as a cost, Cash Flow leaves it
  out (no cash went out).

Reserved for a replacement (owner, 2026-11-03):

- Found 2026-10-30: a 12L jar bought for Virginia's replacement (#8E12BCB) was
  re-picked for another customer's older order. Nothing told staff it was meant
  for the replacement.
- **Sales decides** when a replacement should be first in line: they tap
  **Reserve for replacement** on the order (Priority List) with what it replaces.
  Nothing is reserved automatically.
- Until that order is picked, the **Picker blocks** Found on other orders when
  the shelf can't cover both ("Leave it for them → mark OS"). **Only owners can
  override**, with a reason; the agent who reserved it is told.
- **Receiving shows** "reserved for a replacement: #order, customer. Tag it and
  set it aside."
- It ends by itself once the order is picked.

How returns reach us:

1. **Courier sends the parcel back (RTS):** failed delivery or rejected by the
   recipient.
2. **Customer reports damage** on Facebook, usually with a photo. The item may
   or may not come back.
3. **Customer ships the damaged item back** to the warehouse.

(No walk-in returns.)

What happens to an RTS parcel **depends**: staff open it and **check every
item for damage**. Then either the order is **re-shipped**, or the customer
cancels and the good pieces **go back on the shelf**.

Courier returns in practice (owner, 2026-11-03):

- **Most returns are courier returns (RTS).** An inventory staff member
  receives the parcel from the courier, then posts in a **Messenger group for
  returns**. **Sales replies: resend to the customer, or cancel the order.**
  Staff also check whether the item is damaged and tell the owners.
- The courier's data comes in later than the parcel (2026-11-03: three parcels
  came back, only one showed up from courier sync). So staff must be able to
  **log the parcel when it is in their hands**, finding it by **order # or
  customer name**.
- **Sales decides resend vs cancel** for RTS; owners don't need to approve.
  Owners decide only when something is **damaged**.
- Sales agents **don't watch the bell**; a **pop-up** gets noticed.
- Most orders are **COD**, so a cancelled RTS usually needs **no refund**.
- Cancelled: OK pieces go back on the shelf, and staff confirm when that's done.
- Customers often **don't reply right away**. Sales can answer **"Asked
  customer, waiting for reply"**; the question comes back **after 4 hours**,
  and the case shows how long it has waited. After **3 days** with no answer,
  the **owners decide** resend or cancel.
- **Send back to SA on escalated RTS pop-ups (2026-12-14):** On 3+ day
  escalated RTS pop-up cards, owners can tap **Send back to SA** to assign a
  tracked follow-up task (due today) to the order's agent. While that SA task is
  open (up to 3 days), the card clears from the owner's RTS pop-up while Sales
  continues to see both the task and the RTS pop-up; if marked as a problem or
  left open past 3 days, it re-escalates to the owners.
- Sales can answer from the pop-up **or from the Returns page** (same buttons).
- **Log returned parcel asks "Who sent it back?"** (owner, 2026-11-05). Found on
  return #7: a leaking jar the **customer** sent back was logged as a courier
  return, so the paid order was voided. **Courier** (failed delivery, rejected):
  as above, sales decides. **Customer** (damaged, defective, wrong item): staff
  pick the items, the order stays a sale, and the **owners decide** (replacement,
  refund...). If the order already has a case asking for the item back, logging
  just marks the parcel as arrived.

Only one box came back (owner, 2026-11-04; built 2026-11-04):

- Rare: an order shipped as **several boxes** (each with its own tracking # and
  COD amount); one box is delivered and accepted, another comes back.
- Staff log the parcel and **pick which box came back**; only that box's items
  are in the return, and the order is **not** voided (the delivered box was sold).
- **Resend:** the box becomes **its own new order** (same customer, address,
  agent, original order date), starting at **Packed** (it is already packed and
  checked) so it goes straight to booking. **The money moves with the box**:
  - COD: the box's unpaid amount moves to the new order (collected on re-send).
  - Already paid: the payment for the box moves too, so the new order is paid
    and the courier collects nothing for the item.
  - Partly paid: what was paid covers the **delivered box first**; the rest moves.
  - **Shipping fee: sales picks each time** (customer pays SF, or we pay).
- **Customer doesn't want it:** the box's items are **removed from the order**,
  so the sale only counts what the customer kept; OK pieces go back on the shelf.
- If the customer had **already paid** for a box they don't keep, the order
  shows as overpaid and the **owners are alerted** to refund or give store credit.
- Courier sync no longer marks a multi-box order Returned when one box comes back;
  staff log the parcel and pick the box.
- **A delivered order is never undone by courier sync (2026-12-07).** A rebooked
  order keeps its old waybill, and the courier file can still say "Returned" for
  it after the new waybill was delivered. Sync skips (and says why in the results):
  any earlier status on a Delivered / Completed / COD-paid order, a "Returned" row
  when the same file shows the order delivered, and a "Returned" row for a waybill
  that has a newer one after it on the order. A parcel that really comes back after
  delivery is a customer return: log it on Returns under "Customer".
- **An untouched courier-return case closes when the order is delivered** (rebooked
  and delivered; Antigravity, 2026-12-07): only whole-order cases with no arrival,
  check or decision. Found on return #52 (#B3B3663): a Dec 2 remittance audit had
  marked the order Returned, then the rebooked parcel was delivered.

What the customer can get: a **replacement shipped**, a **full refund**, a
**partial refund / discount** (they keep the item), or **store credit**. The
**owners decide**; staff then do the work (check, re-ship, pack the
replacement).

The owners also decide **whether to ask for the damaged item back**. Often the
customer reports damage and we **don't ask for it back**: we give a discount /
partial refund, or just send a replacement. Sometimes we ask the customer to
ship it back first. So a replacement can be with or without a return.

The damaged piece: **thrown away** (our loss), **sold cheaper as 2nd-hand**, or
it **never comes back** (customer keeps or throws it). Damaged items from
customers are **never** returned to the supplier.

When the courier damaged it, the owners **sometimes file a claim** with the
courier (e.g. SPX), so whether the courier paid needs tracking.

Why nothing happened before return cases (2026-10-30):

- Staff **put items back in stock even when they are no longer okay**, so
  damaged pieces can end up on the shelf and be picked again.
- Staff are **waiting on the owners** to say replace or refund, and nobody
  tells them.
- There is **no place in the app** listing open returns, so they are forgotten.
  (The old "Process return" button only logs a row; 40 of 44 uses were
  "exchange", which does nothing.)

## Part-only returns (owner, 2026-12-04; built 2026-12-04)

- Often **only one part** comes back damaged ("takip lang yung nadamage"), on customer
  returns and on supplier returns. Two kinds of products: **bundles** (75 on 2026-12-04,
  e.g. a wok with lid = the wok + the lid as their own products) and **single products
  with parts** (3,255, e.g. a steamer with a glass cover, a cookware set: no separate lid).
- **Customer returns:** when checking pieces, a bundle can be **split into parts** (wok
  Good, lid Damaged): good parts go back on the shelf, the damaged part doesn't. A single
  product can say **which part** is damaged. Opening a case or logging a customer parcel
  can pick only some parts of a bundle, or "Part only?".
- **Re-ship with a damaged part (D2):** the warehouse **swaps a fresh part from the shelf**
  into the parcel (it comes off shelf stock), and the order can go back to For Shipping
  right away. The broken piece stays on the case for the owners (throw away / 2nd-hand)
  and doesn't block the re-ship.
- **Replacement order for a part (D4):** send the whole item, a **loose part** from the
  catalog (only that part's stock goes down), or a **part-only note** ("[PART ONLY] lid —
  product", no stock taken; it is still picked, packed and shipped).
- **Supplier returns:** Report damaged on a bundle asks **which part** goes back (no more
  "report the part instead"). A single product can be returned **part only**. By default
  the whole unit leaves shelf stock while waiting (it's incomplete) and comes back when the
  new part arrives (D3); untick **"Take unit off shelf stock"** when the part didn't come
  from the shelf (e.g. a spare or a customer's broken part): then stock never changes and it
  isn't counted as a unit the supplier owes on the Procurement Sheet / Priority List.
- Staff still never see supplier names or costs (the bundle parts list is names only).

## One GCash payment for several orders (owner, 2026-11-04; built 2026-11-05)

How it happens today:

- A customer often pays **2-3 of their orders in one GCash transfer**, usually
  lay-aways. There is no tool for it: the agent uploads the same screenshot to
  each order and types each order's share, with notes like "kasama po dito
  payment sa isang invoice".
- Found 2026-11-04: 149 GCash references are on more than one payment (34 in the
  last 30 days). Only 80 add up to the transfer. 11 have the **full amount on
  every order** (one order looks paid when it isn't), 35 add up to more than the
  transfer, 22 to less. 22 references show up again more than 3 days later (an
  **old screenshot reused** for a new payment), and 18 involve a cancelled order
  whose payment was copied to the new order but left on the old one too.
- The app reads the reference number and amount from the screenshot (OCR); it
  can misread the amount.

Owner decisions:

- **Same customer only.** One transfer can pay only that customer's own orders.
  A reference shared with another customer's payment is flagged for the owners.
- **Extra money goes to store credit** when the transfer is more than the chosen
  orders still owe.
- **Reused reference: warn and tell the owners.** If a screenshot's reference is
  already on another payment that isn't part of the same split, the payment still
  saves, is marked "reference already used on #order", and the owners get a bell
  notification. A split typed by hand (e.g. a downpayment on a new order) isn't
  flagged when it's the same customer, within 3 days, and the shares add up to no
  more than the screenshot (2026-11-09, #C3C41DD + #F89542F = ₱2,000).
- **Official payment accounts (owner, updated 2026-12-04):** every uploaded digital payment proof (GCash, Maya, Bank Transfer, etc.) is checked automatically (with Google Vision fallback before flagging) against our accepted accounts:
  - **GCash:** `0917 186 9554` (Keneth) or `0923 290 2128` (Danna)
  - **PayMaya / Maya:** **only** `0923 290 2128`
  - **BPI:** `3905842246`
  - **BDO:** `012900000463`
  Masked last-4 digits (`•••• 9554`, `•••• 2128`, `•••• 2246`, `•••• 0463`) count as valid when consistent with the channel, and cross-channel transfers (e.g. GCash → BPI/BDO) match the bank account. Screenshots showing another number/account, no receiver digits, or a digital receipt logged under `Cash` are flagged in the Payments Log, Owner To-Do, and Owner bell.
- **Payment method follows the receiving account (updated 2026-12-17):** `payment_method` and Payments Log buckets follow **where the money landed**, not the sender's app/bank — e.g. a BDO/BPI InstaPay receipt sent **TO** `G-Xchange, Inc. / GCash` (`0917 186 9554` / `0923 290 2128`) is `GCash` (and lands in `GCash w/ Ref` even with a `BN-2026…` ref), while GCash sent **TO** `BDO ·0463` or `BPI ·2246` is `Bank Transfer` (`Bank / Maya / Other`). Preview OCR in Log Payment, background `checkReceiver()` on `Pending` rows, and Messenger AI Copilot auto-align `payment_method` when an official account number/last-4 matches (`methodForMatchedAccount`), and owners can change any editable payment's method via `⋯ → Change method to…` on Payments Log.
- **Hidden or partial numbers, and owners accepting a proof (owner, 2026-12-04).** Proofs often hide
  our number or show only part of it (an HKD remittance with "Receiving account 917*****54",
  which Tesseract read as "7**kkk 54"), or none at all (an RIA cash-pickup slip with just a PIN).
  Now the receipt also counts as ours when it names **Keneth Ornos** or **Danna Ornos** as the
  recipient (Kenneth/Keneth, Ornos/Ornoz, or GCash's masked "KE****H O****S" / "DA**A O***S"), as
  long as no other account is shown (Maya: Danna only); the Payments Log shows "✓ GCash (name:
  Keneth)". Masked numbers written with the 0 (`0917*****54`) never matched before; they do now.
  When a proof still can't be read, owners tap **✓ Sent to us** on the No Receiver / Wrong Account
  row (or ⋯ → Sent to us): look at the proof, then **Keep Pending** (still checked against the
  GCash statement) or **Verify now**. The flag clears, the note says who checked it, and
  re-running OCR doesn't flag it again.
- **GCash / bank screenshots logged as Cash (found 2026-12-04).** The Payments Log's Cash / COD
  filter held 10 GCash, InstaPay and remittance screenshots sent to our 0917 (9 logged as Cash, mostly
  Nov 27 - Dec 3, and #A364A77 as COD Payed); real walk-in cash has the "WALK IN" photo. A Cash or COD
  Payed payment whose proof is a transfer (receiver check, or a GCash / bank reference read off the
  screenshot) is now **Flagged** ("Cash w/ Digital Proof"), and statement matching looks at it too. Owners
  fix it with ⋯ → **Change method to…** (GCash / Maya / Bank Transfer / Other): it leaves the cashier's
  cash list and the proof is checked again. Blocked once the cashier confirmed it as cash. Log Payment's
  Cash box tells sales to pick GCash or Bank Transfer for screenshots. COD Payed with a chat screenshot
  is no longer flagged "receiver not shown". Masked numbers like `917*****54` count as ours.
- **Rejecting a payment takes it off the order (owner, 2026-12-04).** Before, a rejected payment
  (fake screenshot, not sent to us, duplicate) left the order looking paid. Now Reject on the Payments
  Log lowers the order's amount paid and raises its balance; setting it back to Pending / Verified puts it
  back. If the payment had gone over the order total, the extra store credit is taken back (owners get a
  bell if it was already used); a "keep the change" tip made none. The order's status isn't changed, its
  Activity shows "Payment rejected", and the sales agent gets a bell with what the customer now owes.
  **Cancelled orders are left alone** (the cancel flow settled their money; all 23 rejects before this
  were on cancelled orders).
- **Walk-in Cash & Office Cash Box (owner, 2026-12-04):** **Czary** (primary cashier) and **Jas** (backup cashier) hold the `Cashier` role and manage physical cash on `/dashboard/cash-box` (isolated from confidential accounting/supplier/cost pages). Sales logs walk-in `Cash` without needing a photo (`pending_cashier`); Cashier taps **Confirm Cash Received** (`held_by_cashier`). Bus/cargo SF is **not** paid from this cash box; cash-outs are mainly **Staff Cash Advances (Vale)** (kept in Cash Box for salary deduction without double-posting to `expenses`) or occasional supplies/refunds (Owners can post non-vale items to `expenses` in 1 tap). Daily cash counts are optional (used only when turning over or spot-checking). Turnovers are physical cash handed to **Keneth** or **Danna** (not bank/GCash deposits) — when an Owner confirms the turnover, covered walk-in `Cash` payments automatically become `Verified` (`remitted`).
- **The app pre-fills each order's share; the agent edits it.** Pre-fill what
  each order needs now: a lay-away's monthly installment (never more than its
  balance), the rest of the balance for other orders. The agent changes it to
  what the customer said, and the shares must add up to the transfer. (Not
  "oldest first": customers pay one month of each lay-away, e.g. a ₱1,691
  transfer on 2026-11-02 = ₱871 + ₱460 + ₱360, 1/5 of each of 3 lay-aways.)

How it works (built 2026-11-05): Log Payment → method GCash or Bank Transfer →
tick **"This GCash also paid other orders"**, enter the whole GCash amount, tick
the customer's other orders. "Installment" orders store a monthly amount;
"Lay-away" orders don't, so the app suggests what the customer paid last time on
that order. Each order gets its own payment, linked as one transfer.

## Bus shipping and shipping fees (owner, 2026-11-05; built 2026-11-05)

- Normal courier orders (SPX, "SF Only"): the customer pays the shipping fee to
  the courier on delivery; it never passes through us.
- **Bus shipping** (Victory Liner, Five Star, Partas, Florida...): often several
  orders of one customer go together ("sabay-sabay"). **We only learn the fee
  after bringing the parcel to the bus company and paying it ourselves**; then
  the customer is charged that amount.
- Sometimes customers **send the SF in advance** together with the item price in
  one GCash ("kasama na po SF dito"). Orders have no place for it today
  (`shipping_fee` is 0 on every order), so the payment looks like the customer
  paid more. Found 2026-11-05: at least 20 of the 148 Payment Fix rows are this.
  On Payment Fix (2026-11-05): **SPX** advance SF (most of them, 14 of 18) →
  **Shipping fee** button: the extra goes on the order as its shipping fee, no
  store credit (SPX charges us the SF; found #4238B22, wrongly put in store
  credit with Credit). **Bus** advance SF → **Credit**: recording the bus fee for
  that order later takes it back from store credit as the shipping fee. Never Tip.
- What we pay the bus company is not recorded in Expenses.
- Owner idea: **track each bus company's fee per destination**, entered every
  time we ship, so over time we know where to send and which is cheapest, and
  can quote the customer an estimate before shipping.
- **How bus companies charge (owner, 2026-11-05):** by **weight plus the item's
  value**, not by box size like SPX. Several boxes sent together = **one fee**
  for the whole trip.
- Today the company and terminal are only typed into the order notes and the
  tracking number (e.g. "VICTORY LINER -- BINALONAN PANGASINAN"); found 37 such
  orders on 2026-11-05. Many bus orders skip the Packer scan, so box weight is
  often missing on the order.
- Owner decisions (2026-11-05): **staff record the fee on their phone at the
  terminal**, right after paying. If the customer owes more SF or sent extra, the
  **sales agent gets a pop-up**. Bus fees are not confidential.
- SF sent in advance already became **store credit**: Log Payment has always
  put any amount above the order total into the customer's store credit (found
  2026-11-05: 188 overpaid orders, 53 of those customers still have credit).

**Mark for bus first (owner, 2026-11-05):** it's hard to look up order numbers
at the terminal; staff want to see a list of what goes by bus. So when a customer
wants bus shipping, **sales marks the orders** (Bus Shipping → Waiting → "Mark
orders for bus"): tick the customer's orders (they don't need to be packed yet),
pick the **bus company and station**, add a note if needed. The **Waiting for
bus** list then shows one card per customer + bus + station, which orders are
ready (picked or later) and which aren't yet. Marking also sets the order's
not-for-shipping reason to "BUS SHIPPING: …" (unless someone already typed one),
so once packed it waits in Packed Orders → Waiting to be Shipped instead of being
verified for SPX. "X" on an order = not by bus anymore. Open orders whose notes
say bus but aren't marked are listed under the cards (12 on 2026-11-05) for sales
to mark.

At the terminal, staff tap **"Paid the bus? Record fee"** on the customer's card:
the ready orders are ticked and the bus and station filled in; they enter the fee.

How it works (built 2026-11-05): left menu → **Bus Shipping** (or **Ship by
bus** on Packed Orders / For Shipping). Staff find the customer by order # or
name (or from the Waiting list), tick the orders that went on the bus, and enter the bus company,
destination, weight, item value, boxes and the fee (optional photo of the bus
receipt). One save:

- splits the fee over the orders (orders where SF was sent in advance take it
  first, the rest by item value; editable) and adds it to each order's
  shipping fee, so the order total and balance go up;
- marks the orders **Shipped** with "BUS: VICTORY LINER — BINALONAN, PANGASINAN"
  as the tracking text;
- records one **Shipping Fee** expense for the trip;
- uses the SF sent in advance: that money is taken back from store credit
  (owners get a bell if the credit was already spent).
- Then the **sales agent's pop-up**: "Collect ₱X SF" (goes away once the payment
  is logged; "Asked customer, waiting" hides it 4 hours), or "Customer sent ₱X
  more": keep as store credit, tip, or refund (owners are told).
- **Free shipping** tick: only the expense is recorded; the customer isn't charged.
- **Cargo / Freight collect ("Customer pays on pick-up", owner, 2026-12-01):** for cargo forwarders (e.g. Prieto Cargo, AP Cargo) or bus trips where the customer pays the shipping fee directly to the carrier upon pick-up, we pay ₱0. Recording it marks the orders `Shipped` with `CARGO: ... (SF ON PICK-UP)` (or `BUS: ... (SF ON PICK-UP)`) tracking text, adds ₱0 to the orders' `shipping_fee` and `total_amount`, records **no** `Shipping Fee` expense, takes **no** store credit, and triggers **no** sales SF pop-up. Entering the waybill fee is optional (saved only to **Rates** history for future quotes).
- **Bus rates** tab: past trips per company and destination, and a quote for a
  weight and value (cheapest first). It's rough until a few trips are recorded.
- Sales and commission reports leave out the shipping fee (it passes through to
  the bus company). Profit & Loss keeps it in sales and in expenses, so it nets out.

## Customer profile and recommendations (owner, 2026-11-12; phase 1 built 2026-11-25)

- Messenger chats are now readable by the system (connection fixed 2026-11-12).
  Goal: a profile per customer of what she likes and what we can sell her,
  from order history plus the chats (what she asked about but didn't buy,
  what was out of stock, clues like "may baby", "para sa tindahan").
- **Sales staff send the recommendation, not the system.** The system finds the
  opportunity and drafts the message; the agent sends, edits or skips it.
  (Facebook only allows promo messages within 24 hours of the customer's last
  message, and a wrong suggestion costs trust.)
- **Agents only see the customers worth messaging today**, not a suggestion
  for every customer.
- **Overdue lay-away: remind / follow up, don't recommend.** For a customer
  behind on a lay-away, the card is a payment follow-up, not a new item.
- **Phase 1 (built 2026-11-25):** **Customer Persona & Sales Playbook** stored
  in `customer_profiles` (never overwrites staff's `ai_summary_notes`), shown on
  Customer Detail, Live Chat (`CustomerInfoTab` with 1-tap **Insert into Chat**
  into `ChatComposer` for manual review/sending), and Customers CRM (persona
  badges, *"Worth Messaging Today"* & persona filter pills, and **"Build AI
  Personas (+5)"** batch builder). Overdue lay-aways automatically force
  `payment_followup` with zero product pitches, and staff can mark a persona
  **Tama** or **Correct** (`staff_correction_note` feeds into future refreshes).
- **Phase 2 (built 2026-11-25; tuned 2026-12-01): automatic continuous updates + full order backfill.**
  Database triggers on `orders`, `payments`, `customers.psid` links (`trg_customer_profile_refresh_psid`, 2026-12-03), and incoming customer Messenger
  messages (`conversation_logs`) automatically mark `customer_profiles.needs_refresh = true`.
  Profiles stay updated via three paths: (1) **on-view auto-refresh** when staff
  open a customer in Live Chat or Customer Detail (auto-builds missing POS
  personas or refreshes stale ones once per session), (2) **twice-daily cron refresh**
  (`/api/cron/refresh-customer-profiles` and piggybacked onto
  `/api/cron/recount-reminder` at 35/run = up to 70/day, reserving 40% for new buyers & auto-healing fallbacks; `orders` trigger narrowed 2026-12-01), and (3) **full order-customer backfill**
  (`scripts/backfill-customer-personas.ts`, including `--retry-fallback` and `--dirty`; 352 fallback personas & 320 dirty profiles cleared 2026-12-01, plus 1,400 newly PSID-linked profiles refreshed 2026-12-03 -> 2,786 profiles). Also `listCustomerProfiles` now paginates past the 1,000-row cap.

- **Fixed in testing (2026-11-25, released 151d8d9):** the SPX rider note that
  Verify Shipping puts on every order ("Kuya wag nyo po sabihin na galing
  Shopee!…") is ours, so it is removed before the AI reads orders (it showed up
  as a customer "clue"). The 24h promo window is worked out from the customer's
  last message each time, not saved. Recommendations use the whole catalog.
- **Honorifics are never guessed (2026-12-03).** The persona builder guessed a "preferred
  honorific" from the customer's name and saved it on the customer when empty, so after the
  PSID linking 1,799 customers had "Ma'am" and 195 "Sir", and the chatbot used them (Ma'am/Sir
  in 21% of replay drafts, 33 of 49 chats with a persona; it had been 10%). That is the
  2026-11-30 problem again (men called Ma'am). Now the persona builder doesn't guess or save an
  honorific, its drafts use the first name + "po", and all 2,009 guessed values were cleared
  (backup local: scripts/reports/2026-12-03-guessed-honorifics-backup.json). The chatbot uses
  Ma'am/Sir only when the customer uses it about themself in the chat.
  The persona texts had the same guesses ("Si Ma'am Marilyn ay...", drafts "Hi Ma'am Carmen!",
  tips "Address her using 'Ma'am'"; 2,778 profiles, Lloyd among them): cleaned to the first name,
  and honorific tips removed (backup local: scripts/reports/2026-12-03-persona-honorific-text-backup.json).
  The chatbot also strips "Ma'am/Sir + name" and drops honorific tips from any persona text it reads.
  **Enforced in code (2026-12-23):** with Auto-Send on, 109 of 678 replies the bot sent on Dec 21-22
  still said Ma'am / Sir (it copied customers' "ma'am/sir", which is addressed to us). Every bot-written
  text (replies, follow-ups, comment replies, cancel-save) now loses Ma'am / Sir / Madam before it is
  saved or sent; what staff type is never changed.
- **Open question for the owners:** should an installment that was delivered
  but still owes count as overdue (payment follow-up, no pitch)? Today only
  lay-aways and installments not yet shipped count. Found 2026-11-25: Marilyn
  Valderama owes ₱530 due Sep 24 on a delivered installment and was pitched new
  items; but some delivered orders show balances that look wrong.
- Chat history in the system (checked 2026-11-12): ~9,300 customer messages from
  May-Jul 2026 (customer side only, no agent replies), only ~170 a month from
  Aug-Oct, and full two-way messages only from 2026-11-11. The regular sync
  pulls just the 15 latest conversations.
  **Update 2026-11-30:** both sides are saved now (backfilled): Aug–Nov 2026 has ~250k page
  messages and ~77k customer messages. The jump from July to August looks like the backfill
  start, so May–Jul likely have gaps; use August onward for learning and tests.
- **Meta's chatbot answers first, then sales take over (owner, 2026-11-28).**
  "[System] You took over this chat from your AI agent" and "[System] Your AI
  agent transferred this…" are Meta's handover notices, not customer messages,
  even though they are saved as `sender_type = 'customer'` (~345 in the 48 hours
  to 2026-11-27). Anything that reads customer messages (Messenger AI Copilot,
  personas) must skip them (`isMetaSystemNotice`).
  "Your AI agent transferred this…" means the chatbot stopped answering and handed
  the customer to us: **sales should start answering now**. Useful later for an
  "unanswered chat" reminder (Copilot backlog).
- Gamified customer wishlist app: owner raised it again 2026-11-12; parked behind
  the website launch (see the planner below).

## Out of stock at the supplier (owner, 2026-11-20; built 2026-11-20)

- We run **lean**: we usually buy only after a customer orders.
- Sometimes the supplier has none. Usually we **wait until the supplier gets
  stock**; sometimes we **stop selling** the item.
- Often sales already took the order, and sometimes the customer **already
  paid**, so sales must go back to the customer and tell us what they decided.
- Today the buyer taps **Report Procurement Issue** on the Procurement Sheet
  (free text). It sends a bell to admins, Jas and the agents with a waiting
  order. **Sales usually do nothing with it.**
- Checked 2026-11-20: 24 reports since June, **none answered by sales**, 12
  still open. The Egg Pan was reported 3 times because nothing on the product
  remembers it. The 8in1 Can Opener (reported 2026-11-19) has 5 orders
  waiting, 3 of them paid (₱3,440 to ₱7,622).
  The Priority List's OS buttons (wait / send the rest / remove) were never used.
- What the reports say besides "no stock": only another color or size, price
  went up, bad quality (don't sell), supplier doesn't know when.
- Owner wants sales to be **reminded when they place a new order** for a
  flagged item.

Owner decisions (2026-11-20):

- **Owners and Jas** set the status (it never shows the supplier or the cost).
- It means **we can't get it anywhere for now** (Divisoria, Shopee, Pinduoduo),
  not just one supplier.
- Statuses: **Wala sa supplier: hintayin** (waiting for restock), **Ibang
  kulay/size lang ang meron** (pick the variant to offer), **Tumaas ang presyo**
  (its own status, optional new selling price), **Hindi na ibebenta** (stop
  selling).
- **Check again after 7 days** by default (the date can be changed).
- **Stop selling** still allows selling what's left (free to sell).
- Sales **change the item or remove it**; if the order is paid, they choose
  **store credit or refund** (refund: owners are told and pay it out).

How it works (built 2026-11-20):

- Set it from the Procurement Sheet (the flag button on each row) or left menu
  → Inventory Management → **Wala sa Supplier** (search any variant). The old
  free-text reports are listed there to turn into a status or close.
- **Sales pop-up** (like returned parcels) for each order the shelf can't
  cover, paid orders first: Customer will wait / Change or remove the item
  (opens Edit Order) / Cancel the order / Asked customer, waiting (back in 4
  hours). Owners see it too after 3 days with no answer. "Customer will wait"
  is asked again after 14 days if the item is still out. Price up: "Customer
  agrees" tells owners and Jas to update the price on the order (sales can't
  change prices).
- Orders the shelf still covers (oldest first) are **not** asked.
- After a paid line is removed, the extra money is already in store credit
  (Edit Order does that); the pop-up asks **keep as store credit or refund**.
  A cancelled paid order asks **put in store credit, refund, or already done**.
- **New / Edit Order**: badge in the product search and a warning under the
  line. Adding a flagged item needs the tick **"Customer knows and agrees"**; a
  stopped item is blocked above what's left. Lines already on the order are
  left to the pop-up.
- **Procurement Sheet**: flagged items leave Need to Buy (section "Wala sa
  supplier") and come back on the check-again date with a badge.
- **May stock na** (or recording a purchase of it) clears the status; agents
  whose customers were asked or agreed to wait get a bell.

## Order changed after it was printed (owner, 2026-11-23; built 2026-11-23)

- Customers **keep adding to their orders** on Messenger, so sales edit the order
  often. The warehouse works from the **printed order form**, so items added
  later are **left behind** (the pickers never hear about it).
- Checked 2026-11-23: almost every order is printed right after it's made
  (~500 in 30 days), and orders were edited ~525 times in those 30 days (~350
  orders, 200+ of the edits after picking). Edits only logged "Order Edited",
  never what changed.
- Now every edit saves **what changed** (added, removed, more, fewer) in the
  order's activity. If the order was **already printed or picked** and hasn't
  shipped, the **Inventory dashboard and the owners' dashboard** show it under
  **"Orders changed after printing"**: what changed, who changed it and when, and
  "Already picked" when the new items still have to be picked.
- **Reprint** prints the updated form marked "Updated order: replaces the
  earlier copy", with new/more lines tagged and removed lines struck out ("don't
  pack"). **Got it** closes it without printing. Several edits in a row show as
  one net change; it closes by itself once the order ships or is cancelled.
- **Reprinting is easier**: "Reprint an order" search (order # or customer name)
  on the same card, and a **Reprint** button on every order page.

## Tasks for staff (owner, 2026-11-23; built 2026-11-23)

- The owners used to give tasks on **Messenger** with a screenshot of the order
  ("jas pwede na yang ipadala", "yan din"), mostly to Jas but also to other
  staff. Nothing showed whether it was seen or done.
- Now the owners **assign a task**: from the order page, any Priority List card
  ("Assign task"), or left menu → **Tasks** → New task. Pick who, write the task
  (quick picks for orders: "Pwede na ipadala", "Paki-pick at i-book", "Paki-check
  ang order"), attach the order if any, and an **optional deadline** (within
  1 hour, today, tomorrow or a date; "today / a date" means by 6 PM).
- The staff member gets a **pop-up** until they tap **Nakita ko** (opening the
  order counts too). Then it stays on their **dashboard** ("Mga task ko") and as a
  count next to Tasks in the menu (not a floating corner button) until they tap
  **Tapos na**, with an optional note or photo. Past the deadline, the pop-up
  comes back ("Later" hides it 30 minutes).
- The owner who assigned it gets a **bell** when it's done. Tasks page (owners):
  every task with Not seen yet / Seen / Done and who did it, the order's status
  now, late ones in red; owners can cancel one. The order page lists its tasks.
- **One person, several accounts:** a task for Jas shows on all three of her
  accounts; accounts with the same name count as one person.
- **Progress (owner, 2026-11-23):** between Seen and Done, staff tap **Ginagawa
  na** (working on it, optional note like "ipapadala mamayang hapon") or **May
  problema** (can't do it, reason required). A problem sends the owner a bell
  ("Task problem"), shows in orange at the top of the Tasks page, and stops the
  late pop-up (they're waiting on the owners). Staff can still tap Tapos na later.
- **Replies (owner, 2026-11-23):** staff can ask a question or reply on a task
  (**Magtanong**), and the owners answer there (**Reply**). Staff writing: the
  owner who assigned it gets a bell ("Task reply") and the task shows **New reply**
  at the top of the Tasks page. An owner writing: the task **pops up again** for
  the staff member (staff don't watch the bell), even if it's already done.
  Either side can **attach a photo** to a reply (camera button), e.g. a photo of
  the item or the shelf.
- **Several people at once (owner, 2026-11-23):** tap more than one person when
  assigning. **Each gets their own copy** (own Nakita ko / Tapos na); the owners
  see "2 of 3 done" on each copy.
- **Dashboard summary (owners):** "Tasks for staff" on the owners' Dashboard:
  open, not seen yet, working on it, problem, late, new replies, done today; a
  "Waiting on you" list (problems and replies); and a per-staff table.
  The Tasks tab (`/dashboard/tasks`) shares the same 7 clickable status tiles.
- **Order-linked actions, reply close, and working-today updates (owner, 2026-11-25):**
  - Open tasks about an order have direct **Don't ship yet / Change hold** and
    **Ship by bus** actions right on the task card and reply dialog (and on the
    Order page). Both dialogs list the open regular tasks on that order so
    saving a hold, releasing a hold (**Ready: ship it**), or marking for bus
    updates the order and closes the ticked tasks together with the real
    outcome saved as the Done note. Ticked to start: the task it was opened
    from and your own tasks; someone else's task (an owner holding from the
    order page) is listed but unticked (owner, 2026-11-25).
  - Clicking **Done** on an open order task that still has no active hold or
    bus plan warns staff and requires a note explaining what happened (with
    one-tap **Don't ship yet** / **Ship by bus** shortcuts). This applies to
    every order task, warehouse ones like "Please pick and book" included
    (owner confirmed 2026-11-25).
  - Staff and owners can click **Send & mark Done** in Replies; owners can also
    click **Done** directly on tasks/replies and **Move deadline** on open
    tasks.
  - Logging a **Working on it** update on a past-due task requires a note and
    pauses the late pop-up and red Late count for **that Philippine day only**
    (`Past due · updated today`); if still open tomorrow without a fresh
    update, it alerts as Late again.
- **Answer buttons (owner, 2026-11-25).** Found 2026-11-25: sales answered "check
  with the customer: ship or cancel?" tasks with free-text replies (Ask), so 11
  tasks stayed open, one answer was typed on the wrong customer's task, and a
  customer's reply went unnoticed. Now a task about an open order shows **What did
  the customer say?** for sales and owners (their own tasks): **OK to ship**
  (releases the hold if any, closes the task), **Don't ship yet** / **Ship by bus**
  (the hold and bus dialogs), **Customer hasn't replied** (note what was asked; the
  task isn't late while waiting and pops up again after 4 hours: "Customer replied
  yet?"), and **Cancel the order** (reason required). An unpaid order is cancelled
  right away (stock back, put-back task if picked, history shows who and why). A
  **paid** order isn't cancelled from the task: it becomes a Problem so the owners
  decide store credit or refund. Warehouse staff keep Working on it / Done. Owners'
  Tasks page counts **Waiting for customer**.
- **OK to ship tells the warehouse (owner, 2026-11-26).** Found 2026-11-26: the
  owner gave "Please pick and book" to Jas and the sales agent together; sales
  tapped OK to ship on 25 orders in half an hour, but only their own copy closed,
  so Jas never knew. Now OK to ship also goes to the warehouse: Jas's (or any
  Inventory staff's) open copy of a task on that order gets it as a reply, pops up
  again and shows a green **OK to ship · agent · time** tag until she taps Done
  (no note needed). A task only sales had gets one shared task for the Inventory
  team ("OK to ship: pick, pack and book", due 6 PM, or noon tomorrow after 4 PM);
  whoever books it taps Done and the agent gets the bell. A warehouse copy the
  owners cancelled (e.g. Jas taken off Photo orders) is left alone. The order's
  Activity notes it. Code: `ok-to-ship-service.ts`.
  On the **Priority List** every order sales OK'd shows a green **OK to ship ·
  agent, date** tag, and an **OK to ship only** switch lists just those (owner,
  2026-11-26).
  **Print list** prints the tab as filtered on screen (e.g. Ready to pack → OK to
  ship only) as a table with a tick box per order, for the warehouse.
- **Auto-complete when the order is booked or shipped (owner, 2026-11-30).**
  When an order moves to `For Pick-up`, `Shipped`, `Delivered`, `Completed`,
  `Payment Received (COD)`, or `Returned`, open non-`put_back` tasks and notes
  on that order (like "Please pick and book") are automatically marked **Done**
  by `System` (`trg_zz_order_auto_complete_tasks` in
  `scripts/migrations/2026-11-30_auto_complete_fulfilled_order_tasks.sql`) so
  staff don't leave already-booked/shipped tasks open. (Cancelled orders are
  already closed by `trg_zz_order_cancel_cleanup`.)

## Put back the pieces of a cancelled order & cancellation work-chain (owner, 2026-11-23; updated 2026-11-27)

- When sales cancel an order that was **already picked**, the system puts the
  pieces back on the shelf number, but nobody told the warehouse to put the real
  pieces back. Checked 2026-11-23: in 30 days, 23 cancelled orders still had
  picked pieces (93 pieces). Cancelling also never showed in the order's history.
- Now the cancel creates **one shared task for Al and Edric** (updated 2026-11-27;
  owner removed Jas from auto put-back tasks): it lists each item and how many,
  and says if the order was already packed ("open the box"). Both get it
  (pop-up, then "My tasks"); **whoever puts the pieces back taps Done, which
  closes it for everyone**. Due today 6 PM, or tomorrow noon if cancelled after 4 PM.
- Only for picked orders: an unpicked order has nothing to put back, so no task.
  Courier returns aren't included (the Returns flow has its own put-back step).
- If the order is un-cancelled, the task closes by itself. "Problem" (e.g.
  pieces not found) sends the owners a bell; owners see every put-back task on
  the Tasks page ("Auto (cancelled order)").
- The order's history now shows **Cancelled**, who cancelled it, why, and from which
  status.
- The team is set in the database (`put_back_team()` in
  `scripts/migrations/2026-11-27_cancel_work_chain.sql`).
- **Full cancellation work-chain (built 2026-11-27):**
  - **Paid orders (`amount_paid > 0`):** Sales cannot cancel a paid order directly
    from any screen (Orders, Packed Orders, Lay-away Review, Ship-Hold pop-up, or
    Task Answer); requesting cancel alerts the owners to decide **Store Credit**,
    **Refund**, or **Already handled**. Owners choose the disposition right in
    `CancelOrderDialog` (`POST /api/orders/cancel`).
  - **Automatic downstream cleanup (`trg_zz_order_cancel_cleanup`):** Cancelling
    an order automatically closes open non-put-back `staff_tasks` & order notes,
    closes open `order_change_alerts`, resolves `order_pick_skips` & open
    `order_issues`, resets `order_items.is_packed = false`, clears stale
    `not_for_shipping_reason`, removes `bus_ship_requests`, removes the order's
    `STAFF_DRAFT` procurement demand. **Pending (unverified) payments stay
    Pending** (owner, 2026-11-28): the owners gave store credit or a refund for
    them, so they still get checked against the GCash statement (Payments Log →
    Pending → Cancelled Orders). Auto-rejecting them (live 2026-11-27, none hit)
    hid them from that check.
  - **Ship-together siblings:** When one order in a `Ships with` group is
    cancelled, remaining siblings' hold text drops the cancelled order; if only
    one sibling remains, it ungroups and moves `check_on` to today so it pops up
    immediately for sales to confirm `Ready: ship it` or keep holding.
  - **Returned -> re-packed orders:** `shelf_order_targets` checks the latest
    logistics status log instead of any historical `Returned` row, so re-packed
    RTS orders still restore `shelf_stock` and generate a put-back task if cancelled.

## Held orders and "Pwede na ipadala" (owner, 2026-11-24; phase 1 built 2026-11-24)

- Sales hold a packed order with a free-text reason (Packed Orders → **Delay**,
  or Bus Shipping marks it "BUS SHIPPING: …"): waiting for the customer's other
  orders ("sabay-sabay"), waiting for payment, will add more, ship on a date.
  Checked 2026-11-24: 34 picked/packed orders held this way, 41 days old on
  average; 12 wait on another open order of the same customer.
- Found 2026-11-24: the Priority List never read that note, so #020106B (paid,
  packed) looked ready and the owner assigned Czarina "Pwede na ipadala". It was
  waiting for #3509BAD (₱2,661.05) and #D911D94 (₱691.85, not picked). Czarina
  had nowhere to say "hindi pa" except the Done note, so the task closed as Done.
- **A bus doesn't collect COD**, so orders going together by bus must be paid
  first even when they're marked COD.
- Now (phase 1): a **packed** order with a hold note is under **On hold** on the
  Priority List (not Ready), with the note, who held it and since when. Every
  Priority card, the **Assign task** screen and the staff member's **task card**
  show the hold note, what the order still owes, and the **same customer's other
  open orders** with status and balance (COD included). Assigning a "ship" task
  ("Pwede na ipadala", "i-book") on a held order warns first (it can still be sent).
- Staff: when a task can't be done yet, tap **May problema** (or **Magtanong**),
  not Tapos na.
- **Phase 2 (built 2026-11-24): structured holds.** Packed Orders → **Delay** /
  **Change hold** and the Priority card's **Hindi pa ipapadala** open one dialog:
  pick why (**Isasabay sa ibang order**, **Hintay bayad**, **Mag-a-add pa ang
  customer**, **Ipadala sa petsa**, **Iba pa**), when to ask again (default 7
  days), and for ship-together the customer's orders to tick and **Courier or
  Bus** (by bus, COD orders must be paid first). Each order in a group gets the
  hold; the note on each says "Isasabay sa #...".
- The order's **sales agent gets a pop-up**: **Kumpleto na / Bayad na: pwede na
  ipadala** as soon as every order in the group is packed and paid (or the
  payment it waited for came in), and **Ready na ba?** on the ask-again date.
  Answers: **Ready na: ipadala** (the orders go back to Packed Orders → Ready),
  **Hindi pa** (pick the next date), **Asked customer, waiting** (back in 4
  hours), **Change hold**. Owners see what sales didn't answer for 3 days. Only
  once something in the group is picked or packed.
  - **Send back to SA (2026-12-12):** On escalated or unassigned cards in the
    **Orders on hold** pop-up, owners/admins can tap **Send back to SA** to
    assign a task back to the sales agent (pre-filled with order, SA, Today
    deadline, and prompt to set a new date). While an open SA task exists for
    the order (<3 days old), the card clears from the owner's hold pop-up and
    only re-appears if still unanswered after 3 days.
- **Held from Picked onward (owner, 2026-11-25).** Found #ECB5662: paid,
  waiting for the customer's other orders, 138 days "late" on Ready to pack,
  because a hold only counted once Packed. Now a held **Picked / Photo** order is
  On hold too ("pack it while waiting": the warehouse still packs it, no
  deadline, so "Complete: OK to ship" can fire). Picked (with issue) stays on
  Waiting for items (its OS lines still need work).
- **The old Priority "Hold" (until a date) is gone (2026-11-25):** when it ran
  out the order came back to Ready without asking anyone. The 7 open ones became
  "Don't ship yet" holds (#ECB5662 ships with #C1B47D8 and #6DDF728; #C4C2A82 with
  lay-away #E7B12D2). The 3 paid orders waiting for weeks with no hold (#A1195FB,
  #932851A, #1F4AB9A) got a task for their sales agent: OK to ship, or Don't ship yet.
- A hold ends by itself when the order ships, is cancelled, or Verify Shipping /
  Revert clears the note (database trigger). Bus-marked orders ("BUS SHIPPING:")
  stay with Bus Shipping.
- 2026-11-24 conversion: the 37 free-text holds became structured (11 waiting for
  payment incl. "layaway na lang", 8 ship on a date, 4 adding more, 4 ship
  together with 9 of the customers' other orders added to their groups, 10
  other). Ask date today (December ones: Dec 1), so each agent first sees 10-12
  old holds to review. Backup: scripts/reports/2026-11-24-ship-hold-conversion-backup.json.

## Ship later: don't pick yet (owner, 2026-11-25; built 2026-11-25)

- Some orders are **reserved** or ship on a **later date** ("reserve for
  December", "NOV21 SHIPPING ONWARDS"). Staff kept skipping them on Ready to
  Pick, but the reason was only in the notes, so they stayed on every list.
  Found 2026-11-25: 7 orders on Ready to Pick → Picked (with issue): 2 said
  reserved, 1 had a released hold, **4 had no reason saved**. 21 unpicked orders
  had "reserved / ship on a date" only in their notes.
- **We run lean, so an order that ships later isn't picked yet.** Sales sets
  **Ipadala sa petsa** (the ship date) on the unpicked order: Priority card
  **Ipadala sa ibang petsa**, or the hold dialog (it opens on that reason for
  unpicked orders). Until **3 days before** that date the order is off Ready to
  Pick (listed under "Ipapadala pa sa ibang petsa"), on the Priority List under
  On hold, and **not on Need to Buy**. Its shelf pieces stay free for other
  orders; we buy close to the date if the shelf is short then.
- 3 days before, it comes back to picking and Need to Buy by itself. After it's
  packed, the usual **Ready na ba?** pop-up comes on the ship date.
- The Picker warns if someone scans it early ("I-pick pa rin?"); they can
  still go ahead.
- **Need it kept aside now** (paid, or hard to get again): pick it now, then
  hold the packed order as before.
- **Hindi pa ipi-pick** (Ready to Pick): staff who skip an order must say why
  (reserved / later date, or Iba pa with a note). The order's **sales agent
  gets a pop-up** (with the held-orders pop-up): **Ipadala sa petsa…** (set the
  date), **I-pick na ngayon** (back on Ready to Pick), or **Asked customer,
  waiting** (back in 4 hours). Owners see it after 3 days with no answer or when
  the order has no agent. Until answered, the order is under "Hinihintay ang
  sagot ng sales" on Ready to Pick. Wrong or missing items still go through the
  Picker as OS.
- 2026-11-25: the 21 note-only orders were turned into these questions for
  their sales agents (undo in
  `scripts/migrations/2026-11-25_convert_reserved_notes_to_pick_questions.sql`).
- **Free to sell still counts ship-later orders** (it comes from `stock_level`,
  which orders lower when they're made). Not changed yet.

## Find by product: finish orders from a phone (owner, 2026-12-12; built 2026-12-12)

- **Why:** picking lived on paper in Tess's piles (1 / 2 / 3 / 4+ items), so helpers couldn't
  jump in, and the room is overflowing. Anyone holding an item (owners, Jas, helpers) can
  look it up on the Picker page (**Find by product**, under Scan Order) and finish the orders
  it completes.
- **Only taps that finish an order.** One tap (**Finish**) when the item is a Processing
  order's only line, or a Picked (with issue) order's only missing item. Everything else is
  **Open in Picker** (the normal Picker). No partial picks on Processing orders: Edit Order,
  Merge and Split lose or refuse them, and loose picked pieces get lost in the room.
- **Order of the list:** Send today (2 PM pickup) first, then OK to ship / Urgent, then paid,
  then oldest. Ready to Pick / Priority List shelf sharing is unchanged (paid, then oldest).
- **Not ready yet** (collapsed, with the reason): lay-away under 90% paid (items not paid),
  ship-on-a-date hold until 3 days before, unanswered Don't pick yet, Pending Payment,
  Waiting for Stock, On-Hold status. Other holds (ship with other orders, waiting for payment,
  adding more) stay pickable with an "On hold" tag (pack it while it waits).
- **The shelf number is a hint, not a gate (owner: physical stock vs the system is ~60%
  right).** Orders show even at shelf 0. When the shelf number is short, Finish asks for the
  **blind 3C count** (same as the Picker's Found, saves at once); a delivery waiting on
  Receiving is asked about first ("from a delivery not received yet?" → stop, receive it first).
  Replacement reservations block as in the Picker (owners can override with a reason).
- **Who:** inventory staff, owners and admins; not sales.
- **The pieces go with the printed form to packing.** Never printed → **Print form** right
  away (the packer scans its QR; no "Reprint" banner, and "Yes, it printed" marks it printed);
  a list "Finished on a phone, form not printed yet" stays until it is. Already printed → pull
  its form from the pile.
- **Two people, one order:** the database refuses a Finish if the order changed since the list
  loaded (status, lines, qty, missing items), and the Picker's Submit refuses if the order
  was picked meanwhile ("picked on another phone").
- Owners test it first for a few days, then Jas and the helpers. Plan and checks:
  docs/handover/2026-12-12_picker_by_product_phase1_plan.md.

## Ready to pack means the shelf has it (owner, 2026-11-26; built 2026-11-26)

- Found 2026-11-26: the Priority List's **Ready to pack** had 180 orders, but 60 of
  the 96 not picked yet were missing items on the shelf (e.g. #2C9F0D5: 25
  perfumes, shelf 0). An item only counted as missing once a picker reported it
  OS, so unpicked orders went to Ready to pack without a shelf check.
- Now an order not picked yet is Ready to pack only if the **shelf covers every
  item**. The shelf is shared out like the Ready to Pick page: **paid orders
  first, then the oldest**, and an order only takes pieces if the shelf covers all
  of it. The two pages now list the same unpicked orders.
- The rest go to **Waiting for items**: **Not on the shelf** (buyer: buy it, it's on
  Need to Buy, or count the shelf if the number looks wrong), or **Bought** with
  the ETA when a purchase on the way covers it.
- Lay-aways still being paid off aren't flagged (they're not bought for), and
  ship-later orders don't take shelf pieces until 3 days before.

## OS items back on the shelf: re-pick (owner, 2026-12-04; built 2026-12-04)

- Found 2026-12-04: **112 of 290 OS items** on Picked (with issue) orders were on the
  shelf (after paid and older orders), 86 of them received after the OS report. Yet
  they still showed **"OS — sales to decide"** (59 of the 90 decide items, e.g. #FE8538A
  Food Keeper: 122 days, shelf 10) or **"To buy"**. Ready to Pick only listed an order
  when the shelf had **every** missing item, so #D74BA4C (5 of 10 on the shelf) never
  showed up.
- Now each OS item of a Picked (with issue) order is shared out **on its own** (paid
  first, then oldest). An item the shelf covers becomes **"Back on shelf — re-pick"**:
  the **warehouse** owns it (due 1 day from when the shelf number went up, or from the
  OS report if the pieces were already there). Sales isn't asked to decide it and the
  Priority List no longer shows it as To buy. A sales **remove** decision stays with sales.
- The order's step: sales decisions first, then **re-pick**, then buy / bought.
- Covered OS items take their pieces before newer orders, so a newer order not picked
  yet can drop from Ready to pack to **Not on the shelf** (correct: the older OS item
  gets those pieces). Orders not picked yet still take pieces only if the shelf covers
  all of them.
- **Order Detail** shows the same status as the Priority List. When the shelf has enough
  but paid/older orders get it first, the pill says "N on shelf, for paid/older orders
  first" instead of "Has stock".
- **Ready to Pick → Picked (with issue)** also lists orders where only **some** OS items
  are on the shelf ("Pick 5 of 10 missing items now"), after the fully covered ones,
  with the items still missing to leave for later (also on the printed list).
  Ready to Pick still leaves out lay-aways under 90% paid, so those show "re-pick"
  only on the Priority List and Order Detail.
- First run (2026-12-04): 93 OS items on 47 orders became re-pick (sales "decide" items
  90 → 36); Ready to Pick: 21 fully covered + 21 partly covered Picked (with issue)
  orders (e.g. #D74BA4C: 3 of its 10 OS items on the shelf after older orders).
- **The Procurement Sheet's Need to Buy is not changed** (owner chose not to subtract
  the shelf there), so a covered item can still be listed there.
- **Ready to Pick merged into Priority List (owner, 2026-12-12):** To remove the duplicate
  picking view and show pickers which orders are priority, `Tasks → Ready to Pick` now lives
  as the **Ready to pick** tab on **Priority List** (`/dashboard/priority?tab=ready_to_pick`),
  and `/dashboard/tasks/ready-to-pick` redirects there. Shelf allocation stays strictly
  paid-first then oldest, while display order sorts **Send today → Urgent / OK to ship →
  Fully paid → Others** (with `Send today`, `Urgent`, `OK to ship`, `Followed up`, and
  `Printed` badges on cards and printouts). **Ready to pack** now holds only already-picked
  orders (`Picked`, `Photo`, `Packed`, `For Shipping`), while unpicked `Processing` orders go
  to **Ready to pick** and paid-in-stock `Pending Payment` / `Waiting for Stock` orders go to
  **Waiting for items** for sales to move to `Processing`.

## Notes for a person or team (owner, 2026-11-25; built 2026-11-25)

- Sales wrote requests for the warehouse as **order notes** ("meron na daw stock,
  pacheck", "pwede na padala", "update po? wala pa din?"), but a note told no one,
  and inventory only opens an order to pick or check it. Checked 2026-11-25: 31
  notes written by people in 30 days, only 1 with an @tag. Sales had never opened
  most Messages threads (20 and 18 unread), but they answer pop-ups.
- Now every note box (order page Activity & Notes, Priority List, Ready to Pick)
  asks **Para kanino?**: **Note lang** (default: nobody is told), **Inventory**
  (Jas, Al, Tess, Edric, Rey), **Owners**, the order's **sales agent**, or anyone
  else (**Iba pa**). An @tag in the note sends it to that person too. Notes go
  **both ways** (inventory can send to sales).
- Then **Kailangan ng sagot** (default: stays until they reply or tap Tapos na) or
  **Pasabi lang po** (closes when they tap Nakita ko). Not "FYI": it sounds
  sarcastic in Filipino (owner).
- **Pop-ups come right away (2026-11-25):** a new task or note, a reply, a new
  deadline or a withdrawn note shows on the person's screen within seconds (it
  used to wait up to 3 minutes).
- It works like a task: a **pop-up** (closing it brings it back in 30 minutes and
  on every page load), then it stays on their dashboard ("Para sa'yo") and in
  **Tasks** with a count in the menu until answered. Open notes also show on the
  **order page** and in the **Picker** when the order is scanned.
- A note to **Inventory** or **Owners** is one shared note: whoever answers first
  closes it for everyone.
- The answer **pops up for the sender right away** (not the bell; any page, Tasks
  included) and is added to the order's
  Activity & Notes. Senders see their notes under Tasks → **Mga note na pinadala
  ko** (Hindi pa nakikita / Seen by Al / Answered) and can **Bawiin** one.
- **Not seen in 2 hours:** the sender gets a pop-up once (message them on
  Messenger), and the owners see it on their dashboard and the Tasks page.
- The Inventory team list is in `src/lib/services/staff-tasks/staff-note-service.ts`.

## Screens in English (owner, 2026-11-25)

- **Every staff screen is in English.** Older sections of this file still use the
  Filipino names the screens had before; this is what they are called now:
  - Tasks and notes: Nakita ko → **Got it**, Ginagawa na → **Working on it**, May
    problema → **Problem**, Tapos na → **Done**, Magtanong → **Ask**, Sumagot →
    **Answer**, Bawiin → **Withdraw**, Mga task ko / Para sa'yo → **My tasks / For
    you**, Mga note na pinadala ko → **Notes I sent**.
  - Note box: Para kanino? → **Who is it for?**, Note lang → **Just a note**, Iba pa →
    **Someone else**, Kailangan ng sagot → **Needs a reply**, Pasabi lang po → **Just
    letting you know** (not "FYI").
  - Task quick picks: **OK to ship**, **Please pick and book**, **Please check the order**.
  - Menu: Pabilang (Recount) → **Recount**, Wala sa Supplier → **Out at Supplier**.
    Statuses: **Out at supplier: wait for stock**, **Only another color/size**, **Price
    went up**, **Stop selling**; May stock na → **Back in stock**.
  - Holds: Hindi pa ipapadala → **Don't ship yet**, Ipadala sa ibang petsa → **Ship on
    another date**, reasons **Ship with other orders / Waiting for payment / Customer
    will add more / Ship on a date / Other**; Kumpleto na / Bayad na: pwede na ipadala →
    **Complete / Paid: OK to ship**, Ready na ba? → **Ready to ship?**, Ready na:
    ipadala → **Ready: ship it**, Hindi pa → **Not yet**.
  - Picking: Hindi pa ipi-pick → **Don't pick yet**, I-pick na ngayon → **Pick it now**.
  - Counts: Tugma sa shelf → **Matches shelf**, Sobra / Kulang → **Over by / Short by**,
    Pag-usad ng Bilang → **Count progress**.
  - Nagmamadali → **Urgent**.
  - Messenger AI cards: Tama → **Done — AI is right** / **Apply**, Mali → **Done — AI is wrong**, Bakit mali? →
    **Done — Why was the AI wrong?**, Gawing Bagong Order → **Create New Order instead**.
- **Still in Filipino on purpose:** what goes to customers or couriers (Live Chat
  quick replies, customer emails, the AI persona's draft messages, the SPX rider
  instruction), and whatever staff type themselves (notes, task text, hold notes).
- The put-back task for a cancelled picked order is written in English too (database
  function, `scripts/migrations/2026-11-25_put_back_task_english.sql`); tasks made
  before 2026-11-25 keep their old text.

## Owner to-do: only you can do these (owner, 2026-11-25; built 2026-11-25)

- Some work only the owners can do, and it was being missed: checked 2026-11-25,
  **only 6 GCash payments were verified in November** (297 waiting) and **no SPX
  remittance file since Oct 30** (187 delivered COD orders still owing ₱293k).
  The owners don't read the bell (500+ unread in 30 days, mostly "Order Packed" /
  "Order Issue Reported"), so it has to be a list on the Dashboard.
- **Dashboard and Tasks page (owners): "Only you can do these"**. Each line has a
  count, what it's about and a button to the screen; red = overdue. It's worked out
  from live data each time, so **a line clears by itself once it's done** (nothing
  to tick off). Both owners see the same list.
- Lines: **Upload the GCash statement** (payments since the last upload; red after
  7 days), **Check flagged payments** (not sent to our GCash / reference used twice,
  with the list), **Upload the SPX remittance file** (COD orders delivered in the last
  90 days still owing; red after 7 days), **Decide on returns**, **Staff are waiting on you** (task problems, unread
  replies), **Supplier returns** (to bring back, suppliers late), **Finish Payment
  Fix**, **Enter costs** (deliveries in the last 30 days with no cost), **Collect
  from shipped orders (bus / no tracking)**.
- **Uploads are remembered now** (`owner_uploads`): the GCash statement (Payments →
  Verify) and the SPX file save when and by whom. Before 2026-11-25 neither was
  saved, so the GCash line starts from the newest payment a statement verified
  (Nov 15). The GCash statement check is owners only now (the page already was).
- **Task for me**: owners can give themselves a task (button on the card, or **Me**
  at the top of Assign a task). It doesn't pop up (it starts as seen), stays under
  **My tasks** until Done, pops up if it passes the deadline, and isn't counted in
  "Tasks for staff".

- **Payments Log & GCash statement matching (updated 2026-11-25):**
  - **Ref No. & receipt date/time OCR:** never saves our own GCash phone numbers (`0917 186 9554` / `0923 290 2128`) as a payment reference number, falls back to 13-digit GCash refs typed in `notes`, and extracts `ocr_payment_date` + `ocr_payment_time` from the receipt image (`extract-ocr`).
  - **Statement PDF 2-pass matching:** Pass 1 verifies exact GCash reference matches (ignoring Cancelled orders, summing across both Pending and already-Verified legs of a split transfer, and listing any amount that differs by more than ₱1 to be settled, see below). Pass 2 checks remaining incoming statement credits (Bank Transfers, InstaPay, PESONet, International Remittance) against Pending payments using the **receipt's OCR date & time** first (then `notes` date, then upload date with weekend→Monday grace) + exact amount (±₱1), scoring confidence (`25%–99%`) for one-click owner confirmation—never auto-verified without review.
  - **One statement line pays one payment (2026-12-05).** A payment scan found 44 GCash statement lines that had "verified" the payments of 2-4 different customers (e.g. #E94D100's ₱1,000 GCash also verified an AlipayHK remittance on #81BE36F and a DBS remit on #57FB054). Pass 2 only skipped lines used in the same upload, so a line that verified a payment earlier was offered again for any other pending ₱1,000. Now a line whose reference is already on another payment (from its screenshot, or stamped by an earlier statement upload; cancelled orders included) is never suggested; **Verify Selected** refuses it on the server too ("Statement Ref … already belongs to #…"), and ticking a match unticks the other matches for the same payment or the same line. The payments wrongly verified before the fix are not changed yet (list: scripts/reports/2026-12-05-payment-scan.md, local only).
  - **A statement amount that differs must be settled first (owner, 2026-12-12).** Found 2026-12-12: an Oct 12 BDO ₱3,000 transfer was logged as ₱2,443.65 (the order balance) and verified anyway, so the ₱556.35 extra never reached the customer's store credit; a ₱1,845 GCash paid two orders but only ₱1,280 was logged. A statement upload now verifies a reference match by itself only when the amounts agree within ±₱1 (it was ±₱5). Otherwise it is listed under "Ref found on statement, amount differs" and **Settle & verify** asks how: **Add ₱X to a payment** (when more came in: it pays the order down, the rest goes to store credit, like Log Payment), or **Verify with a reason** (saved on the payment and in the order's Activity). If the extra paid another order, log it there first (This GCash also paid other orders) and upload again. The old one-click "Mark Verified" is gone. Code: `statement-mismatch-settle.ts`, rules in `statement-match-guard.ts`.
  - **Payments Log triage (`/dashboard/accounting/payments`):** Pending filter pills (`Flagged`, `GCash w/ Ref`, `Amount ≠ OCR`, `Missing Ref`, `Bank / Maya / Other`, `Cash / COD`, `Cancelled Orders`), search, date filter, bulk Verify/Reject, inline Ref No. edit, and Re-run OCR.

## Payments from the testing period (owner, 2026-11-25)

- Payments made **before July 1, 2026** were logged while the app was still being
  tested. If they were never verified, they **don't show** on Payments Log →
  Pending (or its count), aren't matched against GCash statements, and don't count
  on the owners' to-do. They aren't deleted: the orders and the Verified / Rejected
  tabs still have them. The date is in
  `src/lib/services/payments/payment-review-cutoff.ts`.
- Checked 2026-11-25: 60 pending payments were verified against the 0917 and 0923
  GCash statements (misread reference numbers, one transfer split over several
  orders); 143 pending ones from before July were hidden by this rule.

## Being decided (not built yet)

- **Customer purchase planner (owner, 2026-11-01)**: a premium feature on the
  website behind a customer log-in. Customers list what they plan to buy
  (not a wishlist), ask "okay bang bilhin?" and get pros, cons and a better
  suggestion for them, and later check if an appliance fits / looks good in
  their house. Lightly gamified. **Not tied to hulugan.** Collect as much
  customer information as is useful. Customer accounts must never be able to
  open the staff dashboard.
  - "Premium" means **free, but only for logged-in customers** (an extra mile
    for them), not paid.
  - If we don't sell a product that fits the customer better, the advisor
    **says so honestly**.
  - Still deciding if it's worth building (cost vs. use).
  - The customer website (`website/`) is **not launched yet** (2026-11-01) and
    the owner isn't happy with its look. Launch the website first; the planner
    comes after we see how many customers use it.

- Blind counting: staff see product names only, not bought quantities; the
  system compares their count with the receipt and asks for a recount on
  mismatches.

- **Messenger AI Sales Copilot (owner, 2026-11-24; Phase 1 & Phase 2 built 2026-11-27)**:
  native Next.js + Supabase + Gemini pipeline (zero n8n; Meta Send API is not
  called while Meta permissions are pending). Reads incoming Messenger bursts
  (`conversation_logs` after a 60–90s wait), prepares all 9 CRM actions
  (`order_edit_items` + create new order, `order_hold_or_reschedule`,
  `order_cancel`, `payment_proof`, `payment_promise`, `bus_shipping_request`,
  `damage_or_complaint`, `waiting_prompt_reply`, `delivery_or_order_note`) in
  **Approval First** (`stage_confirm`) mode (with `auto_apply` + 1-tap Undo for
  safe actions once owners graduate a rule), and generates a Taglish `draft_reply` with 1-tap
  **Copy Reply** for Meta Business Suite / Messenger. Sales verify via the
  pop-up (`✓ Tama`, `✎ Edit`, `✗ Mali`) with a 1-tap switcher for customers
  who have multiple open orders, while every edit/reject saves mistake lessons
  (`messenger_ai_feedback_lessons`) and variant-level product aliases
  (`messenger_product_aliases`). `/dashboard/approval-queue` hosts the Owner
  Dry-Run & Accuracy Dashboard; `show_sales_popup` defaults to `false` so owners
  can dry-run ("Scan Recent Chats") and tune before enabling the sales pop-up.
  When enabled (`show_sales_popup = true`), incoming chats auto-scan every 90s
  **while someone has the dashboard open** (owner, 2026-11-28: no background job;
  `/api/cron/messenger-ai-scan` exists but isn't scheduled), prioritizing payment
  screenshots first and archiving receipts permanently to `proof_of_payment` storage.
  Full plan & status:
  `docs/handover/2026-11-24_messenger_ai_sales_copilot_plan.md`.
  - **Fixes after the first check (2026-11-28):**
    - Scans look at the **last 2 hours only**, newest first (owner): older chats are
      treated as handled by sales. Meta "[System]" handover notices are skipped.
    - **Off-hours payment catch-up (2026-12-13):** Unanalyzed payment-proof photos and
      explicit payment-sent confirmations from **2–36 hours ago** (`copilot-offhours-catchup.ts`)
      are still caught up if no human sales reply or `payment_proof` card followed them
      (skipping product-price, order-intent, parcel-received, and sticker photos).
      `runThrottledAutoScan` also triggers on `/api/webhooks/pancake` (`after()`) and
      the twice-daily `/api/cron/recount-reminder` cron so Sundays/off-hours don't wait
      for a staff dashboard tab to be open.
    - Each message is claimed before the AI reads it (no duplicate cards from two
      scans); a message that fails 3 scans is given up (`ai_scan_attempts`).
    - A card can only be applied once, even if two people tap it.
    - **AI cancel goes through the normal cancel** (`cancelOrder`): stock, put-back
      task, cleanup; a paid order from sales goes to the owners. Before, a bad
      column name left the order open with its stock already put back (no card had
      been applied yet, so nothing to repair).
    - Copilot GCash payments get the same **"Not sent to our GCash"** flag and owner
      bell as Log Payment when the screenshot shows another number or none.
    - **Customer photos now reach the system**: the Messenger sync used to drop
      photo-only messages (1 customer photo saved in 10 days); it now fetches each
      recent one (last 48 h) and saves its image link.
    - **Auto-scan never ran until 2026-11-30**: the scan lock's UPDATE had no WHERE, which
      Supabase blocks for app calls. Fixed; before that only manual scans ran (1 card ever).
    - **Each Messenger message was saved 2-3 times** (~10% of rows; two syncs racing). 6,244
      copies removed and a unique index on the Facebook message id added (2026-11-30).
    - The payment draft reply no longer says "Na-receive na po namin": the owners still check it
      against the GCash statement, so it says the screenshot was received and will be checked.
    - **Queue check (2026-11-30): 147 pending, 131 closed.** One scan on Nov 30 (8:51–8:58 PM)
      read 7 days of chats, so 140 cards were from chats older than 2 hours (92 already answered
      by sales); 7 were ₱0 payment cards with nothing to log ("will send", a refund GCash number,
      a photo that isn't a receipt). Kept: 12 GCash payments to our numbers not in Payments
      (~₱28k, one of ₱17,792), one sent to another number, and 3 fresh chats. Now: scans can never look back more than 2 hours; a card clears when staff acted
      after the **customer's message** (not after the card was made) or the GCash reference is
      already in Payments; no payment card with ₱0 and no reference, and no amount guessed from
      the order total when nothing was read off the photo. Backup of closed cards (local only):
      `scripts/reports/2026-11-30-copilot-queue-cleanup-backup.json`.
    - **Chats linked to the wrong customer record** (found 2026-11-30): 82 cards had no order
      because the chat's customer record has no open orders while the orders sit on another
      record (often the same name typed twice, or with a middle initial). Link them in Live
      Chat; the records themselves aren't merged by code.
    - **What Tama does (owner asked, 2026-11-30):** on a payment card it logs a **Pending**
      payment on the order exactly like Log Payment (proof saved, amount paid / balance / status
      updated, extra to store credit, "Payment Logged" in Activity, reference and receiver checks);
      owners still verify it against the GCash statement. On a new-order card it **creates a real
      COD order** at once. Nothing is ever sent to the customer: Copy Reply is manual.
    - **Card fixes (2026-11-30):** payment **Edit** can now **find any order** by order # or
      customer name (for chats on the wrong customer record). **Already handled** closes a card
      done outside Copilot (no order yet / I did it myself / just a question) without saving a
      mistake lesson or counting against accuracy (Mali still teaches the AI). New orders from
      Copilot: the AI only proposes one when the customer clearly says they're buying (a product
      name, photo or "magkano?" isn't an order); Tama refuses when the customer has no phone or
      address on file; and items **Out at supplier** are sent to New Order / Edit Order (where
      "customer knows and agrees" is ticked), on new orders and on edits.
    - **Shared Conversation Brain & Sales Chatbot → Copilot Handoff (built 2026-12-04):**
      AI Copilot and the Sales Chatbot now share the same thread parser (`classifyMetaThread`,
      `[META AI]` vs `[SALES]` vs `[OUR BOT]` vs `[CUSTOMER]` speaker tags, PHT timestamps,
      gap markers, and `lastStaffQuestion` anchoring), the same Taglish + visual product
      retrieval (`product_image_embeddings` for non-receipt photos + `kawa`/`pangkawa`/`gulong`
      synonyms), and `chatbot_sessions` memory. Short confirmations (`"Opo"`, `"Yes po"`,
      `"Ok po"`) are kept whenever Sales just asked a confirmation/choice question. Copilot runs
      understand-first (`conversation_analysis` before `action_type`, `COPILOT_THINKING_BUDGET`
      default `512`). When the Sales Chatbot is active on a Meta-transferred chat, it emits a
      `copilot_handoff` instruction (`handleChatbotCopilotHandoff`): pure inquiries skip
      Copilot (preventing false positives; not when the chatbot's AI failed or the text mentions
      payment, cancel, hold, bus or damage, 2026-12-04), confirmed new orders with resolved variants stage
      directly, and complex intents pass the Chatbot's instruction and matched products to
      Copilot; human-handled and live-selling threads continue using the same Shared Brain in
      silent observer mode.
    - **Sales check-first mode & Urgent Pop-up (owner, 2026-12-04; built 2026-12-04).** The AI is still
      learning and sales already do the work in the normal screens, so for Sales a card is a checklist
      item, not a button that changes the CRM:
      - **Payment proofs:** **Apply Payment** and **Edit** stay (they log the payment), plus **Done — AI is
        right** (sales already logged it: closes the card, nothing logged twice) and **Done — AI is wrong**.
      - **Every other card (Sales): check-only.** Sales handle it in the CRM (the card lists the customer's
        open orders as links), then tap **Done — AI is right** (graded correct, nothing changed by the card)
        or **Done — AI is wrong** (pick why; the AI saves the lesson). The server refuses Apply/Edit on these
        cards from Sales. "I already did it" is no longer a wrong-reason: that is Done — AI is right.
      - **No Draft Reply for Sales**, except on **Cancel**: a **Suggested Reply — Try to Save the Sale**
        (warm, no pressure: hold until payday, lay-away, or a swap, tailored to the customer's reason).
        Owners still see Draft Reply and Apply/Edit on every card on the AI Copilot page.
      - **Two switches per check type** (Accuracy & Rollout Rules): **Show to Sales** puts it on Sales' **AI
        Checks** list and a **Messenger Checks** box at the top of **Tasks** (top 3); **Urgent Pop-up** also
        interrupts them (up to 10 cards, "Later" = 30 minutes; not on Tasks, AI Checks or the AI Copilot
        page). Turning Show to Sales on asks **Start fresh from now?** (hides older dry-run cards from Sales).
        Sales only see their own customers' cards; Inventory-only staff never get Messenger checks.
      - **Urgent** (red "Urgent · reason" tag; no time limit, the card stays until cleared): payment with a
        receiver warning, or an amount read at 75%+; cancel on a picked/packed/printed order, or 85%+ sure;
        new order 80%+ with items; edit or hold on a Photo/Packed/For Shipping or printed order; damage 80%+.
        Bus, payment promise, waiting-prompt reply and delivery notes are checklist only.
      - Owners see a **Per-Sales Agent Summary** (pending, urgent, checked by the agent in 7 days).
      - At the start (2026-12-04): only Payment Proof is shown to Sales (pop-up on). 121 of the 140 pending
        dry-run cards met the urgency rules, so use Start fresh when turning other types on.
      - **2026-12-12 rollout:** **Show to Sales** is now enabled for all 10 Copilot check types (starting fresh from `sales_visible_since = 2026-12-12 01:36 PHT` so the 175 older dry-run cards stay hidden from Sales). **Urgent Pop-up** remains ON for **Payment Proof** only (the other 9 types are checklist-only in AI Checks, Tasks, and Order Detail banners), and `/dashboard/approval-queue` remains Owner-only.
      - **"Is this your customer?" (owner, 2026-12-04).** A card on a customer with no sales agent goes to all
        Sales ("Sales Team"). Sales see **Yes, my customer** / **No, not mine** on it. Yes: **link the chat to the
        customer's profile** (matching profiles by phone/name, a search, or **New customer: no profile yet**), and the
        customer is **assigned to that agent** (same rule as a first order: only when nobody owns them; logged as
        `ai_check_claim`). If the profile already has an agent, nothing is taken: the chat is linked and the card moves to
        that agent. **No, not mine** hides the card for that agent only (`not_mine_ids`). Sales Team cards also move to
        the customer's agent by themselves once the customer gets one (5 such cards moved on 2026-12-04). Owners still
        reassign from Customers.
    - **Card Guard: checks each card (owner, 2026-12-05).** The queue check that day found 83 of 194 pending cards
      waiting for nothing (31 already done by sales, 21 duplicates, 31 no longer needed), and 68 of the rest had
      something wrong (size/color, a missing item, lay-away vs COD, the wrong order). Two layers:
      - **Rule checks (no AI, close cards by themselves):** a newer card for the same request in the same chat replaces
        the older one; a hold or delivery note on an order already Shipped / Delivered / Completed is saved closed
        (For Pick-up is not "too late"; edits and cancels on shipped orders stay open). On every queue load (each card
        at most every 5 minutes) a card closes when: a new order for that customer was made within 3 days after the
        message (same customer record, a phone from the chat, an order # sales posted in the chat, or first + last
        name); an edit after the message touched one of the card's products, on any open order of the customer (or
        the item went on a new order); a payment of the same amount (±₱1, not courier/store credit) was logged on the
        customer's orders; a promised payment came in; a ship hold was set; a return case was opened for a damage
        card. Sales are still graded first when they did exactly what the card said; the rest close as Already handled
        with a "Card Guard: …" note (no lesson, no accuracy hit).
      - **Checker (second opinion):** before a card is saved, cheap checks look for a size/color the card doesn't have
        and a payment far above what the linked order owes; otherwise one short Gemini call (edits, new orders, holds,
        cancels, complaints, promises, notes; not payments or bus) answers ok / check / not an action. The card shows
        **Checker: please verify** with the reasons; "not an action" cards are never Urgent and are listed last.
        **Shadow first:** it never closes a card unless the owners turn on **Checker auto-close** for that type
        (Accuracy & Rollout Rules). If Gemini fails, the card is saved without a label.
      - Replay on the 2026-12-05 cards: the rules would have closed 45 of the 83 cleared cards (the old check: 0) and
        3 of the 111 open ones (two duplicate copies, one order made after the check). Checker sample of 16: flagged 7
        of the 12 wrong/partly-right cards with the right reason, none of the 4 correct ones; the cheap checks caught
        all 4 payments on the wrong order.

- **Wais na Nanay Buying Assistant & Tier-2 Inquiry Chatbot (owner, 2026-11-28; built 2026-11-28)**:
  native Next.js + Supabase + Gemini 2.5 Flash inquiry chatbot (`src/lib/services/chatbot/*`)
  that sits behind Meta's built-in Messenger AI Agent. It stays silent while Meta AI owns the
  thread (`"Your AI agent will respond."`) and activates only after Meta transfers the chat
  (`"Your AI agent transferred this chat to you..."`: `ready_to_buy`, `teach_ai`, `payment_completed`,
  `community_standards`, or general transfer), pausing automatically whenever a human agent replies
  (`"You took over this chat..."` or any non-system staff message) while pairing the real staff
  reply for Shadow Accuracy scoring. Speaks in a warm, honest **"Wais na Nanay"** Taglish buying
  assistant persona with smart hybrid probing (skips questions already answered in `customers` /
  `customer_profiles`, blocks product pitching on overdue lay-aways, applies the lean-inventory
  rule where `shelf_stock = 0` is available/pre-order unless flagged in `supplier_stock_flags`,
  searches products by text, alias, and the 3,024 `product_image_embeddings`, looks up linked
  orders/tracking, and stages 1-click variant-only Draft Orders). **Meta Send permission is still
  pending**, so `auto_send_enabled = false` and all 6 topic rules stay in `draft_only` mode
  (1-tap Copy for Business Suite on `/dashboard/simulator` and Live Chat `/dashboard/chat`),
  with a 1-switch Auto-Send path ready once Meta approves `pages_messaging`.
  - **Fixed in testing (2026-11-28):** product search missed exact items ("Magkano po rice
    barrel 25kg?" got "wala po sa listahan ko" while 10 were on the shelf). It now ranks by
    how many of the customer's words are in the product name, and knows Taglish words
    (kaldero → casserole / cookware, wokpan → wok, kawali, bigas → rice). Price questions now
    get the price first plus one question, as the persona requires.
  - **Create Order from a chatbot draft follows the Out at Supplier rule** like New Order:
    stopped items are blocked above what's left, other flags ask "Does the customer know
    and agree?" first. One draft makes one order, even if tapped twice.
  - **Live Pancake/Meta thread freshness check before take-back or send (built 2026-12-19):**
    before the 30-minute auto take-back fires or the chatbot drafts/auto-sends on an
    eligible thread (and again in `hasHumanInterventionDuringGeneration` if no local human
    reply is seen), `syncThreadMessagesLive` (`src/lib/services/chatbot/chatbot-live-sync.ts`)
    fetches the live conversation from Pancake (`getPancakeConversationMessages`, falling back
    to Meta `sync_messages`) and inserts any missing messages into `conversation_logs` (with
    `fb_mid` + ±120s echo dedup). `pickUnprocessedUnansweredCustomerLogs` also stops at the
    latest real agent/bot reply so a missed human acknowledgment (like `"Sige po maam"`)
    cancels take-back and prevents duplicate bot replies.
  - **Checked on real chats (2026-11-30, 40 questions from the past week, `scripts/chatbot-backtest.ts`):**
    policy answers (lay-away 20%, COD, installment requirements) were right. Fixed: it called
    every customer "Ma'am", men included, because `customers.preferred_honorific` defaulted to
    "Ma'am" on all 37,563 customers (cleared; it now uses the first name + "po"); it told
    customers it would "pass them to our Sales Copilot" (no internal terms now); it promised a
    refund before pickup (no promises now). The 167 FAQ suggestions from May were AI-made and
    wrong (open the parcel before paying, 50% lay-away down, walk-in shop), so they were
    dismissed; FAQs now: the core store policies + "no unboxing before paying" + office hours
    (from the staff's own order message), lay-away "no cancellation, non-refundable".
  - **Meta's chatbot quotes old prices (2026-11-30):** rice barrel prices went up ~Nov 16, but
    Meta's AI agent still quotes the old ones (25kg ₱1,590 vs ₱1,640). Ours reads the CRM price.
  - **Sales don't use Live Chat** (no reply sent from it in 30 days; they answer in Business
    Suite), so its "Generate AI Draft" button has never been used.
  - **Shadow mode on (owner, 2026-11-30).** Until then the chatbot had never run on a real
    chat (0 drafts). Now, while anyone has the dashboard open, it scans every 2 minutes
    (no background job, same as Copilot): for each chat Meta handed over that sales haven't
    answered yet, it saves a draft (nothing is sent), and when sales reply it saves their
    reply next to the draft to score it. Up to 3 drafts per scan, 300 a day. Why it matters:
    in the 72 hours to 2026-11-30, Meta handed over 52 chats; sales answered after a median
    of **7.7 hours**, and 28 had no reply yet. First drafts (6) were all "the team will check"
    hand-offs for order questions. Turn it off in the chatbot settings (Shadow scan).
  - **Replay test on past handovers (2026-11-30, `scripts/chatbot-replay-test.ts`).** Replays
    200 chats Meta handed to sales since Aug (50 a month), lets the chatbot draft the first
    reply and has a second AI grade it against what sales actually sent. Baseline: **51% good**
    (same as sales or better), 79% OK to send as-is, 35% only "the team will check". Weakest:
    price questions (43%): it often finds the product and price, then still hands off. Of the
    handovers checked, 7-19% a month got no sales reply within 48 h; median reply 5.3 h.
    Reports contain real chats: they stay local in scripts/reports.
  - **Installment terms FAQ (owner approved 2026-11-30; repeat-installment rule confirmed 2026-12-19):** half of the installment price as
    down payment (COD when the items arrive), the rest monthly over 3 months by GCash. Taken
    from sales' own replies: 268 of 280 installment quotes since Aug had half down, 238 had
    3 months.
    - **2nd+ / Repeat Installment = Cash Price (0% interest):** Once a customer has gotten and
      **fully paid** their 1st `Installment` order, their next (2nd+) installment is at **cash
      price (0% interest / walang tubo)**. Prior `COD` or `Lay-away` orders alone do **not**
      qualify. **All installments** (both 1st and 2nd+ cash-price installments) still require
      50% down payment (COD) + 3 months monthly via GCash. (`chatbot-customer-context.ts`
      exposes `hasCompletedInstallment`, surfaced in `chatbot-persona-prompt.ts`,
      `chatbot-answer-rules.ts`, `chatbot-answer-checker-prompt.ts`, `chatbot_settings`, and
      verified FAQs.)
  - **Library of past answers (built 2026-12-01).** `chatbot_past_answers`: 15,669 customer
    question -> sales reply pairs from Messenger since Aug (`scripts/build-chatbot-answer-library.ts`;
    full rebuild with --from). **New chats are added automatically**: the daily cron
    (/api/cron/recount-reminder, 9:30 AM and 12 PM) adds pairs answered since the newest one,
    looking back a day for context and for messages the sync saves late. Left out: Meta AI's replies, the page's automated
    greetings, photo/button-only questions, AI-formatted text, and anything with a phone,
    address, order #, GCash ref, tracking or email; customer names become [name]. Each draft
    gets the 4 most similar exchanges (one per distinct reply) as examples; their prices are
    old (catalog prices only) and FAQs/store policy win. Replay with it: **54% good** (price
    43% -> 54%), OK to send 75%: a small gain, within run-to-run noise (25 better, 19 worse).
    The bigger problem left is hand-offs: about a third of drafts only say "the team will
    check" where sales simply answered. No vector index: an exact search over ~16k rows
    takes 30-60 ms (Supabase is on a paid plan; add an index past ~100k rows).
  - **The persona decides how, past answers decide what (owner, 2026-12-01).** The chatbot is
    the Wais na Nanay buying assistant (warm, honest, sulit-first, 1-2 probing questions,
    Best Fit / Wais Budget / Upgrade picks). Past sales answers only tell it which facts,
    policies and details to give and what sales usually ask next; it must not copy sales'
    templates, greetings or emoji price lists word for word.
  - **Fewer hand-offs (2026-12-01).** Replay: only "the team will check" 32% -> 13%, OK to send
    74% -> 83%, "different" 37% -> 24%, good 51% -> 54% (price questions 53% -> 59%). What
    changed: escalating no longer empties the reply (it answers what it can and hands off only
    the rest; complaints, refunds and payment disputes stay a warm acknowledgement); catalog
    prices are today's prices (no "checking the latest price"); it works out installment (half
    down by COD, the rest over 3 months) and lay-away (20% down) quotes itself; FAQs for
    warranty ("7 days replacement", what sales say) and shipping fee (system-generated at
    booking, paid to the rider). Product search: falls back to the last chat lines when the
    customer names nothing ("Hm po"), matches whole words ("nito" had found a BP Monitor kit),
    and product aliases work (the lookup read a wrong column and never matched; "Wokpan / Kawa
    ni Ms. D" now finds "Stainless Steel Wok with Takip"). Drafts lose markdown (Messenger
    shows ** as-is). Still open: re-asks what the customer already said (43 of 196), misses one
    of several questions (39), wrong product (11), drafts ~2.5x longer than sales' (median 358
    vs 136 characters; the 2-5 line rule is only an instruction).
  - **Which ad the customer clicked (2026-12-01).** Many customers open with "Hm po" or "How
    much is it?" right after clicking a Click-to-Messenger ad. Meta sends the ad (title, photo,
    ad id) as `referral`, but the webhook dropped it. Now the facebook-webhook function saves
    it in `messenger_ad_referrals`; when the customer names no product, the chatbot searches
    with the ad title and photo (then the earlier chat lines), and the prompt says which ad it
    was (clicked in the last 7 days). Webhook deployed 2026-12-01 1:15 AM. If no rows appear
    after ad traffic, Meta isn't
    sending referrals: turn on the `messaging_referrals` webhook field in the Meta app.
    **Checked 2026-12-01 10:35 AM: 0 saved.** 155 of 179 customer messages since the deploy came
    in through the background Graph sync, not the webhook (Meta's AI agent is the main
    receiver), including all 11 ad openers ("Can you check the price of a product?", "Get
    offers"...), and the sync has no ad data. Meta's AI usually names the ad's product in its
    first reply, and the chatbot's search falls back to those chat lines, so this is covered.
  - **Pancake Ad Attribution & Post Comments (Level 1 + Level 2, 2026-12-12).** Pancake's
    `GET /conversations/{id}/messages` returns `ad_clicks` (`ad_id`, `post_id`, `inserted_at`)
    and `activities`, while `/ads` and `/posts` resolve campaign names, captions, and creative
    photos (with `comment_paging` stripped so no Facebook tokens are ever stored). On live
    inquiries, `syncPancakeAdReferralForPsid` caches and saves ad attribution to
    `messenger_ad_referrals` (`source = 'pancake_api'`) so the AI Sales Chatbot knows when a
    customer came from an ad and which product they clicked. Live Chat (`/dashboard/chat`)
    shows **From Ad** badges, an inline **Ad & Post Activity** strip, a right-panel **Activity**
    tab, and a **Comments** tab (`pancake_post_comments`) where the AI Sales Chatbot drafts both
    a **Public Comment Reply** and a **Private PM** (e.g. price inquiry or *"mine"* → public
    reply + Messenger PM via `private_replies` / `reply_inbox`, logged to `conversation_logs`).
    Comment auto-reply and auto-PM default to OFF and require `Master Auto-Send` ON.
  - **Re-asking fixed (2026-12-01).** The chatbot got the customer's last 6 messages of the day,
    already-answered ones included, under "latest message", so it re-sent prices and missed
    that the newest message was only "thanks". Now it gets only what our page hasn't answered
    (since sales or Meta's AI last really replied; "I've connected you with our team" doesn't
    count) plus up to 14 earlier lines (2,600 chars max via `trimEarlierTranscript`) marked as already handled, and rules: answer every new
    question, don't repeat or re-ask what the chat shows, "hm" = the product discussed last,
    "thanks / pm nalang" gets a short closing. Replay: good 54% -> 61%, OK to send 83% -> 86%,
    "team will check" 13% -> 7%, re-asks 44 -> 31, median draft 358 -> 307 characters. Still
    open: a 2nd or 3rd question is sometimes dropped (49 of 198). The chatbot now lists every
    question it finds before writing the reply: dropped questions 49 -> 38, good 61% -> 63%.
  - **Vague product words use the product the chat was about (2026-12-01).** "Magkano bawat set",
    "tong 38cm", "yung malaki", "may takip?" name no product, but they matched random sets, any
    38cm item or table sets. Now, when the customer's words name no product (`namesAProduct`), the
    search uses the customer's sizes plus the newest chat lines first (sizes from price lists
    stripped, up to 10 keywords), so "tong 38cm" after a Ha121 wok list finds the 38cm Ha121 wok.
    Replay (199): good 56% -> 63%, product questions 25% -> 38%, price 55% -> 62%, wrong product
    13 -> 9, missed questions 43 -> 33, OK to send 91%. **Specs are a data gap:** height,
    diameter, thickness and steel grade aren't in the product descriptions, and sales rarely
    answered them in chats either, so the chatbot says the team will confirm. Adding dimensions
    to the descriptions of the most-asked items (rice barrels, woks, steamers) would fix this.
  - **The page's automated messages aren't sales replies** (found 2026-11-30): "Hi X! Please let
    us know how we can help you", "Hi X! We wanted to follow up…" and "…replied to your
    automated welcome message" (~28k since Aug) are now treated as Meta noise. Before, they
    could make the chatbot think sales had taken over (so it stayed quiet), and they counted
    as replies wherever sales reply speed is measured. Also "Hi X, Meron po ba kayong
    additional question?" and a holiday "Get Updates" broadcast (2026-12-01; 1,454 library
    pairs rebuilt without them).
  - **Sales Chatbot Escalation Handoff (2026-12-12):**
    - Stays 100% silent while **Master Auto-Send** is OFF (Shadow Mode).
    - When Master Auto-Send is ON and the bot escalates (`shouldEscalate`), has low confidence (`< minConfidence`), or hits a `draft_only` topic (when `escalate_draft_only_topics = true`): re-checks for human takeover, auto-pauses the bot on that chat, sends the polite holding reply via Pancake/Meta (using the safe photo-prompt reply only when `applyUnverifiedPhotoGuard` actually replaced an unverified price guess; never auto-sending raw unvetted drafts), stages a deduplicated `chatbot_escalation` Copilot card (unless a high-visibility CRM action card was already staged; checklist-only cards do not suppress it) with multi-account `assignee_ids` and open orders, logs `source = 'crm_chatbot'` in `chat_handover_watch` (without abandoning older open `meta_ai` rows for the same PSID), and optionally pings Telegram.
    - **Left-side floating bar & inline Pancake reply:** `ChatbotEscalationPill` (`N chat(s) need reply`) opens `chatbot_escalation` cards without blocking the screen. Sales' inline `Send Reply` box starts blank (Owners see unvetted AI drafts as a read-only reference with an explicit **Use draft** button), sends via Pancake, and closes the card as handled (`replied_to_customer`), or auto-closes when Sales replies in Business Suite/Pancake.
    - **Owner Test Escalation Handoff:** on `/dashboard/simulator`, sends a holding reply & stages a card to the owner's test PSID without pausing the test PSID. The test card goes **only to the owner who ran it** (a test chat has no customer, so the card used to go to every sales agent), and the test writes no handover-watch row (it would raise a real "no reply" alert 2 shift hours later).
    - **Draft-only topics + Auto-Send (Claude review, 2026-12-12):** with **Hand Off Draft-Only Topics** ON (the default), every topic still on Draft & Copy Only gets the holding reply once Master Auto-Send is ON. While all topics are draft-only (all 6 were on 2026-12-12), turning on Auto-Send would make the bot answer nothing itself: every handed-over chat gets "Sandali lang po…" and the bot pauses 12 h. The settings card warns about this, and turning on Master Auto-Send asks a second time. Set topics to Auto-Send first, or turn the hand-off switch off.
    - **One handover alert per chat:** a chat Meta handed over and the chatbot then escalated keeps two watch rows (both are checked for a reply), but the owner pop-up shows one alert per chat, and dismissing it closes both rows.
  - **Answer Checker (2026-12-18; Shadow Mode active):** Before any chatbot draft is sent, a two-layer checker verifies facts: (1) free deterministic rules (`chatbot-answer-rules.ts` — catalog/FAQ/customer prices, lay-away 20% / installment 50%+3mo / warranty 7d / official GCash numbers, unauthorized payment/order/delivery/discount promises, stopped/waiting-restock items, overdue lay-away pitch, pure hand-off warn) and (2) one short Gemini 2.5 Flash call (`chatbot-answer-checker.ts`, `thinkingBudget: 0`, `temperature: 0`, 8s timeout, skipped when Layer 1 already holds, on fact-free replies, on fixed-text paths, or past the daily cap). Starts in **Shadow** (`answer_checker_mode = 'shadow'`): labels drafts in Shadow Queue and Live Chat without changing what is sent; owners switch Off / Shadow / On on `/dashboard/simulator` with 7-day accuracy and cost tracking. When **On (`enforce`)**, a held reply becomes a **soft escalation** (holding reply to customer, draft + `"Answer checker: ..."` reason on the agent card, never auto-sent).
  - **Outbound Product Photo Sending (2026-12-20):** When a customer asks for a photo/picture/look of a matched catalog product that has an indexed image (`HasPhoto=yes`), the chatbot can attach up to 4 catalog product photos (`send_photo_product_ids`) instead of escalating to sales. Images over Pancake's 500 KB limit are resized via Supabase `/storage/v1/render/image/public/` and sent sequentially one per `sendPancakeInboxMedia` call (with Meta `send_image` fallback) before the text reply. If all photos fail to send, it falls back to a soft sales escalation instead of sending a broken photo promise. Video requests or missing catalog photos still escalate to sales.
  - **Reporting a bot mistake (owner, 2026-12-18: "they will just report, the easiest way possible").**
    Sales and owners tap **Report Bot** (header) or **Flag bot** wherever the bot's words show: Live Chat,
    a bot draft, a chatbot handoff card (reply box), and the 24-hour follow-up pop-up. Then **paste a
    screenshot (Ctrl+V) or tap what went wrong, and Send**: a screenshot alone is enough (it is filed as
    "Other"), the chat is optional (opened from a chat it is already picked; else recent bot chats, the
    agent's own customers first, or search any Messenger name, Meta AI chats included). The server attaches
    the chat (the messages up to the flagged reply, so a late report still shows what the bot answered) and
    the bot's reply or follow-up message. Screenshots stay in the private `chatbot-report-screenshots`
    bucket. A double tap within 3 minutes doesn't file it twice. Owners review in **Owner To-Do** (`Review
    chatbot reports`) → `/dashboard/simulator?tab=reports` (Save as FAQ, Mark Fixed, Dismiss, PII-masked
    **Copy Reports for AI**). **Fixed / Dismissed sends the reporter a bell** with the owner's note, and the
    dialog shows **Your reports** (waiting / fixed), so nobody has to ask "did you see it?".
    Since Auto-Send is off (2026-12-18), customers only see **Meta AI**: most reports for now will be Meta AI
    answers seen in Business Suite (screenshot + "Meta AI issue").
  Full context, Meta transfer rules, and API usage status:
  `docs/handover/2026-11-28_wais_na_nanay_inquiry_chatbot_context.md`.

## Closing the sale and follow-ups (owner, 2026-12-01; built 2026-12-01)

- **Why:** closing is where sales are weakest (owner). Since Aug, 308 customer messages said
  they were undecided ("pag-iisipan ko", "pm nalang", "ipon muna", "tanong ko muna asawa ko");
  sales' most common answer was "Sige po mam, message ka lang po kapag ready na kayo", which
  ends the sale. Offering lay-away ("20% down, hulugan kahit kailan") fits these buyers best.
- **We can't measure yet which chats become orders:** most chat customer records aren't linked
  to the customer on their orders (name matching found only 57 orders from 11,719 price askers).
  Linking chats in Live Chat is what will let us measure closing.

Owner decisions (2026-12-01):

- **Nanay's pick:** when a customer is undecided, the chatbot gives ONE clear recommendation with
  the reason ("Kung ako po sa inyo, yung 34cm kasi...") and one easy next step (reserve with
  lay-away, a choice question, or the missing order details). One nudge per reply; after a clear
  no it thanks them and stops. No discounts.
- **Never urgency**, not even when a supplier flag is real: no "maubusan", "ilan na lang",
  "ngayon lang", "price going up". The prompt forbids it and a filter in code removes any that
  slips through (`withoutUrgency` in chatbot-reply-engine.ts).
- **Option A 3-stage follow-ups inside Facebook's 24-hour window (updated 2026-12-13, zero Meta AI dependency):**
  - **Touch 1 (~2h high-intent / ~3h standard):** warm Wais na Nanay check-in on the exact item asked about.
  - **Touch 2 (~10h high-intent / ~20h standard):** **Tailored Product Recommendation** — picks 1 in-stock (`shelfNumberOf() > 0`, no active Out-at-Supplier flag, not recently bought) alternative or natural pairing + catalog product photo + exact price (**no product links/URLs** until reviewed by owner).
  - **Touch 3 (~21.5h, high-intent `ready` / `deciding` / `budget` ONLY, `>= 6h` after Touch 2):** ultra-short zero-pressure closing door-opener. Cold `asked`/`thinking` leads stop at Touch 2.
  - Quiet hours remain 9 PM–8 AM PHT; stops immediately if the customer replies, orders, complains, or has an overdue lay-away.
  - **They went out late (Claude review, 2026-12-23):** the scan ran last in the 1-minute cron, on whatever time was left (usually none), so only ~6-12 follow-ups were drafted an hour and Touch 1 reached customers 18-23 h after their last message (Dec 21: 51 expired unsent, 6 of 72 customers got a 2nd touch). It now starts alongside the chatbot scan with its own 25 s (one run per 3 minutes, up to 5 drafts each).
- **Delivered via Pancake (1-click Send via Pancake or controlled Auto-Send):** Sales can send directly from the follow-up pop-up (with optional Stage 2 catalog photo toggle), or Copy + Mark Sent. Auto-Send only fires when **both** `auto_send_enabled` (Master Auto-Send) and `followup_auto_send_enabled` are ON in `/dashboard/simulator` (guarded by live Pancake sync, real-reply & recent-human-followup checks, active session-pause & open Copilot/escalation card blocks, and same-family product matching). While Auto-Send is ON, Sales pop-up & Messenger Desk → Follow-ups surface only failed sends (`delivery_error`) instead of nagging on auto-queued rows. Touch 1/2/3 reply rates and 7-day orders/revenue are tracked on `/dashboard/simulator`.

How it works (built 2026-12-01):

- **Chatbot rule 12** (chatbot-persona-prompt.ts): choosing -> Nanay's pick; budget worry ->
  lay-away 20% of the cash price / installment / a cheaper fit; "pag-iisipan / tanong ko kay
  mister" -> a 2-3 line summary to show at home + one easy step; ready -> ask only for the missing
  details. A plain "thanks po" after being helped still gets just a warm goodbye.
- **Follow-up pop-up** ("Follow up before the chat window closes"): open dashboards run a scan at
  most every 3 minutes (`chat_followups`, `chat-followup-scan.ts`). A chat qualifies when our page
  (sales or Meta's AI) replied last, the customer's last message is 3-24 h old, and the customer
  asked about price/size/terms or said they're deciding. Skipped (saved once as "skipped"):
  complaints, customers already ordering or ordered (sent phone/address, ask about delivery, or our
  page confirmed the order), and overdue lay-aways (Wais na Nanay never pitches to them). The card
  shows what the customer said, "window closes in 2h 40m", and a Wais na Nanay draft (editable,
  Copy). Buttons: **Sent**, **Customer ordered**, **Not needed** (the last two also stop the
  next-day nudge). It closes by itself when the customer replies or the window ends. "Later"
  hides the pop-up 30 minutes.
- **Who gets it:** the agent Meta assigned the chat to ("This chat was assigned to X"), matched by
  first and last name: Jessa Dalangin - Vergara -> jessa vergara, Czarina Almondia Suyat -> Czarina
  Suyat, and **"Jhey EM" is Jan Marie Sabado** (owner, 2026-12-01; `META_AGENT_ALIASES` in
  chat-followup-rules.ts). Chats with no Meta assignee go to all sales agents.
- Results: replay (198 past handovers) with the playbook: 98% of drafts for customers still
  deciding end with an easy next step, 1 of 198 graded pushy, OK to send 88%. "Good vs sales" went
  63% -> 57%, mostly because the chatbot now offers lay-away where sales let the customer go (by
  design). Dry run on 2026-12-01 morning chats: 8 follow-ups (price questions that went quiet),
  6 order/delivery chats skipped.
- Indexes added on `conversation_logs` (created_at; customer_psid + created_at): the candidate
  query took 4.9 s (over the API limit), now 50 ms.

## Store credit (owner, 2026-11-10)

- **Who can use store credit:** Sales agents and owners (everyone who can log payments). Customers order through Messenger, so sales agents apply it on their behalf.
- **Credit from unverified/pending payments:** Allowed. When used, the app shows a warning badge ("Credit came from a payment not yet verified by owners") and sends a bell notification to owners so they can verify the source payment.
- **Leftover credit on SPX orders:** SPX orders should not have leftover credit put on the order as shipping fee; any remaining credit stays untouched in the customer's store credit balance.
- **Historical gap orders (18 orders):** Will be corrected after owners review the dry-run summary.
- **Ledger table:** Approved; SQL script will be provided for owners to run in Supabase SQL editor.
- **Order cancellations:** Kept as manual adjustment by staff for now.
- **SPX shipping fee paid with store credit:** When a sender/OFW wants the receiver to pay ₱0 at delivery (Non-COD), staff use "Add SPX SF" on the Order Detail page. The SF is added to the order's shipping fee and total, deducted from the customer's store credit as a Verified Store Credit payment, and `shipping_payment_type` is set to `'free shipping'`. If store credit is less than the SF, the leftover credit covers part of the fee, and the remainder is added to the order's balance due for the customer to pay (by GCash before Verify Shipping; otherwise the courier collects it from the receiver).
  - **The SF is added to the COD at SPX booking, not by our file** (found 2026-11-10: SPX collected more than the balance on 2,284 of 2,502 COD orders; a paid lay-away sent with ₱0 COD was collected ₱410). So for free-shipping orders the SPX file's delivery instruction says "FREE SHIPPING: SF already paid … do not add SF", and Verify Shipping warns. Whoever books in SPX must not add the SF.
  - Add SPX SF works **once, before the order ships** (2026-11-10).
  - The SPX file never asks the courier to collect more than the order still owes, so a payment logged after Verify Shipping lowers the COD (2026-11-10).


## Inventory staff activity history (staff request, built 2026-11-25)

- Inventory staff can check what they did on **My Activity** (`/dashboard/inventory/my-activity`, in the top-level menu right under **Recount**) and see a **My Activity Today** card on their Dashboard.
- **Staff see only their own activity**, automatically combined across all accounts belonging to the same person (e.g. Jas's three accounts, Tess's two, Edric's two). **Owners/Admins** can view **All Inventory Staff** (default), **My Activity**, or any individual staff member.
- Covers existing warehouse actions retroactively: picking (`Picked`, `Picked (with issue)`, OS items, borrowed stock, resolved issues), Second Check (`Photo`), packing (`Packed`, `For Shipping`, `Shipped`), receiving and stock adjustments, shelf counts (Guardian, Recount/Pabilang, Picker, Procurement Sheet) with shelf-match scoring, manual `3C ⇄ 4A` transfers, customer & supplier return events, tasks & notes done/replied, and bus shipments.
- **Confidentiality:** supplier names, unit costs, refund amounts, and receipt photos are excluded server-side (`GET /api/inventory/activity`).

## Sales AI Transition & Silent Baseline Scorecard (owner, 2026-11-30; phase 1 built)

- **Why:** As Meta AI, the Wais na Nanay inquiry chatbot, and the Messenger AI Copilot absorb routine Q&A and CRM encoding, sales agents shift from chat clerks to **Suki Account Managers** (2–4 full-cycle agents, shared Business Suite inbox with Meta auto-assignment + agent-owned orders).
- **Goal: bot first, sales as higher-level support (owner, 2026-12-17).** The sales chatbot should
  carry most conversations; an agent steps in only when the bot can't handle it. The owner's reply
  rules (not built yet): the bot answers what it knows; what it doesn't know, it says so and passes
  to the customer's agent or the sales team; while that waits it keeps answering other questions it
  knows (mentioning that the earlier one is still with the team); and when it does something (e.g.
  passes a request on), it tells the customer what it did. Not decided yet: which topics it may
  answer on its own.
- **Our chatbot replaces Meta's AI agent (owner, 2026-12-18).** The owner's own check rated our
  sales chatbot the same as or better than Meta's AI agent, so our bot becomes the first to answer
  and sales are tier 2. Not switched yet. Our bot is still built to wait for Meta's hand-over
  ("Only after Meta transfer" is on), so if Meta's AI is turned off first, **no one answers new
  chats**. Order: (1) "Only after Meta transfer" OFF, (2) the topics the bot may answer set to
  Auto-Send, (3) Master Auto-Send ON, then (4) turn off Meta's AI agent in Business Suite. Also
  check: Business Suite still assigns each chat to an agent ("assigned to X through an automation"
  sets the customer's agent), and the Sales Scorecard's handover reply speed counts Meta transfers
  only, so it goes empty after the switch.
- **Handing the chat back to the bot (owner, 2026-12-17; built 2026-12-17).** An agent's reply no
  longer closes the chatbot's handoff card. The card asks **Bot can continue** (the bot answers the
  customer from now on) or **I'll keep this chat** (the bot stays quiet for the human-pause hours,
  12 by default, extended by each agent message). If the agent taps nothing, the bot takes the chat
  back once a customer message has waited **30 minutes** after the agent's last reply with no answer
  (owner: 12 hours was too long for a bot-first setup), and closes the card. Not on chats with an
  open complaint, refund, cancel or payment card (though an untouched `payment_proof` card stops
  blocking auto take-back and bot replies once a real human agent has replied in Messenger after
  the card was created — fresh unacknowledged `payment_proof`, `order_cancel`, `damage_or_complaint`,
  and sensitive escalation cards still block), or a chat Meta never handed to us. A card the agent
  replied on but never answered closes after 12 hours.
  - **2026-12-20 clarification (Bot-First / Human Tier-2):** Routine human replies only cool down
    the bot for **30 minutes** (`HUMAN_REPLY_COOLDOWN_MINUTES = 30` in `meta-thread-state.ts`),
    never locking out the bot for 12 hours. The longer `human_pause_hours` window now applies ONLY
    when an agent explicitly taps **I'll keep this chat** (`Agent keeps chat: ...`), manually pauses
    the bot, or on hard Tier-2 escalations until the sensitive card is closed. Business Suite
    automated welcome greetings (`"Hi, Magandang Buhay!..."`, `"Hi <Name>! Mabuhay!..."`) are
    treated as system noise (`META_NOISE_PATTERNS`) so they never trigger any pause.
- **Soft handover while a question waits (built 2026-12-18; Shadow Mode active).** Unknown
  specs, unfound items, unclear photos, and draft-only topics are **soft** escalations: the bot
  does **not** pause the session, keeps answering other questions it knows, sends its draft +
  hand-off line on `auto_send` topics (or the holding message once per pending set on draft-only),
  tracks pending questions on `chatbot_sessions.pending_handoff_json` (cleared on real agent reply,
  hand-back, or 12h), gives one reassurance per nudge set then stays silent, and appends
  code-built assurance lines for soft escalations and Copilot staged actions (never "done /
  confirmed / payment received"). Complaints, damage, refunds, payment proofs/disputes,
  cancellations, angry customers, and Community Standards transfers stay **hard** escalations
  (pause + holding reply + card). Owner approved (2026-12-18): Taglish assurance/reassurance
  wording, ~2h reminder cadence, and 12h expiry (re-asking after 12h starts a fresh handoff). Still
  open for the owner: which topics may switch from `draft_only` to `auto_send`.
  **Review fixes (Claude, same day, before Auto-Send is on):**
  - **Draft & Copy Only means "not allowed to send yet", not "can't answer".** All 6 topics are
    draft-only, so every shadow draft had become a hand-off: "Naipasa ko na po sa sales team…" was
    added even to a fully answered price question, the question was saved as pending, and the next
    message told the AI not to answer it. Now in Shadow Mode a draft-only topic is a normal draft;
    only questions the bot really can't answer (it escalates, low confidence, AI failed) are pending.
    With Auto-Send ON a draft-only topic gets the holding reply once, then the bot stays quiet on
    those topics until an agent replies (it used to add "Ipapasa ko rin po ito…" to every message,
    "salamat po" included); the card is extended and Telegram pings once per pending set.
  - **A nudge that also asks something new isn't a nudge** ("update po? magkano yung 30kg?"): the new
    question is answered. Decided from the customer's own words, not only the AI's `about_pending`.
  - **The AI's escalation reason never reaches the customer.** It is written for staff in English
    ("Customer wants exact wall thickness…"); "tungkol sa …" lines use the customer's own question or
    "unang tanong ninyo".
  - **"Payment completed" hand-off is hard only for the photo.** It is the chat's last Meta transfer,
    so it stayed on every later message: a price question after paying paused the bot 12 hours.
  - **"Legit po ba kayo? baka scam" is a question, not a complaint** (soft). Only accusations ("na-scam
    ako", "scammer kayo", "nabudol") are hard.
  - **Bot-first API-cost shortcuts (built 2026-12-23):** Three zero-accuracy-loss guards in `chatbot-burst-shortcuts.ts`: (1) **Fast-route payment receipts** — photos flagged `payment_completed` or with a receipt/payment caption (and no product/terms question or cancel/edit intent) skip the Chatbot LLM + Answer Checker and hand straight to AI Copilot with the code-built payment holding line; bare `[Sent a photo]` without `payment_completed` never fast-routes. (2) **Skip AI Answer Checker on unsent drafts** — Layer 1 free deterministic rules still run, while Layer 2 Gemini calls are skipped for `hard`-escalation holding replies, `draft_only` topics, and below-`min_confidence` drafts (all live `auto_send` drafts above threshold, including soft-escalation drafts, stay fully AI-checked). (3) **Skip pure thank-you / sticker closings** — bursts made strictly of gratitude closings (`"Salamat po"`, `"Thank you"`, stickers/emojis) with no real photo, no active order draft, and no pending confirmation question mark both Chatbot and Copilot logs done with 0 LLM calls; bare confirmations (`"Opo"`, `"Yes po"`, `"Ok po"`, `"Sige po"`, `"Noted po"`) are never skipped.
- **Sales Messenger Desk & Folded Handoff Cards (built 2026-12-18):**
  - **One shared left pill stack & Sales Messenger Desk:** Every minimized left-side pill (`FloatingPillStackProvider` / `FloatingPill`) sits in one non-overlapping stack ordered by priority. A single **Sales Messenger Desk** pill (tabs: **Needs reply / Follow-ups / Checks**) replaces the old chatbot handoff pill; its label counts only urgent checks + chats needing a reply + due follow-ups (even for owners). A handoff the agent already replied on counts as **to give back to bot** (only Bot can continue / I'll keep this chat is left), not "needs reply" (Claude review, 2026-12-18). Urgent Messenger Check and Follow-up pop-ups still open on their own, and after **Later** they render no separate pill (their count stays in the Desk pill). Hidden on AI Checks, Tasks, and the Approval Queue.
  - **One card per customer & sensitive-card hand-back block:** When a chat has both an open `chatbot_escalation` card and another Copilot card in the queue, the handoff part folds into the most urgent Copilot card (**"Also waiting on your reply"** + collapsed Pancake reply box + **Bot can continue / I'll keep this chat** on the handoff card's own ID). Closing the host card never closes the handoff card; pending questions clear when a real agent reply is logged (Business Suite, Pancake, or Live Chat). **Bot can continue** is disabled while any open `payment_proof`, `order_cancel` or `damage_or_complaint` card (or hard-escalation card) from the last 72 hours is in that chat, not only when the host card is one: the same rule the server refuses with `409` (Claude review, 2026-12-18). **I'll keep this chat** always works. A folded handoff still shows under AI Checks → **Needs Reply** (it used to drop out of that filter).
  - **AI Checks merged into Sales Messenger Desk (2026-12-19):** For Sales, the sidebar **Messenger Desk** button (with live Checks + Follow-ups badge) replaces the old AI Checks link and opens the Desk directly; `/dashboard` is always the clean Overview (legacy `/dashboard?tab=ai-checks` links auto-open Messenger Desk for Sales or redirect Owners to `/dashboard/approval-queue`). Inside the Desk, **Checks** supports inline category filter chips (auto-resetting to `All` if a category empties), **Show all** toggles past 15 cards in **Needs reply** and **Checks**, a **Refresh** button, and the payment-proof pending-edit/new-order warning (`View New Orders` / `View Edits`), while `/dashboard/approval-queue` remains intact for Owners/Admins.
- **Copilot Queue Is Not Graded:** `/dashboard/approval-queue` and AI Checks are strictly time-savers and AI training tools — sales are **never** graded on clicking `✓ Tama / ✎ Edit / ✗ Mali` so they never rubber-stamp live orders or corrupt AI accuracy. Owners can use **Clear Stale (> 24h)** to clear untouched dry-run cards cleanly without affecting accuracy or mistake lessons.
- **Owner-Only Silent Baseline (Reports → Sales Scorecard, `GET /api/reports/sales-performance`):** Hidden from Sales & Inventory (`403`) during the 2–4 week calibration baseline before exposing self-service metrics or adjusting incentives. Tracks:
  1. **Volume & Current Incentive Reference:** shipped sales (`salesAmount()` excl. SF), AOV, Big Items (`₱1,600+` excl. Gold/Jewelry category — never excluding `"Gold"` color variants), Perfume Kits (`₱100/kit`), and current ladderized estimate (`0.4% ≥ ₱310k` + Big Items `₱130k / +₱65k @ 2%/3%/3.5%`). Incentive rules stay unchanged until AI auto-send and Copilot pop-ups actively reduce workload.
  2. **Receivables & *Hulugan* Health (3-Band):** **Unshipped Lay-away AR** and **Delivered Installment AR** are shown in separate columns so stale historical balances don't distort lay-away health. Bands: **Green** (not past `next_due_date`, or paid ≤ 30 days), **Amber / Needs Nudge** (1–14 days past due or 31–45 days silent), **Red / Stalled** (15+ days past due or 46+ days silent). Also tracks period collections, lay-away completion rate (30–180d cohort), and drill-down rows.
  3. **Customer Retention (Suki):** repeat-buyer order share, 90-day post-layaway re-order rate, cancel/RTS rate, and **Finished Lay-aways Ready to Re-Pitch** (completed last 60d with no new order yet).
  4. **Chat Handover & Task Responsiveness:** reply speed after Meta AI transfers (`"Your AI agent transferred this chat to you…"`) measured strictly during shifting hours (**8:00 AM – 9:00 PM PH**), open `< 24h` vs. missed `> 24h` unanswered transfers (with **Open Chat** links for owner spot-checks), and internal `staff_tasks` turnaround.

## Customer-account sales assignment (owner, 2026-12-01; built 2026-12-01)

- **Assigned for life on the customer account:** Every customer belongs to one assigned Sales Agent (`customers.assigned_agent_id` / `assigned_agent_name`). Sales staff do not touch or process orders for customers assigned to another sales agent (blocked in New Order, Edit Order, Customer Detail, and Layaway Review).
- **Auto-assigned by Meta (sticky):** When Meta Business Suite logs `"This chat was assigned to <Name> through an automation."` or `"<Who> assigned this conversation to <Name>."`, the database trigger (`trg_auto_assign_customer_from_meta`) maps the Meta alias (`meta_agent_aliases`) and stamps `customers.assigned_agent_id` **only when `assigned_agent_id IS NULL`**. Once a customer has a CRM owner, Meta never overwrites it.
- **Past sales agents (owner, 2026-12-01):** Joan Marquina Acosta, Paula Hernandez Andal, Lyzel Marquez (also "Lyzel M. Hernandez", "Lyzel Marquez-Hernandez"), "mh dv", Chael Bean-Sta Ana and Reynaldo Magbitang Jr no longer work here. They are left out of `meta_agent_aliases` on purpose, so customers Meta last gave them stay unassigned until a current agent is assigned by Meta, makes their first order, or an owner assigns them.
- **Admin/Owner-only reassignment:** Only Admins/Owners can assign or reassign a customer (`PATCH /api/customers/assignment`, Customer CRM, Customer Detail, and Live Chat dossier). Reassigning writes an audit row (`customer_assignment_logs`) and optionally transfers **open/unshipped** orders and pending Copilot/follow-up cards to the new owner; historical shipped, completed, cancelled, and returned orders are **never** altered so past commissions never shift.
- **CRM customer owner wins all routing:** Messenger AI Copilot checks, 24-hour chat follow-ups, ship holds, pick-skips, RTS returns, Out at Supplier prompts, Bus SF prompts, order notes to `"Sales agent"`, and new orders all route to the customer's CRM owner first (falling back to the order's `sales_person_name` or Meta assignee only when unassigned).
- **Temporary Sales Shift Coverage — Phase 1 (Holiday / Reliever Mode, 2026-12-23):** When only one sales agent is on duty (holiday, sick leave, day off), Owners/Admins can grant time-bounded, auto-expiring coverage (`sales_coverage_grants`, managed on **Users & Staff** `/dashboard/users` and via the **Holiday Coverage** button on **Customers** `/dashboard/customers`).
  - **Permanent ownership & sales credit stay untouched:** `customers.assigned_agent_id` never changes, and new orders / approved Web Shop orders for covered customers stay credited to the original owner (`orders.sales_person_id`), with an `order_logs` audit row (`Order Created (Shift Coverage)`) naming who encoded it.
  - **Phase 1 scope (Core Transactions Only):** Unlocks Customers, Customer Detail, Orders (incl. legacy orders where `sales_person_id` differs from customer owner), Order Detail, New/Edit Order, Customer Profile API, Store Credit, Merge/Split/Move Payment, Web Shop Orders, and on-demand Copilot Order Badges & Queue (`mode === 'queue'` / `orderScope`). **Excluded on purpose** to avoid pop-up overload: automatic Copilot pop-ups, 24h Follow-ups, Handover Watch, RTS/Ship Hold/Bus SF pop-ups, Staff Tasks/`fb_clips`, Lay-away Review, CRM SMS, Sales Dashboard KPIs, and Commission Report.
  - **Meta / Pancake operational checklist:** On solo shifts, switch the Meta Business Suite / Pancake inbox filter to **All** so assigned chats from absent agents don't stay hidden outside the CRM. Answering them never overwrites permanent CRM ownership (`trg_auto_assign_customer_from_meta` only fills `IS NULL`).

## Pinduoduo Phase 1: Scan-to-Unbox, Split-to-Merge & Refund Guard (2026-12-01)

- **Split-to-Merge tracking (`inbound_packages` → `inbound_parcels` → `inbound_parcel_items`):** One Pinduoduo order often splits into multiple China domestic boxes, and PH logistics merges multiple PDD orders from different suppliers into one consolidated PH waybill (e.g. J&T `910661361587`). `purchase_orders.tracking_no` and `platform_order_no` remain untouched for backward compatibility.
- **Scan-to-Unbox (`/dashboard/inventory/pdd-unbox`, Admin + Inventory staff):** Mobile-first receiving using phone camera barcode scanning (`html5-qrcode`) and compressed proof photos stored in the private `unboxing-proofs` bucket (signed URLs only).
  - **Staff confidentiality & blind count:** For non-management staff (`app_metadata` roles), supplier names, unit costs, PHP loss values, and PDD order numbers are stripped server-side. Unverified items use blind counting first, with an instant red proof-photo prompt if a submitted count turns out short. Owners/Admin see expected qty and 1-tap `Exact Match` / `Short` / `Wrong Item` / `Damaged`.
  - **Delta-safe stock & shelf sync:** Only good `received_qty` increments `product_warehouse_stock` (`3C`/`4A`) and `shelf_stock` via `increment_warehouse_stock` + `RESTOCK` / `receipt_correction` movements (matching `Received today`, zero double-counting on edits). `damaged_qty` and `wrong_item_qty` stay off-shelf.
  - **Split-box toggle:** Marking an item `Waiting on another split box` pauses refund claim creation until the remaining box arrives.
- **7-Day Refund Guard (`/dashboard/inventory/pdd-disputes`, Owner/Admin only):** Automatically opens `pdd_dispute_claims` + `order_issues` (`purchase_discrepancy`) on shortages, wrong items, damage, or `missing_from_bag` parcels (`fault_party = 'consolidator_ph'`) with a 7-day after-delivery deadline (Red `< 48h`, Amber `< 5d`, Green `≥ 5d`), proof photo gallery, 1-click **Copy Dispute Packet (EN/ZH)**, and an Owner Dashboard **"Only you can do these"** alert (`pdd_disputes`, red when `< 48h` urgent).
- **Unarrived Aging Radar (`/dashboard/inventory/pdd-aging`, Owner/Admin only):** 4 actionable tabs (`Overdue Past ETA`, `No Tracking > 3d`, `Split-Box Waiting`, `In PH Bag — Pending Unbox`) plus **Quick-Link Intake** to paste & auto-classify PDD order #s, China tracking #s, and PH waybills onto open `china_import` POs.
- **Passive Chrome Extension (`extensions/pdd-sync/` → `POST /api/inventory/pdd/extension-sync`, Owner/Admin only):** Passively reads PDD order/logistics JSON responses while the owner browses `mobile.yangkeduo.com` in Chrome (zero automated clicks/requests) and syncs Order #s, split China tracking #s, merged PH waybills, and delivery status into `inbound_packages` / `inbound_parcels`.
- **4A = Owners' home / PDD unboxing → 1-tap `4A → 3C` handoff (owner, 2026-12-02):** Owners unbox Pinduoduo bags at home (**4A** = `UNIT2`), so **PDD Scan-to-Unbox** defaults to **4A**. Completing a 4A bag marks it `ready_for_3c` (clearing those PO lines from Jas's Receiving queue so staff never recount them) and surfaces it under **"Ready at 4A — Bring to 3C"** on both Receiving and Scan-to-Unbox. When Al brings the box to **3C** (`UNIT1`), staff tap **Delivered to 3C** once (`transfer_package_4a_to_3c` → `execute_stock_transfer`) to move only that bag's verified good pieces to 3C without touching other 4A stock (full 4A warehouse turnover is still pending).
- **Unbox rules after the 2026-12-04 review** (`scripts/migrations/2026-12-04_pdd_unbox_fixes.sql`):
  - **One order's split boxes share its lines.** Opening, scanning or linking a 2nd box of an order already in the bag adds no copy of its lines (before, every refresh pulled the next split box in with a full copy, so the uncounted copy became a false "missing from bag" claim). Count the pieces from every box together on the one line.
  - **Uncounted bag lines follow the PO line.** If the line was received elsewhere (Receiving / Bulk Receive), the bag no longer expects it (found: bag 910640563142 expected 49 pcs of a PO line already received 50/50; counting it would have added the stock twice).
  - **Counts land on the bag's own warehouse** (4A, or 3C after the handoff), never the warehouse picker on the screen.
  - **4A → 3C never moves more than 4A holds:** picks already move 4A pieces to 3C when the shelf drops below 4A, and those aren't moved twice.
  - **Complete Bag:** a box nobody opened is "Missing from Bag" (consolidator); a line nobody counted in a box that was opened is **Short** (merchant). Tapping it again (now "Update Bag Status") opens no second claim and rings no second bell. Hidden after the handoff.
  - **A box already in another opened bag** can't be linked or scanned into a new bag (it stays where it was counted).
  - **Receive Product on an item already on the bag's list but not counted yet** (staff can't see its expected qty under blind count): no direct entry; "Go to that line" and count every box there.

## Payment Integrity, Tracking Uniqueness, SPX Remittance & Dispatch Gates (2026-12-02)

- **Payments only through `payments`:** `Edit Order` never raises `amount_paid` when switching an order to `Full Payment` (all payments must go through `Log Payment` or `Store Credit` so `payments` rows always exist).
- **Verify Shipping unpaid / SF-only guard:** `VerifyShippingDialog` (`verify-shipping-cod-guard.tsx`) blocks setting `Paid items, SF only` or lowering courier COD below `suggestedItemCod(order)` while the order still has an unpaid balance (and highlights available `store_credit`), unless an Owner/Admin checks the override and enters a reason (logged to `order_logs`).
- **Duplicate tracking prevention:** `tracking-validation.ts` blocks reusing courier waybills (`SPEPH…`, J&T/Flash/LBC codes) across active non-cancelled orders in `Mark Shipped`, `Missing Tracking`, `Order Create/Edit`, `SPX Upload`, and `Courier Sync` (shared non-courier labels like `BUS:`, `CARGO:`, `WALK-IN`, `LALAMOVE` are allowed; same-customer combined shipments require explicit confirmation in `Mark Shipped`).
- **SPX Remittance hardening & Multi-Box tracking:**
  - `useSPXUpload` maps `-B1`/`-B2` tracking numbers onto each `boxes_config` entry; `useSPXRemittance` / `spx-remittance-processor.ts` records per-box `remittance_status` (`remitted` / `rts`), `cod_remitted`, and `sf_refunded` (displayed on Order Detail via `OrderBoxesSummary`).
  - Remittance upload now flags **RTS Detected** (Full RTS vs Partial Box RTS, with 1-click **Open RTS Case** without auto-restocking before warehouse inspection), **SF-Only Unpaid** (never books SF pass-through COD as an item payment), and **Duplicate Tracking** (skips auto-posting instead of crediting the first order). Positive net fee refunds are never booked as expenses, and the bogus COD-shortfall `Processing Fee` logic was removed.
  - **How much of an SPX COD is the order's payment (Claude review, 2026-12-16):** SPX adds its quoted
    shipping fee to the COD at booking, but the fee it bills later is often different (or it added none).
    So the fee is never subtracted from the COD: the order is paid up to what it owes. A box with a saved
    item COD (Verify Shipping, since Dec 2) is capped at that amount. A parcel whose COD is no more than
    SPX's fee (+₱10) while the order owes over ₱50 more is **SF-Only Unpaid** (nothing posted). Found on the
    Oct 30 file: subtracting the fee would have left 808 fully paid orders owing ₱5-50+. The Dec 1 file
    lists all shipping fees as lump rows with no tracking #, so this only matters for older-format files.
- **Payment & Remittance Audit (`/dashboard/accounting/unpaid-shipped`, Owner/Admin only):** 4-tab audit view (`Unremitted Shipped >10d` with batch settle for J&T/Flash/LBC COP, `Unlogged Paid / SF-Only`, `Unapplied Store Credit` with 1-click apply, and `Duplicate Tracking`), surfaced as a `payment_audit` row on **Owner To-Do**.
- **Non-SPX / Walk-In / Installment DP Dispatch Gates:** `dispatch-payment-guard.ts` + `DispatchPaymentGateDialog` gate `Shipped` / `Completed` transitions when Walk-In orders are unpaid, when non-SPX Installment orders are missing their downpayment, or when Lalamove/Bus orders have unpaid item balances (requiring payment, rider COD/COP confirmation, or Owner/Admin override; Bus SF collected post-shipment is never blocked).

## Merging orders for combined shipping (owner, 2026-12-09)

- **Why:** When a customer has multiple open orders that Edric packs together into shared boxes for SPX (so the warehouse only prints one sheet with one QR code), staff previously copied items into one order by hand and left the others dangling or bounced payments through Store Credit (which caused Elvis A. Boniog's duplicate open orders and phantom store credit).
- **1-click atomic Merge Orders (`POST /api/orders/merge` → `merge_orders` RPC):** Available on the **Orders** page (tick 2+ orders → `Merge Orders`), on **Customer Detail** (`Merge Orders`), and on **Order Detail** (`Merge Orders`).
  - **Who can merge (including paid orders):** Sales (for their own assigned or unassigned customers) + Owners/Admins. Inventory-only staff cannot merge.
  - **Same-stage pre-shipping only:** Unpicked orders (`Pending Payment`, `Processing`, `Waiting for Stock`, `On-Hold`) merge into `Pending Payment` (if all were `Pending Payment`), `Waiting for Stock` (if all were `Waiting for Stock`), or `Processing`. Packed `On-Hold` orders belong to the picked group (partially packed `On-Hold` orders are blocked). Picked-group orders (`Picked`, `Picked (with issue)`, `Photo`, `Packed`, `For Shipping`, or packed `On-Hold`) merge into `Picked (with issue)` (if any open `order_issues` remain), `Picked` (if any was only `Picked`), or `Photo` (`Packed` / `For Shipping` / `boxes_config` orders revert to `Photo` and clear `boxes_config` / `shipping_verified` / `is_packed` so Edric re-boxes everything onto one waybill). Mixing unpicked and picked orders, or merging tracked (including `boxes_config` tracking) / bus-assigned / open-return / shipped orders, is blocked.
  - **Payments move directly (no Store Credit bounce):** Non-`Rejected` `payments` re-point directly onto the surviving order (preserving GCash reference numbers, receipt photos, `Verified` / `Pending` status, and dates). Totals preserve `creditApplied` gaps, and `amount_paid` is capped per order at `total_amount` before summing. Installment months and `next_due_date` carry over onto the surviving order.
  - **Zero `shelf_stock` drift & zero fake put-back tasks:** `merge_orders` bypasses `trg_shelf_sync_order` via transaction-local `app.merging_orders = 'true'`, folds `shelf_stock_order_picks` onto the surviving order, consolidates `order_items` (keeping `0`-cost lines separate from priced lines) / `order_issues` / `procurement_request_sources` / open `staff_tasks` / `order_priority_events` / pending Copilot cards / `payment_discrepancies`, transfers or releases `order_ship_holds` cleanly (updating unmerged ship-together siblings), cancels absorbed orders with `Merged into #<TARGET>` (zeroing their financial columns after snapshotting originals to `order_logs`), and runs `sync_order_shelf_picks` on the surviving order.
  - **One combined sheet:** `OrderFormPrint` prints a `★ Combined order — replaces the earlier sheets` banner and shows `Collection (COD)` based on `balanceDue` (with `Total` / `Paid` when partially paid), and `MergeOrdersDialog` offers a 1-tap **Print Combined Form** button right after merging.
  - **RTS-reshipped orders can now merge (2026-12-10):** When a whole-order RTS resend (`reship` → `outcome_done`) moves back to `For Shipping`, `prepareOrderForReship` archives any old failed `tracking_number` (both on `orders` and inside `boxes_config`) into `order_logs` and `customer_return_events` and clears it from the order so it can be merged with a new order via `Merge Orders`.

## Splitting an order (2026-12-10)

- **Why:** the reverse of merging: part of an order is ready (or goes to another address /
  recipient) and the rest waits. Before, staff split by hand and moved payments around
  (#AD23218 → #94A1CFC).
- **Split Items** on Order Detail (Sales for their own or unassigned customers, Owners): tick
  the items and how many pieces move. One database step (`split_order`) does everything or
  nothing.
- **Same stages as merging:** only orders not shipped yet, with no tracking #, no bus plan and
  no open return. At least one piece stays on the original. The new order keeps the original's
  order date, sales agent (the customer's CRM owner first) and sale type (can be changed:
  COD / Lay-away / Full Payment / Installment), and can ship to another address.
- **Money:** each line keeps its per-piece discount. The new order gets 1% insurance only if
  ticked. The **shipping fee and any store credit used stay on the original**. Part of what was
  paid can move to the new order: at least what the original no longer needs (a paid order
  can't stay overpaid), at most what the new order costs. Payments move as linked shares of
  the same transfer (same GCash reference), never through store credit; anything left over
  beyond both totals goes to store credit.
- **Audit fixes (2026-12-10):** a payment that also paid the shipping fee or a late penalty
  (one GCash for items + SF) can move its **item part**; the fee part stays on the original with
  the SF. Before, such a payment couldn't move at all (#467E0D8: one ₱2,151 GCash with ₱464.30
  SF), so the paid items went to store credit and the new order looked unpaid. An order showing
  more paid than its payments add up to can't be split until the payments are fixed. The new
  order never inherits **free shipping** / **paid items, SF only**: its SF is ₱0 (the SF stays on
  the original), so the SPX file would tell the rider not to collect an SF nobody paid. Its
  shipping type is set at Verify Shipping.
- **Audit fixes, part 2 (2026-12-10):**
  - **The paid share follows the items by default** (as much of the new order as was paid). A
    lay-away "pauna" used to start at ₱0 moved, so the early item became a lay-away with nothing
    paid: not picked (under 90% paid) or, as COD, collected again by the rider. "Keep on #…"
    still moves only the minimum. A new lay-away under 90% paid gets a warning in the dialog.
  - **Bus mark and hold:** if the original is marked for bus, **"New order goes by bus too"**
    starts ticked (same bus and station; unticked = it ships by courier). If the original is on
    hold, **"Keep the new order on hold too"** starts unticked (a split is usually to ship part
    now); ticked, it gets the same hold, and a ship-together group adds it to "Ships with …".
  - **Installment:** the original's monthly amount is shared by each order's part of the total
    (same number of months). Dividing the balance by the term was wrong: the balance can still
    hold the unpaid half down payment (#FB8F4A7: ₱3,080.50 balance, ₱510 x 3).
  - An order with a **discount on the whole order** (not on its items, e.g. a return waiver)
    can't be split: the split rebuilds totals from the items and would drop it. Ask the owners.
  - The dialog shows the same limits as the database (only the item part of payments can move).
- **Warehouse:** picked pieces and missing (OS) reports move with the items (OS pieces move
  first), so shelf stock doesn't change and no put-back task is made. A **packed** order goes
  back to **Photo** (both orders) and must be boxed again. If the original was printed or
  picked, it shows under "Orders changed after printing" so the form is reprinted.
- **Audit fixes, part 3 (2026-12-10):**
  - **Moved pieces aren't put back.** On "Orders changed after printing" a split line says
    **Moved to #new** (not "Removed"), and for a picked order: "Moved pieces belong to #new now:
    keep them with that order, don't put them back on the shelf" (they stay picked for the new
    order; putting them back would leave it empty). The reprinted form says "MOVED TO #new: keep
    with that order" instead of "REMOVED: don't pack".
  - **Print both forms:** after a split the dialog stays open with **Print both forms** (the
    original's updated form + the new order, which was never printed), **Open #new** and Done.
  - A **Picked** order stays Picked (old packing data from an earlier pack, e.g. #FA740D4, is
    cleared but doesn't skip the photo check); only Photo or later goes back to Photo.
  - Missing (OS) reports move with their item in any status (2 live orders had one while
    On-Hold / Photo).
  - Payments Log: a payment that is one share of a transfer (one GCash for several orders, or a
    split payment) is compared with the whole transfer for **Amount ≠ OCR**, so split halves
    aren't flagged red.


## Moving a payment between orders (2026-12-12)

- **Why:** when a customer has two separate orders and asks to apply what they already paid on one order (e.g. a lay-away still waiting on missing items) onto another order that is ready to ship first, doing Merge → Split would cancel an invoice and change Order #s / QR codes.
- **Move Payment** on Order Detail (Sales for their own/unassigned customers, Owners): moves part or all of an order's logged item payments directly onto another unpaid open order of the **same customer** in one atomic database step (`public.move_order_payment` via `POST /api/payments/move`), with zero Store Credit bounce, zero cancelled orders, and unchanged Order #s / QR codes.
- **Rules & safeguards:**
  - Source order must be pre-shipping (`Pending Payment` through `For Shipping`), with no tracking # (order or box), not assigned to a bus shipment, and no blocking open return case (nor on the target order). Fee-tagged portions (`SF`, `Penalty`, `Tip`), legacy `[Tip / Keep the change` notes, `[SPX Shipping Fee covered by Store Credit:` rows, and `SPX COD Remittance` rows stay on the source order; only movable item payments up to `LEAST(amount_paid, total_amount)` move (excess already credited to store credit cannot be double-spent).
  - Whole payment rows re-point `order_id`; partial rows split cleanly while preserving `transfer_id` and `transfer_amount` so Payments Log `Amount ≠ OCR` and GCash statement matching stay exact.
  - If a `COD` target reaches `₱0` balance, staff can optionally switch it to `Full Payment` (checkbox defaults on; strictly gated on `COD` hitting `₱0` in the RPC); `Lay-away` / `Installment` targets keep their payment type, and hitting `₱0` triggers `checkNewlyPaid`.
  - If the source order drops back to owing a balance while `shipping_verified` or `Free Shipping` / `Paid items, SF only` was set, `shipping_verified` is automatically reset so Verify Shipping re-checks it. Both orders log `Payment Moved Out` / `Payment Moved In` in `order_logs` (shown in Order Activity & Notes).


## Warm Suki Acknowledgement & Privacy-Safe Life Notes (owner, 2026-12-10)

- **Warm suki storekeeper, not an AI companion (Meta ToS compliant):** The Wais na Nanay chatbot stays strictly scoped as Negosyanteng Pinoy's buying assistant (within the 24-hour window, with human handoff). When a customer shares a personal/life moment without asking a product question (or says `"pass muna"` with a personal reason), it acknowledges warmly in 1–2 natural Taglish lines with **zero forced upsell or lay-away pitch**. When they share a life moment *and* ask a product/buying question, it gives 1 warm line first and then engages the full Buying Assistant (probing + Best Fit / Wais Budget / Upgrade picks). For off-topic/distress messages, it never acts as a therapist or open-ended chat buddy, never asks prying personal questions, and gives 1 brief kind line with zero selling.
- **Privacy-safe life notes (`chatbot-life-notes.ts`):** Chatbot turns and Customer Persona runs extract only buying-relevant practical takeaways (`negosyo`, `family`, `occasion`, `home`, `budget`, `gentle_care`) and **never** store raw medical diagnoses, hospital stays, marital disputes, or debt gossip (enforced by prompt rules + server-side `RAW_SENSITIVE_DETAIL_RE` sanitization).
- **Shelf-life & visibility:** Time-bound notes carry `relevantUntil` (default `+21d` for `occasion`, `+30d` for `gentle_care`) and automatically stop injecting into prompts once expired. Notes are stored in `chatbot_sessions.buyer_needs_json.lifeNotes` (for unlinked leads) and merged into `customer_profiles.life_clues` (for linked customers), visible to staff in Live Chat (`ChatbotDraftBanner`), Simulator (`ChatbotBrainInspector`), Shadow Queue, and `CustomerPersonaCard` (with 1-tap `×` removal).

## Cancelled Order Refunds & Store Credit Cash-Out (owner, 2026-12-12)

- **Owner/Admin only (`isManagementUser`):** Recording cash/e-wallet refunds is restricted to Owners and Admins via `/api/orders/refund` and `/api/customers/store-credit/refund`, backed by atomic `FOR UPDATE` Postgres RPCs (`record_cancelled_order_refund` and `refund_customer_store_credit` in `scripts/migrations/2026-12-12_atomic_refund_rpcs.sql`).
- **Cancelled Paid Orders:**
  - During cancellation (`CancelOrderDialog` / `order-cancel-service.ts`), owners can choose **Refund now** (`refund_now`) with Refund Amount (full or partial), Method (`GCash`, `Maya`, `Bank Transfer`, `Cash`, `Other`), and Reference / Receipt # to immediately log the payout without creating store credit.
  - On any already-cancelled paid order (`/dashboard/orders/[id]`), `Record Refund` (`RecordOrderRefundButton`) logs full or partial payouts up to `amount_paid - alreadyRefunded - alreadyCredited`, and is blocked if the order was already issued store credit (`cancelled_order` / `returned_on_cancel`), marked `already_handled`, or uses a duplicate reference #.
  - Expense category: `Customer Refund (cancelled order)`. Excluded from P&L and Owner Dashboard `Net Profit` operating expenses (`isExcludedFromOperatingExpenses`, since `Cancelled` orders are already excluded from sales) and **included** in Cash Flow (by `expense_date`) as cash out.
- **Customer Store Credit Cash-Out:**
  - On `/dashboard/customers/[id]` (`CustomerDetailHeader`), `Refund Store Credit` (`RefundStoreCreditDialog`) atomically locks the customer row, verifies `store_credit >= amount` (no zero-clamping), deducts the refunded amount in `store_credit_entries` (`reason = 'store_credit_refund'`), and logs an expense under `Customer Refund (store credit cash-out)` plus `audit_logs` in one transaction.
  - Excluded from P&L and Owner Dashboard `Net Profit` operating expenses (to avoid double-counting when the customer's prior overpayment/return was already booked) and **included** in Cash Flow (by `expense_date`) as cash out. (Distinct from `Customer Refund (store credit)` on returns, which is P&L-only / non-cash.)

## CRM Two-Way SMS Hub via SMSGate (2026-12-13)

- **Why:** Meta enforces a 7-day human-agent messaging window, while 174+ open installment orders and 271+ lay-away orders have valid Philippine mobile numbers. Routing SMS through **SMSGate** (`api.sms-gate.app/3rdparty/v1`) on a single dedicated Android phone with an All-Net Unli Text SIM enables two-way replies and promo broadcasts without NTC Sender ID delays.
- **Role scoping (`app_metadata`):**
  - **Owner/Admin:** full access to all customers/threads, Installment Follow-Up Queue, 2-Way SMS Inbox, Promo Broadcasts, and **SMSGate Settings** (including Live vs Dry-Run toggle, SIM 1/2, daily send cap, pacing delay, cooldown days, quiet hours, `sales_can_send_promo`, Test Connection, Sync Webhooks, and Send Test SMS).
  - **Sales agents:** strictly scoped server-side to customers assigned to them (`customers.assigned_agent_id`) or customers with active orders assigned to them (`orders.sales_person_id`). Cannot access Settings or another agent's threads.
- **Safety & carrier rules:**
  - Defaults to **Dry-Run (`live_sending_enabled = false`)** until the Owner links the Android phone and turns Live Sending ON.
  - Inbound replies hit `POST /api/webhooks/sms` (verified via HMAC-SHA256 `X-Signature` + `X-Timestamp` or `?secret=`), ignore non-mobile shortcodes/alpha senders (`GCash`, `8080`, `Globe`), match the customer by mobile, create a bell notification for the assigned agent, and automatically mark `customers.sms_opted_out = true` on `STOP` / `UNSUBSCRIBE` / `TIGIL`.
  - Promo blasts hard-skip opted-out customers, pause during Manila quiet hours (default 21:00–08:00), enforce `daily_send_limit` + `pacing_ms` between sends, and warn on URLs (blocked by PH telcos) and emojis (70-char Unicode split).

## Messenger Product-Link Ordering & Hybrid Verification (Option A, 2026-12-13)

- **How it works:** Both Sales Agents (`Send Product Link` in Live Chat or `Copy Shop Link` on Products) and the Wais na Nanay Chatbot (when `shop_links_enabled = true`) can send HMAC-signed `/shop/p/[id]?t=...` links in Messenger. Customers open the mobile-first `/shop` storefront without logging in, pick exact child variants, browse/add multiple items to cart, choose COD / Lay-away / Installment / Full Payment, and submit directly into the CRM staging table `messenger_shop_orders`.
- **Staging before POS (zero phantom stock/procurement impact):** Submitted web orders do **not** create a real `orders` row, lower `stock_level`, or enter Procurement Need-to-Buy / Picker until approved.
- **Privacy on link forwarding:** Signed tokens never send raw phone numbers or addresses to the browser. Returning *suki* buyers see only a masked saved-details option hydrated server-side on submit.
- **Instant Messenger summary & chatbot verification:** On submit, the server sends a formatted Taglish Order Summary to Messenger via Pancake (`sent_by_bot: true`) asking the customer to reply `CONFIRM` (or provides an `m.me` tap-to-confirm fallback if outside Meta's 24-hour window). Wais na Nanay classifies `CONFIRM` → `customer_confirmed` (or `needs_attention` if phone/address/flags need review) and Sales/Owners tap **Approve → Create POS Order** in Live Chat, Customer Detail, or `/dashboard/orders/web-orders`, which creates the POS order and sends a final Messenger confirmation.
- **Review fixes (Claude, 2026-12-16, before the first live web order):**
  - **A "no" inside a yes isn't a cancel.** "Confirm po, wag na po yung insurance" and "Sige, hindi na po ako
    magpapalit" were read as cancellations. Now only a plain no ("Wag na po", "Cancel nalang") cancels; a no
    mixed with a yes or a change request marks the order **needs attention** for sales.
  - **Chats sales (or Meta AI) are handling:** a customer's "no" there may answer something else sales asked,
    so the web order is never cancelled from it: it is marked needs attention and the agent gets a bell.
    In chats the bot handles, a cancel still cancels the web order, and the agent now gets a bell too.
  - **A reply never undoes an approval:** the bot changes a web order only while it is still open and not
    converted (it waits 60-90 s before reading a message, and sales may approve in that time).
  - **Cancel or change after CONFIRM is still caught**; a second "ok po" after confirming is ordinary chat.
  - **No follow-ups after a web order:** a customer who sent a /shop cart (open, confirmed or converted)
    doesn't get the Touch 1/2/3 "interested pa po ba?" messages.
  - **Prices that changed since the customer ordered:** Approve asks first (old vs new prices); the order
    uses today's price, so tell the customer. The Messenger "Na-process na po" message quotes the real
    POS total.
  - **Installment web orders** get the usual terms: half down (COD), the rest over 3 months.
  - **A phone match alone doesn't link the chat.** OFWs order for family with the receiver's phone: the order
    goes on the receiver's customer record, but the buyer's Messenger is linked to it only when the name
    matches too (owner rule: auto-link needs phone + name).

## All Notifications Page & Owner Action Tasks (owner, 2026-12-14)

- **Full Notification History (`/dashboard/notifications`):** The Bell dropdown shows the latest 20 items (with the exact unread count) and a sticky **See all notifications** link at the bottom. `/dashboard/notifications` supports searching, filtering by status (`All`, `Unread`, `Action needed`, `Read`), category, and date range, opening full details, and a 1-click **Add to My Tasks** button.
- **Discrete Owner Action Tasks (`owner_cancel_request`, `owner_refund`, `owner_action`):** When staff submit a **Paid order cancel request** or a discrete **Refund / Credit shortfall** alert that is not already tracked in `OwnerTodoCard`, the system creates a deduplicated shared task for the `Owners` team (`team = 'owners'`). It pops up in `StaffTaskPopup`, appears in the owner's **My tasks** (`Tasks` badge + top of `/dashboard/tasks`), exposes a 1-click **Decide Cancel (Store Credit / Refund)** button on cancel requests, and auto-closes as **Done** once the order is cancelled or the refund is recorded.


## Customer Pick-up (owner, 2026-12-19)

- **Separate from Courier Pick-up:** `For Pick-up` (`/dashboard/for-pick-up`, labeled **For Pick-up (Courier)**) remains exclusively for SPX-synced parcels waiting for the SPX rider. Prepared orders waiting for the customer or a buyer-booked rider use **`Customer Pick-up`** (`/dashboard/customer-pick-up`).
- **Second Check required:** Every `Customer Pick-up` order must pass **Picker → Second Check (`Photo`)** first (`Checked → Customer Pick-up` on `/dashboard/verify`, or from `Photo`, `Packed`, `For Shipping`, `Order Detail`, or `Orders`). Picker and checker still cannot be the same person. Orders already carrying an SPX/courier waybill cannot switch to `Customer Pick-up` until the courier booking is cleared.
- **Covers Walk-in & Lalamove/Grab + Expected Pick-up Date:** Staff pick the mode (`walk_in` or `lalamove_grab`), set `pickup_expected_date` (default today, with 1-tap Today/Tomorrow), and optionally add pick-up notes.
- **Stock & Priority List:** Entering `Customer Pick-up` keeps pieces committed off `shelf_stock` (just like `Packed`), clears the order from the Priority List and Procurement Need-to-Buy, auto-releases active ship holds, and auto-completes prior open fulfillment tasks. Cancelling from `Customer Pick-up` returns pieces to `shelf_stock` and creates the put-back task.
- **Release → `Completed` with Payment Gate:** Tapping **Mark Picked Up** runs `evaluateDispatchPaymentGate`: Walk-in orders require full payment (Cash via Cash Box or GCash/Bank) unless overridden by Owner/Admin; Lalamove/Grab orders allow rider COD/COP confirmation or Owner/Admin override. Online payments logged while in `Customer Pick-up` do not auto-complete the order before physical handoff.
- **Overdue Reminders:** Daily cron (`remindOverdueCustomerPickups` in `/api/cron/recount-reminder`) creates one `customer_pickup_overdue` task for the customer's assigned Sales Agent (fallback: order's sales rep → Owners) once `pickup_expected_date < today` (PHT), stamped via `pickup_reminded_on` so it only alerts once per day and auto-closes when rescheduled, moved back, or picked up.
- **Released but still owing (Claude review, 2026-12-23):** a Lalamove/Grab release on "rider collected COD" (or an owner override) completes the order with the balance still owed and no ship date, so no list showed it (40 older walk-in / Lalamove orders owed ₱129k this way). The Payment & Remittance Audit now lists any Completed order with no ship date that still owes (not installment / lay-away) 3 days after completion, and Owner To-Do counts those from the last 60 days.

## Sales Chatbot Staff Non-Working Days & Holiday Schedule (owner, 2026-12-23)

- **Configuration (Chatbot Settings → Staff Non-Working Days & Holidays):** Recurring **Closed on Sundays** toggle (default ON) plus custom dated entries — either **Full Day Off** (single day or date range up to 14 days) or **Half-Day / Custom Hours** (`openFrom`/`openUntil`, 24h PHT) — and an optional custom off-day holding reply supporting `{resume_date}` and `{reason}` placeholders (`chatbot_settings.staff_off_sundays`, `staff_non_working_days_json`, `off_day_escalation_message`).
- **24/7 Replies with Smart Off-Day & Half-Day Wording:** The sales chatbot continues answering prices, specs, FAQs, recommendations, and order-intake 24/7. During a half-day's open hours it knows the exact cutoff and next resume date; once a half-day cutoff passes or on full non-working days (PHT), escalation holding replies, payment-proof/order assurance lines, and pending-handoff reassurances automatically tell customers when staff return (8am–5pm).
- **Cache-Safe Prompt & Checker Grounding:** Schedule context (today's open/half-day/closed status, exact resume date, and upcoming custom off-days/half-days within 14 days) is injected into `userPrompt` only — keeping `systemInstruction` byte-for-byte stable for Gemini explicit context caching — and passed to Layer 2 Answer Checker `STORE FACTS` so closure/resume mentions are grounded.
- **Paused SLA & Stuck-Card Timers:** Handover Watch (`shiftMinutesBetween` honors half-day windows, pushes 4 PM / early-close no-order deadlines to the next working day, pauses due alerts at half-day cutoff / full off-days) and Tier-2 stuck-card 4h owner alerts pause on Sundays, full off-days, and after half-day cutoffs (7-day lookback).

