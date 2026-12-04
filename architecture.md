# NegoPinoy CRM POS — Architecture Guide

> **For AI assistants**: Read this file first before making any code changes.
> It explains how this system is organized, what each module does, and where to find things.

---

## System Overview

**NegoPinoy CRM POS** is an internal business management system for NegosyantengPinoy.Ph.
It is a **Next.js 15 monolith** (App Router) backed by **Supabase** (PostgreSQL + Auth + Storage).

It combines the following business domains into one application:

| Domain | Status | Description |
|---|---|---|
| **Orders / POS** | ✅ Production | Order creation, tracking, status management |
| **CRM** | ✅ Production | Customer management, payment terms, collections |
| **Inventory** | ✅ Production | Stock tracking, procurement, restocking, batch receiving |
| **Accounting** | ✅ Production | Payments, expenses, recurring costs, SPX remittances |
| **Reports** | ✅ Production | Sales, P&L, AR, commissions, procurement sheets |
| **Shipping** | ✅ Production | SPX courier integration, packing, pick-up management |
| **AI Layer** | ✅ Production | Receipt OCR parsing, marketing copy, Inventory Guardian watchdog & anomaly resolution |
| **Chatbot** | ⏳ Planned | Not yet implemented |
| **E-commerce Website** | ⏳ Partial | Separate Vite app in `/website` |

---

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 15 (App Router, React 19) |
| Language | TypeScript |
| Styling | Tailwind CSS + shadcn/ui (Radix UI primitives) |
| Database | Supabase (PostgreSQL) |
| Auth | Supabase Auth |
| Storage | Supabase Storage |
| AI | Google Genkit + Gemini |
| Forms | React Hook Form + Zod |
| Charts | Recharts |
| OCR | Tesseract.js + Google Vision (via Genkit) |
| PDF | pdfjs-dist |
| E-commerce | Vite + React (separate app in `/website`) |

---

## Folder Structure

```
/src
  /app                    ← Next.js routes (thin shell, minimal logic)
    /dashboard            ← All protected dashboard routes
      /orders             ← Order list + order detail pages
      /products           ← Product management
      /inventory          ← Inventory sub-routes
      /accounting         ← Accounting sub-routes
      /customers          ← Customer management & CRM Email Sender (/email)
      /suppliers          ← Supplier management
      /reports            ← Report pages
      /pack               ← Packer app (warehouse use)
      /for-shipping       ← Shipping queue
      /for-pick-up        ← Pick-up queue
      /packed-orders      ← Packed order management
      /approval-queue     ← AI approval queue
      /simulator          ← AI simulator
      /chat               ← Chat history
      /users              ← User management
      /settings           ← App settings
    /api                  ← Server-side API routes
      /crm                ← CRM email sending endpoints
      /inventory          ← Inventory API endpoints
      /payments           ← Payment processing (OCR)
  /components             ← UI components
    /dashboard            ← Dashboard-specific components
      /accounting         ← Accounting dialog components
      /crm-email          ← CRM Email Sender components (Selector, Composer, Preview, History)
      /inventory          ← Inventory dialog components
      /orders             ← Order panel components
      /reports            ← Report components
    /ui                   ← shadcn/ui base components (DO NOT EDIT)
  /hooks                  ← Shared React hooks
  /lib                    ← Core utilities
    /supabase             ← Supabase client setup
    /schemas              ← Zod form validation schemas
  /types                  ← ⭐ CENTRALIZED TYPE DEFINITIONS (see below)
  /ai                     ← AI flows (Genkit)
    /flows                ← Individual AI flow files

/website                  ← Separate Vite e-commerce app (public-facing)

/scripts                  ← One-off utility scripts (NOT production code)
  /migrations             ← Data migration scripts
  /fixes                  ← Data fix scripts
  /audits                 ← Data integrity check scripts
  /reports                ← Report generation scripts
  /scratch                ← Experimental/temp scripts
  /tests                  ← Ad-hoc library test scripts

/docs                     ← Documentation and data files
```

---

## ⭐ Type System (IMPORTANT)

**All application types live in `/src/types/`.**

Always import types from `@/types`:

```typescript
import type { Order, Customer, Product, UserProfile } from '@/types';
```

| File | Contains |
|---|---|
| `user.types.ts` | `UserRole`, `UserProfile`, `AuthUser`, role helper functions |
| `order.types.ts` | `Order`, `OrderItem`, `PaymentRecord`, `OrderStatus`, `PaymentType` |
| `product.types.ts` | `Product`, `ProductVariation`, `StockBatch`, `Category`, `InventoryMovement` |
| `customer.types.ts` | `Customer`, `CustomerWithStats` |
| `supplier.types.ts` | `Supplier`, `ProcurementRequest`, `ProcurementBatch` |
| `accounting.types.ts` | `Expense`, `RecurringExpense`, `SpxRemittance`, `FinancialSummary` |

> For Zod **form validation schemas** (not runtime types), see `/src/lib/schemas/`.

---

## Role System

The app has 4 user roles stored in Supabase user metadata:

| Role | Access |
|---|---|
| `Owner` | Full access — inherits all roles |
| `Admin` | Full access — inherits Sales + Inventory |
| `Sales` | Orders, Customers, Products (read-only catalog lookup), Reports |
| `Inventory` | Products (catalog management), Inventory management, Procurement |

Role checks are done via `useUserProfile()` hook and helper functions in `user.types.ts` and `useRoleCheck.ts`.

### Product & Inventory Management Restrictions for Sales (updated 2026-09-25)

Sales users need to browse the product catalog to assist customers, look up prices, check stock availability, view product details, and view product history. However, they are **strictly prohibited from creating products, altering products, or modifying stock/inventory**:

1. **Product Creation & Upload**:
   - The "Add Product" (`AddProductDialog`) and "Bulk Upload" (`BulkUploadProductsDialog`) buttons on `/dashboard/products` are hidden from Sales users.
   - Guarded by `canManageProducts` (`isManagement || isInventory`).
   - `useProductSubmit.ts` and `bulk-upload-products-dialog.tsx` reject form submissions from non-management/non-inventory accounts with a "Permission Denied" notification.
   - In order creation (`useOrderDialog.ts`), `canAddProduct` is also restricted to `isManagement || isInventory`.

2. **Product Editing**:
   - In `ProductsTable.tsx`, the "Edit" action menu option is hidden for Sales users (leaving only "View Details" and "View History").
   - `ProductDialog` conditionally returns `null` when a user without product management privileges attempts to render or access the dialog.

3. **Adding Stock & Inventory Management**:
   - Sales users cannot add stock through direct restock (`/dashboard/inventory/restock`), bulk receiving (`/dashboard/inventory/receive`), or bundle assembly (`/dashboard/inventory/assemble`). Handlers in these pages enforce `canManageInventory` (`isManagement || isInventory`).
   - **Route Guard**: The entire `/dashboard/inventory/*` subtree is protected by `src/app/dashboard/inventory/layout.tsx`. If a user with only the `Sales` role attempts to navigate directly to any inventory route, they are blocked and redirected back to `/dashboard` with an "Access Restricted" alert.

### Reports tab access by role

The Reports page ([reports/page.tsx](src/app/dashboard/reports/page.tsx)) gates each tab on three derived flags: `isManagement` (Owner or Admin), `isSales`, and `isInventory` (has `Inventory` **and** is not Owner/Admin). Inventory staff see an operational subset — Processed Orders, Sales by Product, Stock Reconciliation, Stale Reservations, Packed Orders, and **Missing Tracking** (opened to Inventory 2026-08-04; the report carries no supplier or cost columns, so nothing confidential is exposed and they can enter tracking numbers inline). Management-only tabs: P&L, Sales by Person, Lay-away, AR, Cash Flow, Agent Compliance, and — since 2026-10-09 — **Purchases** and **Auto-Adjustments** (both were previously open to Inventory).

**Auto-Adjustments is hidden, not secured.** [discrepancy-report.tsx](src/components/dashboard/reports/discrepancy-report.tsx) has no API route: it reads `inventory_movements` straight from the browser's Supabase client, so the `isManagement` gate on the tab only removes it from the screen. The same rows are still visible to Inventory staff through **Inventory History** (`/dashboard/inventory/movements`), which is in their sidebar. Making auto-adjustments genuinely unavailable to staff would mean filtering that page too and, properly, row-level security on `inventory_movements`.

**Purchases tab is Owner/Admin only (changed 2026-10-09)**: the tab and its content are gated on `isManagement`, and both `GET /api/reports/purchases` and `POST /api/reports/purchases/record` return 403 to anyone else. The two paragraphs below describe the earlier staff-level view of that report (quantities and status, no supplier or cost); the `canSeeCosts` / `canSeeSuppliers` flags are still in `usePurchasesReport.ts` but no non-management account reaches them now. Inventory staff get their view of the day's buying from the Today's Purchases popup on Bulk Receive instead.

**Confidential-data rule for inventory staff**: supplier identities and purchase costs are hidden from them everywhere. The Purchases report enforces this in [usePurchasesReport.ts](src/hooks/usePurchasesReport.ts) via `canSeeCosts` (Owner/Admin only) and `canSeeSuppliers`, which drop the supplier and cost columns and swap the "By Supplier" view for a flat itemized list.

**Client-side hiding is not enough on its own** — it removes the columns, but the values still travel in the JSON and are readable in devtools. So the same rule is enforced **server-side** in [api/reports/purchases/route.ts](src/app/api/reports/purchases/route.ts) (added 2026-08-04): it resolves the caller's role from the Supabase session (`app_metadata`/`user_metadata`, **default-deny** — no session or a non-Owner/Admin role is treated as staff) and, for non-management callers, strips `supplierName`/`supplierId`, unit/total costs, the cost-source suggestions, and the suppliers dropdown list out of the response before it leaves the server. Note this endpoint otherwise has **no auth gate** (like the rest of the reports API) — the role check exists only to strip confidential fields, not to reject the request. Any new report shown to Inventory must not surface supplier or cost data, and any endpoint feeding one must strip it server-side rather than trust the UI to hide it.

---

## Database (Supabase)

Key tables (not exhaustive):

| Table | Description |
|---|---|
| `orders` | Order records |
| `order_items` | Line items per order |
| `payments` | Payment records per order |
| `products` | Product catalog |
| `product_variations` | Variant products |
| `stock_batches` | Inventory cost batches (FIFO) |
| `inventory_movements` | Stock movement history |
| `customers` | Customer records |
| `suppliers` | Supplier records |
| `supplier_pricing` | Per-supplier unit costs |
| `procurement_requests` | Stock reorder requests |
| `procurement_receipt_scans` | Saved receipt photo scans and line-item drafts |
| `expenses` | One-time expense records |
| `recurring_expenses` | Recurring expense templates |
| `categories` | Product categories |
| `notifications` | In-app notifications |
| `warehouses` | Storage locations (`UNIT1` Fulfillment Hub, `UNIT2` Reserve & Inbound) |
| `product_warehouse_stock` | Stock levels, shelf locations, and reorder thresholds per warehouse |
| `stock_transfers` | Internal stock transfer documents between warehouses |
| `stock_transfer_items` | Line items for internal stock transfers |

**Auth**: Uses `supabase.auth` — user metadata stores `first_name`, `last_name`, and `roles[]`.

### Product Variants: `name` vs `variant_name` (recurring bug source)

A variant is just a row in `products` with `parent_id` set. It has **two separate name columns** that must be kept in sync manually — nothing in the DB enforces it:

- `name` — the full display name (by convention `"${parentName} - ${variantSuffix}"`, e.g. `"18L Kaisa Villa Air fryer Oven - CASH BASIS"`).
- `variant_name` — just the short suffix (e.g. `"CASH BASIS"`), used by `ProductsTable.tsx` to label the row nested under its parent (`child.variantName || child.name`).

The product edit dialog (`product-dialog.tsx` / `useProductDialog.ts`) only exposes a single "Product Name" field, pre-filled with the full `name`. Editing and saving it used to write `name` only — `variant_name` silently went stale, so a renamed variant would keep showing its **old** name in the products list even though the rename "worked" (confirmed bug, fixed in `useProductDialog.ts`'s edit-submit path).

**The fix**: on save, if the product being edited is a variant (`parent_id` set) **and** the name actually changed (`core.name !== displayProduct.name`), `variant_name` is updated to match. The "did it actually change" guard matters — since Product Name always shows the *full* compound name, unconditionally syncing on every save (e.g. just editing price/stock) would overwrite an already-correct short `variant_name` like `"CASH BASIS"` with the full string every time.

**Known limitation**: this only keeps things in sync going forward. Variants renamed *before* the fix landed still show stale `variant_name` in the list until someone re-opens and re-saves that specific variant (which now correctly syncs it).

### `inventory_movements` schema mismatch (recurring bug source)

The real columns are `product_id`, `quantity_change`, `movement_type`, `timestamp`, `reason`, `supplier_name`, `unit_cost` — **there is no `previous_stock`, `new_stock`, `type`, or `user_id` column.** Several call sites were written against that wrong (more descriptive-sounding) shape and silently failed:

- `POST /api/inventory/procurement-request`'s "Option C: Auto-adjust Negative Inventory" insert.
- `POST /api/inventory/procurement/sync` (the per-row "Sync Stock" button's audit log).
- `discrepancy-report.tsx` (the Reports → "Auto-Adjustments" tab) — read the same wrong column names, so the whole tab threw a "column does not exist" error on every load and just showed nothing.

All three were fixed (as of 2026-07-16) to use the real schema — writes now use `quantity_change`/`movement_type`/`supplier_name`, with the before→after transition folded into the free-text `reason` string since there's nowhere else to store it. **Before adding any new `inventory_movements` insert or query, check a live row's actual shape first** (`select('*').limit(1)`) rather than copying an existing call site — several of them were wrong.

### `purchase_orders.status` check constraint (recurring bug source)

`purchase_orders_status_check` permits exactly three values: **`pending_receipt`, `partially_received`, `received`**. There is no `completed`, despite the word reading naturally for a finished batch. Writing it raises Postgres `23514` and the insert/update fails.

Two call sites were written against the imagined `'completed'` value:
- `POST /api/inventory/procurement-batch/close` ([close/route.ts](src/app/api/inventory/procurement-batch/close/route.ts)) — threw on its **last** step, *after* rolling unbought items over to the staff draft and marking the old ones received. Staff saw an error and reasonably assumed nothing had happened, while the rollover had already committed. Dormant in practice: no `BATCH_*` PO has ever existed in production, so the route always exited earlier at "Active batch not found".
- The uncosted-receipt repair below, when it creates a backfill PO. Same failure, but it fired for real on 2026-07-22 and left a half-applied write.

Both fixed to `'received'` (as of 2026-07-22). **Rule**: when a write can fail on a constraint, order the mutations so the constraint-prone one runs *first* — the repair service now creates its PO before touching the ledger, product cost, or stock, so a rejection aborts cleanly instead of leaving a partial write.

### Silent Failures on Logging (`order_logs`, `notifications`, etc.)

A recurring pattern in the codebase involves updating a core table (e.g. `orders`) and then inserting an audit log (e.g. into `order_logs`). If the insert statement does not explicitly check and handle its error (`if (error) throw error;` or log it), a failure in the log insertion (e.g. due to an RLS policy, transient DB lock, or invalid ENUM) will fail silently. 

This causes the system state to become out-of-sync with the audit trail. For example, if a status is updated to `Processing` but the `order_logs` insert fails silently, the UI Order Trail will incorrectly show the last state (e.g. `Packed`), causing major confusion for staff who rely on the Order Trail to understand the current state. 

**Rule**: Always capture and handle the `error` object when inserting logs. If the logging is not wrapped in a transaction with the main update, at least explicitly log the failure to `console.error` to assist in debugging.

### Item-Level Fulfillment (`is_packed`)

Because an order can be reverted to `Processing` after it has already been physically packed (e.g. to add a new item or edit customer details), checking `orders.status` is not sufficient to know if the physical stock has been allocated. This caused issues where reverting an order would incorrectly trigger a fake stock shortage in Procurement.

To solve this, fulfillment is tracked at the **item level**.
- `order_items` has an `is_packed` boolean column.
- When `usePacker.ts` packs an order, it sets `is_packed = true` on all of its items.
- If the order is reverted, these items *keep* their `is_packed = true` status, so they don't reappear in Procurement.
- Any newly added items to a reverted order default to `is_packed = false`, meaning they correctly trigger Procurement demand.
- If a staff member needs to "steal" stock from a packed order for another customer, they use the "Release Stock to Warehouse" option when reverting, which explicitly resets `is_packed = false`.

**Rule**: Whenever calculating "unfulfilled demand" (like in `api/inventory/procurement`), you MUST filter out items where `is_packed = true`. Order-level status is only for workflow stages, not stock allocation.

### Orphaned Staff Requests (Procurement Cleanup)

When a staff member reports an issue (e.g. "Missing item") while picking an order, the system creates a "Staff Request" (a Draft PO) mapped to that order so it appears on the Procurement Sheet. 

However, if the missing item is later found or restocked, and the item gets physically packed (`is_packed = true`), or if the order is completed, the manual Staff Request is no longer needed. Previously, the system's cleanup script only checked if the overall order was still "unfulfilled," which caused ghost items to linger on the Procurement Sheet if the order was partially fulfilled but the specific requested item was already packed.

**The Fix:** The `autoCleanupStaffDrafts` script in `procurement-service.ts` explicitly checks item-level status (including bundle expansion) before deleting a Staff Request.

**Precedence correction (2026-08-10):** an earlier version checked `is_packed` *before* the open-issue check, so an item that was **both** `is_packed = true` **and** had an `open` out-of-stock issue got its Staff Request silently deleted on the next Procurement Sheet load (`autoCleanupStaffDrafts` runs on every `GET /api/inventory/procurement`). `is_packed = true` is stale in that state — an item can't be both packed and out of stock; the flag lingers from an earlier pack when the item is later re-picked and flagged short. The picker recreated the draft each pick (its `POST` returned 200), and each dashboard load wiped it again — so the shortage never reached procurement (real case: order #ECB5662's *kitchen boss – Slotted/Sandok*). The logic now checks in this order:
- **No matching order item** (product removed from the order) → delete.
- **`Picked (with issue)` order** → an `open` `order_issue` for that `order_id` + product (or its bundle parent) **keeps** the draft, regardless of `is_packed`; delete only once the issue is resolved.
- **Other unfulfilled status** (`Processing`, `Waiting for Stock`) → `is_packed = true` still means "already secured, don't buy" → delete.

Where an item is genuinely in the contradictory state, the stale `is_packed = true` should also be cleared on the `order_items` row (it otherwise zeroes the item's demand in the sheet's Need-to-Buy calc, per **Item-Level Fulfillment** above).

### Picker App Ghost Stock Prevention (added 2026-08-06)

When a picker scans an order to re-pick it (e.g., after it was edited to add a new item), the `usePickerData.ts` hook automatically resolves all previously open `order_issues` for that order the moment the picker submits their new pick list. 

**The Bug:** Previously, the UI defaulted all items to "in stock" upon scanning. If a picker only flagged the newly added item as missing, they inadvertently failed to re-flag older missing items. The system interpreted this as the old items being "found" and quietly resolved their `order_issues`. This left those products with negative stock but no active demand issue — creating "ghost stock" that vanished from the Procurement Sheet.

**The Fix:** During `handleScanSuccess`, `usePickerData.ts` now actively fetches any currently `open` issues for that order and pre-populates `outOfStockQty` in the UI. By automatically checking the "out of stock" boxes for items that were already known to be missing, the system ensures they are safely carried over into the new pick session without requiring the picker to memorize and re-flag them.

### Physical Shelf Count Audits: Preventing Double-Deductions of Picked/Packed Stock (added 2026-09-18)

In NegoPinoy CRM POS, `products.stock_level` represents **Available (Unreserved) Stock**:
$$\text{Stock Level} = \text{Physical Shelf Count} - \text{Active Unpicked Reservations}$$

**The Bug:**
Previously, `applyPhysicalShelfCount` in `inventory-guardian-action-service.ts` queried all active orders matching `ALL_OPEN_STATUSES` (including `Picked`, `Photo`, `Packed`, `For Shipping`, `For Pick-up`, and `is_packed = true`) and subtracted their sum from `physicalShelfCount`.
When warehouse staff conduct a physical shelf audit, they count the items *physically remaining on the shelf*. Units for orders that are already `Picked`, `Photo`, `Packed`, or `For Shipping` have **already been removed from the shelf** and placed into tote bins or packing parcels.
Subtracting those already-picked orders from an empty shelf count (e.g. `0 - 23 = -23`) caused a **double-deduction**, forcing products into artificial negative stock (e.g. `Serving spoon 6pcs` dropping to `-25` even though active unfulfilled orders were only 14).

**The Rule & Fix:**
When converting an audited physical shelf count into `stock_level` (since 2026-10-30 this logic lives in `shelf-stock-service.ts` and is shared with every unallocated number, see "Unallocated Stock = What Is on the Shelf (LOCKED)"):
1. Only count orders that **genuinely still need to be pulled from the shelf**: `Pending Payment`, `Processing`, `Waiting for Stock`, and `On-Hold` (where `is_packed = false`).
2. For orders in `Picked (with issue)`, only count line items that have an **open** shortage issue in `order_issues` (`status = 'open'`). If an issue was already resolved or belongs to a different item, the unit was already successfully picked.
3. Completely exclude orders in `Picked`, `Photo`, `Packed`, `For Shipping`, `For Pick-up`, and any item where `is_packed = true` — they are already physically off the shelf and must never be subtracted again.
4. **Count bundle orders too** (fixed 2026-10-20). Bundles hold no stock, so an order line for a bundle claims `quantity × recipe qty` of each component. The audit looks up every bundle whose `assembly_recipe` contains the product and includes those order lines. Shortage issues on bundle orders are logged against the component, so the `Picked (with issue)` check works unchanged (counted once per order). Before this fix, a component sold only through a bundle (e.g. *Stainless Lid Cover for 60CM* via the 60CM wok-with-lid bundle) always showed "Active unfulfilled orders: 0". A shelf count then set `stock_level` = shelf count, and the Procurement Sheet added the bundle lay-aways back on top, so it showed phantom unallocated stock.
5. **A count never closes open issues** (fixed 2026-10-30). Stock found on the shelf does not mean anyone picked it, so `applyPhysicalShelfCount` leaves open `order_issues` open and posts a note on each: "Shelf count found N pc(s) of X on the shelf. Not picked yet; please pick and tap Found." It used to resolve them all when the count was above 0, which made unpicked pieces count as picked and dropped unallocated below the number just counted. The Guardian skips a Floor Shortage alert when a count above 0 happened after the issue was reported, so staff aren't sent back to count the same shelf.

### Multi-Warehouse Tracking: Strategy A (added 2026-09-22)

The system supports multi-warehouse inventory tracking with **Strategy A**:
- **Unit 1 (`UNIT1`) — Fulfillment Hub**: Active pick & pack, courier dispatch (SPX staging), fast-moving items on accessible picking shelves.
- **Unit 2 (`UNIT2`) — Reserve & Inbound**: Unopened master cartons, bulk reserve, and supplier delivery receiving.

**Renamed 2026-11-14 (owner): Unit 1 = "3C", Unit 2 = "4A".** `warehouses.name` is now `3C` / `4A`; the codes stay `UNIT1` / `UNIT2` (code relies on them). Screen text uses `UNIT1_LABEL` / `UNIT2_LABEL` / `warehouseLabel()` from `src/lib/warehouse-labels.ts`. Movement notes written from then on say "3C N" instead of "Unit 1 N"; `getRecentPickerCounts` reads both.

**Per-unit numbers on screens = shelf pieces (2026-11-14).** `product_warehouse_stock.stock_level` is still "system stock": every new order takes its pieces off the 3C row before it is picked, so that row went negative while the pieces were on the shelf (2026-11-14: 334 products, −1,135; 319 of them fully explained by unpicked orders). Screens now show `unit-shelf-service.ts`: **4A = recorded 4A, capped at the shelf total, never below 0; 3C = shelf number (`shelfNumberOf`) − 4A; total = shelf number**, so 3C + 4A = unallocated everywhere. The old number is shown only as "Free to sell". Used by Transfers (Warehouse overview totals and table, Quick Transfer "available", Runner Sheet low check) and the product details pop-up. The stored rows and how orders deduct from them are unchanged.

#### Bi-Directional Total Synchronization (Zero Breakage Guarantee)
To guarantee 100% backward compatibility with POS orders, P&L reports, and the separate `/website` e-commerce app:
1. `products.stock_level` is always the **Total Catalog Stock** across all warehouses.
2. PostgreSQL trigger `trg_sync_product_warehouse_totals` on `product_warehouse_stock` automatically computes `SUM(stock_level)` and writes it to `products.stock_level`. It also keeps `products.shelf_location` synchronized with the Fulfillment Hub (Unit 1) shelf location.
3. PostgreSQL trigger `trg_sync_product_direct_update` on `products` ensures that any manual stock edits or legacy script writes to `products.stock_level` or `products.shelf_location` automatically reflect in Unit 1's `product_warehouse_stock`. Both triggers use `pg_trigger_depth() > 1` to prevent trigger loops.

#### Runner Transfers & Inbound Receiving
- **Internal Transfers** (`/dashboard/inventory/transfers`): Screen for the daily runner. Features a **Runner Sheet** suggesting items to transfer from Unit 2 Reserve to Unit 1 Active (where Unit 1 stock $\le$ reorder threshold and Unit 2 has stock), plus Quick Transfer and Transfer History. Executed atomically via `execute_stock_transfer` RPC.
- **Inbound Receiving** (`/dashboard/inventory/receive`): Defaults receiving destination to **Unit 1** (owner 2026-11-07: the team works from one warehouse; Unit 2 is only for a few SKUs), with a dropdown to pick Unit 2. It used to default to Unit 2, so Unit 2 showed 4,068 pieces on 550 products that were really on the Unit 1 shelf; moved to Unit 1 on 2026-11-07 with `scripts/fixes/move_unit2_into_unit1.mjs` (one transfer, totals unchanged, snapshots in `scripts/reports/unit2_merge_*`).
- **Picker Alert** (`/dashboard/pick`): If an item on Unit 1 shelf is empty, the picker UI displays Unit 2 reserve stock so pickers can request replenishment rather than reporting false out-of-stock issues.

### Unallocated Stock = What Is on the Shelf (LOCKED, 2026-10-30)

> **Since 2026-11-13 the screens show the stored shelf number** (`products.shelf_stock`) through `shelfNumberOf()` in `shelf-stock-service.ts`, owner-approved after the two-week trial. The meaning below is unchanged; the formula is now the fallback (products with no stored number: bundles, never received) and the nightly drift check (`scripts/reports/compare_shelf_stock.ts`). Count writers still set `stock_level` with the inverse formula so "free to sell" and Need to Buy stay right. Count-accuracy scoring (`count-match.ts`) still scores against the formula: it reads stored history, and the two agree on 99.6% of products.

> **⛔ This formula is fixed by the owner. Do not change it**, "simplify" it, or bring back the old version. If a screen shows a number that looks wrong, fix the data or the screen, not the formula. Any change needs the owner's explicit approval first.

**Meaning (owner's words):** unallocated stock is what is **physically on the shelf, ready to pick**. A sales order does not lower it. It goes down **only when a picker marks the item Found**, because only then has the item left the shelf.

**Formula** (`src/lib/services/inventory/shelf-stock-service.ts`, the only place it lives):

```
unallocated = max(0, stock_level + unpicked)
stock_level for a shelf count = shelf count − unpicked     (the same formula backwards)
```

`stock_level` already has every open order taken off (stock is deducted when the order is **created**, see "Order Stock Deduction" below), so adding back the units no picker has taken yet gives the shelf.

**Unpicked** =
1. Lines on orders in `Pending Payment`, `Processing`, `Waiting for Stock`, `On-Hold`, **all payment types** (lay-away included). Lines with `is_packed = true` are skipped.
2. On `Picked (with issue)` orders: the qty the picker marked OS (`order_issues.out_of_stock_qty`, status `open`), counted once per order and product. Those units were never taken.
3. Bundle lines count as `quantity × recipe qty` of each component. Bundles hold no stock, so a bundle has no unallocated number of its own.

Orders in `Picked`, `Photo`, `Packed`, `For Shipping`, `For Pick-up` are off the shelf and never added back.

**Example:** 5 on the shelf, 7 unpicked orders → `stock_level = −2` → unallocated = −2 + 7 = **5**. After the picker picks 2, unallocated = **3**.

**Who uses it (all must go through `shelf-stock-service.ts`):**

| Use | Function |
|---|---|
| Procurement Sheet `unallocatedStock` / `physicalStock` (`procurement-dashboard-service.ts`) | `getUnpickedQtyMap` + `unallocatedFromStockLevel` |
| Inventory List and Products page Adjust Stock (`inventory-list-service.ts`, `GET /api/inventory/unallocated-stock`) | `getUnpickedQtyMap` / `getUnpickedQtyForProduct` + `unallocatedFromStockLevel` |
| Edit Unallocated Stock save (`POST /api/inventory/procurement/edit-unallocated-stock`) | `getUnpickedQtyForProduct` + `stockLevelForUnallocated` |
| Inventory Guardian shelf count (`applyPhysicalShelfCount`) | `getUnpickedQtyForProduct` + `stockLevelForUnallocated` |
| Inventory Guardian anomaly scan | `UNPICKED_STATUSES` |

**What it replaced:** before 2026-10-30 the screens showed `max(0, max(0, stock_level + unscannedLayaway) − needToBuy)`. That added back only lay-away orders and then subtracted unpicked shortages a second time, so items still on the shelf often showed **0**, and pickers "found" stock the system said wasn't there. The Edit box used the inverse of that formula, so a typed shelf count didn't round-trip under the new meaning.

**Not changed by this:** order creation, Need to Buy, Total Open Demand, and the "+N lay-away" badge (still shown for information; those units are already inside the unallocated number).

#### Items added to an already-picked order (fixed 2026-10-30)

On an order in `Picked`, `Picked (with issue)`, `Photo`, `Packed`, `For Shipping` or `For Pick-up`, every line **without an open issue** is treated as picked. Sales often adds items to an order after it was picked (accumulating / lay-away style orders). Those added pieces were never picked, but had no issue, so the shelf formula, Need to Buy and Guardian shelf counts all treated them as already off the shelf.

Real case: order #101D2B3A was `Picked (with issue)` with the GREEN hanger OS. On Oct 20 sales swapped it for 2 VIOLET hangers. On Oct 21 Jas counted 0 on the shelf, and because the violet hangers looked "picked", stock was saved as 0 instead of −2. When the picker marked them OS on Oct 30, unallocated showed 2 phantom pieces. Stock was corrected to −2 on 2026-10-30 (Guardian memory, actor "System fix (Claude)").

**Fix** (`flagItemsAddedAfterPicking` in `order-issues-service.ts`, called at the end of `editOrder`): when an edit raises a product's qty on an order in one of those statuses, an open `order_issue` is created for the added qty (bundles on their components; added onto an existing open issue for the same product). If the order was not already `Picked (with issue)`, it is moved there so the warehouse picks the new pieces. It runs **after** the status-based auto-resolve, which would otherwise close these issues straight away. The picker pre-fills open issues as OS, so the picker switches the line to Found once they pick it.

**Backfilled 2026-10-30 16:15 PHT:** 68 pieces on 23 orders that were added after their last pick (and not seen by a checker or packer since) got an open issue with the note "added to the order after it was picked (on <time>). Not picked yet; please pick." (reported_by_name `System fix (Claude)`); the 7 Picked/Photo orders moved to Picked (with issue). For 26 products whose last shelf count came after the add, stock_level was lowered by the added qty so unallocated still equals that count (inventory_movements reason "Keeps the last shelf count true..."). Double-tapped Save made duplicate marks; flagItemsAddedAfterPicking now keeps only the first (514ff7a).

**Guardian no longer closes these (fixed 2026-10-30):** a shelf count above 0 used to resolve every open issue for the product, so unpicked pieces counted as picked. See rule 5 under "Physical Shelf Count Audits". These marks are also kept out of the Guardian's Floor Shortage alerts (they need picking, not counting) but still count as unpicked demand in its negative-stock check; they are recognised by the note text (`ADDED_AFTER_PICKING_NOTE` in `order-issues-service.ts`).

### Picker Shelf Guard (owner rule, 2026-10-31)

Owner rules: `docs/BUSINESS_WORKFLOW.md` → "Picking when the shelf says there's not enough".

- **Found**: `useShelfGuard` (`src/hooks/picker/useShelfGuard.ts`) loads `GET /api/picker/shelf?orderId&productIds` once per scanned order: unallocated stock per product (LOCKED formula, both units), Unit 2 reserve stock, and what the order already picked (`shelf_order_targets`, so a Picked (with issue) re-pick only needs its OS pieces). If unallocated < pieces still needed, Found opens `ShelfGuardDialog` instead: **count the Unit 1 shelf** (blind; incl. pieces in hand) → `POST /api/picker/shelf` → `savePickerShelfCount` saves total = Unit 1 count + Unit 2 recorded stock through `applyPhysicalShelfCount` (so `stock_level`, `shelf_stock` and Guardian memory all update); Found for what it covers, OS for the rest; or **new delivery not received** → OS + tell the owners; or **check again** (wrong variant). A count above the expected number sends owners/admins a bell notification linking Purchases & Receipts (purchase probably not recorded).
- **Borrow**: while unallocated > 0 the picker must confirm Unit 1 and Unit 2 are empty first; that zeroes the Unit 2 row (logged `adjustment` movement) and saves a count of 0, then the Borrow dialog opens.
- **OS while the shelf should have some**: `OsShelfCheck` asks the picker to count everything they found (hand, Unit 1, bins, Unit 2), saved with `unit2Empty` (Unit 2 row zeroed, total = count). 0 → OS; fewer than needed → Found for those, OS for the rest; if another order can be finished with them (`GET /api/picker/shelf?waitingFor=<productId>&orderId` → `getOrdersWaitingFor`: Processing / Waiting for Stock lines incl. bundles by recipe, plus open OS issues on Picked (with issue) orders), the picker may give them to it instead (`giveToOtherOrder`: count saved, this line all OS). 2026-11-07.
- **Unit 2 capped at the shelf (2026-11-07)**: orders deduct stock from Unit 1's `product_warehouse_stock` row, so Unit 2 never dropped when pieces were picked from it. `getShelfForProducts` returns `unit2 = min(stored Unit 2, unallocated)` (the picker badge uses it too), and after Submit Picking `POST /api/picker/shelf {syncUnit2, productIds}` → `syncUnit2AfterPick` moves stored Unit 2 above unallocated to Unit 1 via `execute_stock_transfer` (total unchanged). `zeroUnit2` reads the stored number itself.
- If the shelf numbers fail to load, nothing is blocked.
- **Double-count warnings (2026-10-31)**: the shelf GET also returns `pendingDelivery` (products with a non-STAFF_DRAFT `pending_receipt` purchase line still owed, `getProductsWithPendingDelivery`, no qty so the count stays blind); the count form then warns to leave those pieces out. Receiving (`GET /api/inventory/receive/pending-pos` → `pickerCount` per line from `getRecentPickerCounts`, last 48 h, parsed from the "Counted by picker <name> while picking ... Unit 1 N" movement reason) shows an amber note on the line. Counts before this change have no name ("A picker").

### Recount Requests (2026-10-31)

Table `recount_requests` (`scripts/migrations/2026-10-31_recount_requests.sql`; one `batch_id` per pop-up with the owner's `message`). Service `src/lib/services/inventory/recount-request-service.ts` (`RECOUNT_ASSIGNEE_EMAILS` = Jas's 3 accounts + Al), API `/api/inventory/recount-requests` (GET open list only for those accounts; POST `{id, unit1}` by them or admins), hook `useRecountRequests` (polls 5 min + on focus), `RecountRequestPopup` mounted in the dashboard layout (sticky pop-up up to 10 products). Saving claims the row first (no double save), sets the Unit 2 `product_warehouse_stock` row to the Unit 2 count (logged `adjustment`), then `applyPhysicalShelfCount(unit1 + unit2)`; on failure the row reopens. Telegram (no Claude needed, runs on Vercel): `notifyIfBatchDone` after the last save in a batch (claims `done_notified_at` so it sends once; message lists each count vs `system_before`, saved at count time); `remindUnfinishedRecounts` from Vercel crons `/api/cron/recount-reminder` (`vercel.json`, 01:30 UTC = 9:30 AM PH and 04:00 UTC = 12:00 PM PH) for open batches on/after `due_date`, once per day via `last_reminded_on`, skips Sundays; `?check=1` reports without sending (honours `CRON_SECRET` if set). Migration `2026-10-31_recount_requests_telegram.sql`. No create UI yet: batches are added with `createRecountBatch` (first batch 2026-10-31: the 4 items double-counted after picker counts; 2026-11-05: New Covers (Cyg3) size check for HA121 woks).

### Planned: Stored Shelf Stock and Physical Stock (owner direction, 2026-10-30, NOT BUILT)

Owner rules: `docs/BUSINESS_WORKFLOW.md` → "Planned: unallocated stock is kept and counted, not calculated". Nothing below exists in code yet; build only after the owner approves this plan.

**Why:** `stock_level` moves on order creation, edits and cancellations while nothing physical moves, and every bug in those paths lands in it (hanger case, Oct 8 double deduction). Staff count the shelf (Guardian: 3 staff × 5 products a day), so the shelf count should be the number the system keeps. Each count then fixes that product for good, with no formula in between.

**The model**

| Event | Unallocated (shelf, stored) | Physical (computed) |
|---|---|---|
| Purchase received (Bulk Receive, Snap receipt, online order) | + qty | + |
| Return arrives back at the warehouse (staff confirm) | + qty | + |
| Picker taps Found and submits | − picked qty | no change (shelf → packing area) |
| Picked order cancelled, or picked items removed by an edit (no returns area; pieces go straight back on the shelf) | + qty | no change |
| Order leaves (Shipped, Completed, Payment Received (COD), Delivered) | no change | − |
| Guardian count / Edit Unallocated Stock | set to the count | follows |
| Order created, edited or cancelled while **unpicked** | no change | no change |

Calculated from it:
- **Physical** = unallocated + pieces on orders in `Picked`, `Photo`, `Packed`, `For Shipping`, `For Pick-up`, plus the found (non-OS) lines on `Picked (with issue)`.
- **Need to buy** = qty on unpicked orders (incl. open OS qty) − unallocated, when positive.
- **Free to sell** = unallocated − qty on unpicked orders. This equals today's `stock_level`, so the website shop and reports can read it as a computed value during and after the move.

**Cases that must be handled or the number drifts**
1. **Status jumps past picking** (Orders page moves an order from Processing straight to Packed/Shipped, or any path that skips the picker): treat as picked and deduct then.
2. **Picked, then cancelled, or a picked line removed/reduced by `editOrder`**: add back to unallocated (pieces return to the shelf). OS lines were never picked: no change.
3. **Packed order reverted to pending** (existing "revert packed order" action): the pieces go back on the shelf, so add back; the order is unpicked again.
4. **Bundles**: picking a bundle line deducts its components (`qty × recipe qty`).
5. **Picker marks OS**: no deduction; when they later tap Found on a `Picked (with issue)` re-pick, deduct then.
6. **Items added after picking** (`flagItemsAddedAfterPicking`): unpicked, so no change until a picker finds them.
7. **Receipt corrections / undo** (Bulk Receive "Received today"): reverse the + they made.
8. **Borrowed stock** (Guardian `markStockAsBorrowed`): its own − and + when returned.
9. **Returns**: `useCourierSync` sets `Returned` automatically when the courier reports RTS, but the parcel is not back yet. Add to unallocated only when staff confirm it arrived (new "received back" step); today returns never come back into stock.
10. **Walk-in / POS sale handed over on the spot** (if any): counts as picked.
11. **Double-submits**: every + / − must be idempotent per order line (the picker submit and edit save can run twice; see the duplicate-mark fix 514ff7a).

**Rollout (parallel run, because of the Oct 8 lesson)**
1. **Done 2026-10-30 19:32 PHT.** `products.shelf_stock` (NULL = not started) and `shelf_stock_movements` (one row per change; `source_ref` unique so a repeated event applies once) added by `scripts/migrations/2026-10-30_shelf_stock.sql`. All changes go through server-only functions `change_shelf_stock` (+/−), `set_shelf_stock` (count) and `start_shelf_stock` (bulk start), wrapped in `src/lib/services/inventory/shelf-stock-ledger.ts`; RLS on, no anon/authenticated access. `scripts/fixes/start_shelf_stock.ts` started 2,862 products (bundles skipped) at the locked-formula value, 10,490 pieces; 7 below zero started at 0 (list in `scripts/reports/shelf_stock_start_below_zero_*.csv`). **Nothing writes to it yet, so it goes stale until step 2; re-run the start script with `--apply` when step 2 goes live.**
2. **Live since 2026-10-30 19:48 PHT** (`scripts/migrations/2026-10-30_shelf_stock_step2.sql`, commit 80e059a). **Orders:** triggers on `orders` (status change), `order_items` and `order_issues` call `sync_order_shelf_picks(order_id)`. `shelf_order_targets(order_id)` works out pieces taken off the shelf per product, mirroring the locked formula: unpicked statuses → only `is_packed` lines; `Picked (with issue)` → lines − open OS qty (max per product); `Cancelled` → 0 unless the order had reached Shipped/Completed/Payment Received (COD)/Delivered/Returned; every other status → all lines; bundles on their components. The sync keeps that per order in `shelf_stock_order_picks` and moves `shelf_stock` by the difference (`pick` / `put_back` rows in `shelf_stock_movements`, reason "Order #X is <status>: N pc(s) picked"). Under an advisory lock per order; deleted orders are left alone. A picker submit logs a pick of every line, then a put-back of the OS qty once the issues are inserted (net is right). **Physical movements:** a trigger on `inventory_movements` mirrors `RESTOCK`, `return`, `assembly`, `used_in_assembly`, `receipt_correction` (insert, edit, delete; inserts keyed `mv:<id>` so they apply once). Order movements and count adjustments are not mirrored. **Counts:** `applyPhysicalShelfCount` and the Edit Unallocated Stock route call `setShelfStock`. **Safety:** off switch `shelf_stock_settings.live`; any failure goes to `shelf_stock_errors` and never blocks the order or receipt. **Not covered yet:** borrowed stock, SKU handover/merge, and courier-`Returned` parcels until Return to Stock is used. Go-live: baseline of 9,055 order lines, then the start script reset all 2,862 products; `scripts/reports/compare_shelf_stock.ts` showed 0 differences and 0 errors, and re-syncing 60 orders across 12 statuses changed nothing.
3. Run both for about two weeks (from 2026-10-30). Daily: `node_modules/.bin/tsx --tsconfig tsconfig.json scripts/reports/compare_shelf_stock.ts` compares `shelf_stock` with `max(0, stock_level + unpicked)` per product and lists sync errors; any difference is a missed event or a bad count, and the cause gets fixed.
4. **Screens switched 2026-11-13** (owner OK). Trial result 2026-10-30 → 2026-11-13: 4,528 shelf changes (2,254 picks, 1,420 put-backs, 224 receipts, 457 counts), 0 sync errors, 2,908 of 2,920 products matching. The 12 gaps all came from manual repairs that changed `stock_level` without the shelf number (Sdd8/Sdd9 parent clean-up 2026-11-07, set to 0 before the switch; the 2026-11-07 Unit 2 → Unit 1 move, ±1-2 on 8 products, to be recounted) plus 2 negatives the formula hides. On switch day the formula also over-counted COOKWARE CLEANER Mesh (10 vs 4 stored) because a bundle recipe now includes it on orders that never deducted it. `shelfNumberOf(product, unpicked)` (stored, never below 0; formula if `shelf_stock` is null) is used by `procurement-dashboard-service.ts`, `inventory-list-service.ts` (Inventory List, Products Adjust Stock, Edit Unallocated initial value) and `picker-shelf-guard-service.ts` (picker checks, held counts). **Rule: any script or route that changes `stock_level` outside orders, receipts and counts must also change `shelf_stock`** (`change_shelf_stock` / `set_shelf_stock`), or the two drift. Still to build: the Stock Breakdown pop-up **On the shelf → Picked → Packed → Physical (total)** without the duplicate "Physical Shelf Count" card.
5. LOCKED section updated 2026-11-13: meaning unchanged, kept as a stored, counted number.
6. Later: blind counting (staff don't see `shelf_stock`; the Guardian asks for a recount on a big difference).

### Supplier Returns (owner, 2026-10-30; phases 1-3 BUILT)

Owner rules: `docs/BUSINESS_WORKFLOW.md` → "Returns to suppliers".

**Phase 1 built 2026-10-30** (`scripts/migrations/2026-10-30_supplier_returns.sql`): tables `supplier_returns` (status `to_return` / `with_supplier` / `closed`, `outcome`, `replaced_qty`, owner-only `supplier_id`, `unit_cost`, `refund_amount`) and `supplier_return_events` (timeline), `suppliers.replacement_days` (default 7). Service `src/lib/services/supplier-return-service.ts`, API `/api/inventory/supplier-returns` (GET list, POST report damaged, PATCH actions + `supplier_days`; caller and owner check from the session, supplier/cost blanked for non-owners), hook `useSupplierReturns`, page `/dashboard/inventory/supplier-returns` (menu: Inventory Management → Supplier Returns), components in `src/components/dashboard/supplier-returns/`, and a Report damaged icon per row on the Inventory List. Stock: reporting takes `stock_level` down with an `inventory_movements` row of type `supplier_return` (mirrored to `shelf_stock`); a replacement adds it back with the same type (not RESTOCK, so it doesn't appear on Encode Costs); "Not returning" puts the open qty back; handing back and refund/close don't move stock. Actions are guarded on status + `replaced_qty`, so a double-tap applies once. Owners: Handed back (supplier, cost), Refund / close, Not returning, per-supplier limit; anyone: Report damaged, Replacement arrived. Bundles are rejected (report the part).

**Phase 2 built 2026-10-30**: picker lines have a **Damaged?** button (`/dashboard/pick`) that opens the same Report damaged form (found = picker); the picker then marks Found or OS as usual, so picking/submit logic is unchanged. **Receiving** shows "Replacements from suppliers" (`components/dashboard/inventory/replacements-to-receive.tsx`) for returns handed back with pieces still owed; staff enter the qty and Receive (the `replacement` action). `getOwedReplacements(supabase, productIds?)` in `supplier-return-service.ts` gives pieces owed per product (open returns, earliest due = handed back or reported + supplier limit), used by: the **Procurement Sheet** (`owedBySupplier` on each item → `SupplierOwedChip` under Need to Buy, red when past the limit; numbers unchanged, still buyable) and the **Priority List** (`applyOwedReplacements` in `src/lib/priority/owed-replacements.ts`: an OS item in state `buy` whose product a supplier owes becomes `supplier_return`, owner buyer, due at the supplier limit).

**Phase 3 built 2026-10-30**: each return has a `channel` from its set or suggested supplier (`returnChannelOf`: name contains Shopee → `shopee`, Pinduoduo/Pindoudou/PDD → `pinduoduo`, else `in_person`); safe for staff, the supplier name itself stays owner-only. Owners get **Bring back on your next trip** at the top of To return (`bring-back-list.tsx`): open returns grouped by supplier (set or suggested; "Supplier not known" asks which), ticked by default, one button hands back the group (`actMany` → `hand_back` per return). Shopee groups say "Return requested in Shopee app" and the card shows "Shopee app return N of M days". Pinduoduo takes no returns: "Record discount" / "Pinduoduo discount" closes it as `partial_refund_kept` with the amount and sets the supplier (close now accepts `supplierId`).

**Part only (built 2026-12-04)** (`scripts/migrations/2026-12-04_part_only_returns.sql`: `part_description`, `affects_stock` default true). Report damaged on a bundle no longer refuses: it loads the bundle's parts (`GET ?bundleProductId=` → `getBundleComponents`, returns only `{ productId, productName, qtyPerBundle }`, staff-safe) and staff tap the damaged part, which becomes the return's product. A single SKU can be "Returning a part only?" (`RETURN_PART_PRESETS` chips, `part-only-input.tsx`): by default the whole unit still leaves shelf stock (incomplete), or with "Take unit off shelf stock" unticked (`affects_stock = false`) report / replacement / cancel never call `moveStock` and `getOwedReplacements` skips it, so Procurement and the Priority List don't expect a sellable unit. Cards, bring-back list, action dialog and Receiving show "Part only: …" / "Shelf stock unchanged".

Original plan (all phases built):

**One record per bad batch** (product, qty, reason, photo, who found it, where: picker / shelf / unpacking / customer return), moving through stages:

| Stage | Who | Stock effect |
|---|---|---|
| **To return** (set aside) | Anyone | Off the shelf (not pickable); still in the warehouse |
| **With supplier** (handed back; waiting clock starts) | Owners | Leaves the warehouse |
| **Return requested in app** (Shopee only) | Owners | Leaves when shipped back |
| **Closed: replaced** (full or partial qty; the rest stays open) | Staff receive it on Receiving | Replacement goes on the shelf |
| **Closed: refunded** | Owners | None (item already gone) |
| **Closed: partial refund / discount, we keep the item** (usable, not sellable; Pinduoduo always ends here) | Owners | Item stays out of sellable stock (written off) |
| **Closed: voucher / credit** (not seen yet, allowed) | Owners | None |

**Screens**
1. **Supplier Returns page** for everyone: tabs To return / Waiting / Done, days waiting, overdue in red, "customer waiting" flag. **Staff see product, qty, reason, days and "Purchase #" only**; owners also see supplier, cost, amount owed per supplier and per-supplier totals ("3 returns, ₱4,200, oldest 18 days").
2. **Picker: a third mark "Damaged"** next to Found / OS (`usePickMarks`): the piece is set aside and logged To return; the order line stays unpicked (like OS) so a good piece gets picked or bought.
3. **Shelf: "Report damaged"** on the Inventory List / Guardian count (most bad items are found by pickers or on the shelf).
4. **Owners' phone "bring back" list per supplier**: what to take on the next buying trip; tick "handed back" in seconds.
5. **Receiving**: open replacements appear as "Replacement for return #N" so staff can receive them (receipt-first rule).
6. **Procurement Sheet**: replacements still owed show as incoming (like the online in-transit chip) so nobody buys twice; still buyable when a customer can't wait. Customer-blocking returns go on the Priority List.

**Supplier link**: Divisoria receipts often have no supplier name, so the record suggests a supplier from the product's purchases (`supplier_pricing`, purchase receipts) and the owner confirms or picks it when handing back. Per-supplier waiting limit: new admin-only setting on `suppliers` (e.g. `replacement_days`, default 7).

**Stock**: set aside → `stock_level` and `shelf_stock` both drop via a new mirrored `inventory_movements` type (e.g. `supplier_return`), keeping the parallel run aligned; the physical breakdown gets a "Set aside to return" bucket until handed back. Replacements come in as normal receipts (`RESTOCK`, already mirrored).

**Phases**: (1) records, Supplier Returns page, shelf "Report damaged", owner stages and outcomes, per-supplier days; (2) picker Damaged mark, Receiving replacements, Procurement incoming chip, Priority List; (3) owners' bring-back list, Shopee in-app return stage, Pinduoduo discount shortcut.

### Customer Returns (owner, 2026-10-30; phases 1-2 BUILT, phase 3 planned)

Owner rules: `docs/BUSINESS_WORKFLOW.md` → "Customer returns". Separate from Supplier Returns: customer-damaged pieces never go back to the supplier.

**Phase 1 built 2026-10-30** (`scripts/migrations/2026-10-30_customer_returns.sql`): tables `customer_returns` (`status` open/closed; stage is computed, not stored), `customer_return_items` (`good_qty` / `damaged_qty` / `damaged_action`), `customer_return_events`; public storage bucket `customer-returns` for damage photos (uploaded via the API, not confidential). RLS on, no policies: server only. Services in `src/lib/services/customer-returns/` (`customer-return-service.ts`: stage, list, open, courier auto-open, owner/agent bell alerts; `customer-return-actions.ts`: decide, arrived, check, damaged action, outcome done, add photos, cancel case; `customer-return-caller.ts`: roles incl. sales). API `/api/inventory/customer-returns` (GET list or `?orderId=` lines, POST open or `{action:'courier_rts'}`, PATCH actions) and `/photo`. Hook `useCustomerReturns`, page `/dashboard/inventory/returns` (menu: Inventory Management → Returns), components in `src/components/dashboard/customer-returns/`. Orders page: status → Returned opens an RTS case, "Process Return" opens a damage report. Courier sync opens an RTS case for each order it newly sets to Returned. The old `ProcessReturnDialog` and the old returns POST (restock without a check) were removed; the old `returns` rows show read-only at the bottom of the page.
- **Stage** (`computeStage`): to_check (arrived, not checked) → needs_owner (undecided, or checked damaged pieces without an action) → to_do (outcome step can run now) → waiting_parcel → done (auto-closes). Overdue: needs_owner/to_check > 1 day, to_do > 2, waiting_parcel > 14.
- **Stock**: good pieces restock once (`restocked_at` claimed first) after BOTH check and decision, unless re-ship; `increment_stock` + movement `return` (mirrored to `shelf_stock`); bundles go back as parts. Order goes to Returned (RTS open, cancel_order, full refund done), For Shipping (re-ship done); never Cancelled.
- Updates are guarded on `updated_at`, so a double tap applies once. The decision can change until something is carried out.

**Phase 2 built 2026-10-31** (`scripts/migrations/2026-10-31_customer_returns_phase2.sql`: `shipping_payer`, `replacement_order_id`, `refund_expense_id`, `refund_method`, `refund_reference`, `credit_given`). Code in `customer-return-money.ts`; dialogs `replacement-order-dialog.tsx`, `refund-credit-dialog.tsx`.
- **Two links to orders**: `customer_returns` now has `order_id` and `replacement_order_id`, so every embed must name the link: `orders!customer_returns_order_id_fkey(...)`. A plain `orders(...)` fails with PGRST201 (it broke the live page for a few minutes on 2026-10-31).
- **Replacement order** (`replacement_order` action, anyone): owners pick who pays shipping when deciding (`us` → `shipping_payment_type` 'free shipping', `customer` → 'sf only'; the shipping dialog on Packed Orders now starts from the order's value). Makes a ₱0 'Full Payment' order in Processing with `process_order_transaction` (same as New Order: stock deducted at creation, picker, Priority List), same customer/agent/address, lines `price_type` 'custom' with reason "Replacement for return #N". For `replacement` it completes the outcome; on a re-ship with damaged pieces it is an extra button for the damaged pieces. Agent gets a bell alert.
- **Refund sent** (`refund_sent`, owners): amount, method (GCash / Bank Transfer / Cash / Maya), reference → `expenses` row. Partial refund: category `Customer Refund` (Cash Flow and P&L). Full refund: `Customer Refund (returned order)`, which `pnl-report.tsx` skips because the Returned order's amount is already subtracted there as Sales Returns; the order is set to Returned. Method `Waived balance` (`CR_WAIVE_METHOD`, partial refund only, amount ≤ `balance_due`): no expense; `waiveBalance` adds the amount to `orders.total_discount`, takes it off `total_amount` and `balance_due` (clears `next_due_date` at 0) and logs `Balance waived` in `order_logs`, so P&L shows it under Discounts and it leaves collections. Method `Store credit` (`CR_CREDIT_METHOD`, partial refund only) and the `store_credit` outcome both go through `addReturnCredit`: `customers.store_credit` += amount, `credit_given` on the case, and one `Customer Refund (store credit)` expense (`REFUND_STORE_CREDIT_EXPENSE_CATEGORY`) that P&L counts and `cashflow-report.tsx` filters out.
- **Store credit** (`credit_given`, owners): adds to `customers.store_credit`, which New Order offers as "Apply store credit". No expense row: the credit lowers the next order's total when used.
- The generic `outcome_done` is now re-ship only, so refunds and credit always leave an accounting entry.
- **Priority List → Returns tab** (`returns-to-act-list.tsx`): open cases waiting on someone (owners decide / damaged pieces, warehouse check, to-do step, parcels overdue), with who and what; taps open the Returns page.

**Reserved for a replacement (built 2026-11-03)** (`scripts/migrations/2026-11-03_reserve_for_replacement.sql` adds priority event kinds `reserve` / `reserve_cleared`). Works on any order, not only ones made from a return case (sales opts in).
- **Set**: Priority List row → "Reserve for replacement" (canMark: sales / admin / jas; note required) → `/api/priority/events`; "Remove reservation" posts `reserve_cleared`. `PriorityRow.reserved` from `summarizeEvents` (purple chip + note).
- **Lookup**: `getReservations(supabase, { productIds?, excludeOrderId? })` in `src/lib/services/inventory/reservation-service.ts`: orders whose latest reserve* event is `reserve`; pieces still needed = unpicked lines (not `is_packed`) while in UNPICKED_STATUSES, or the largest open OS qty per product while `Picked (with issue)`; nothing once picked (ends by itself). Bundles are not exploded (reserve the part's order line). Never throws.
- **Picker** (`useShelfGuard`): `/api/picker/shelf` GET returns `reserved` (other orders only). Found is blocked when `unallocated − reserved < needed` (also after a shelf count: reserved pieces don't count) → `reserved-piece-dialog.tsx`: "Leave it for them → mark OS", or owners (POST `reserveOverride` + reason, checked server-side) give it to this order; `logReservationOverride` writes `Reservation overridden` on each reserved order's trail and bells whoever reserved it.
- **Receiving**: `pending-pos` lines carry `reservedFor`; `pending-purchases.tsx` shows the violet "tag it and set aside" note.
- Limits: a reservation is per product listing, so duplicate listings of one item (e.g. "Stainless thermal jar/Milktea barrels-12L" vs "… - 12L") aren't protected across each other.

**Courier returns flow (built 2026-11-04)** (`scripts/migrations/2026-11-03_courier_returns_flow.sql`: `waiting_customer_at`, `waiting_customer_by_name`, `ask_again_at`). Owner rules: BUSINESS_WORKFLOW.md "Courier returns in practice". Code in `customer-return-rts.ts`.
- **Log returned parcel** (Returns page, `log-parcel-dialog.tsx`): search by order # prefix (uuid range) or customer name (`?search=`), POST `log_parcel` → `logReturnedParcel`: an open RTS case for the order is marked arrived (no duplicate; a non-RTS open case is refused), otherwise a new RTS case with the parcel here (order → Returned). RTS cases notify the order's agent (bell), not the owners.
- **Sales decides**: stage `needs_sales` for undecided RTS cases; `rts_decide` (sales or owners; `caller.isSales` from staff roles) sets outcome `reship` / `cancel_order`; `waiting_customer` sets `ask_again_at` = +4 h, moved to 9 AM PHT outside 9–18. `isEscalated`: undecided RTS more than 3 days after the case **opened** (`created_at`) → stage `needs_owner`.
- **Pop-up** (`rts-decision-popup.tsx`, in the dashboard layout): `?prompts=1` → `listRtsPrompts`: undecided open RTS cases with `ask_again_at` passed, for the order's agent, all sales 2 h after the case opened, owners once escalated. Minimize → back in 30 min; refreshes every 5 min.
- **Put back on shelf is explicit (all cases)**: good pieces no longer restock automatically after check + decision. `needsShelving` (checked, decided, not re-ship, good pieces, not `restocked_at`) keeps the stage at `to_do`; the `shelved` action (staff tap "Put back on shelf: done") runs the restock (`return` movement, mirrored to `shelf_stock`), once.
- Priority List Returns tab names the step ("Sales (agent): Resend or cancel?", "Warehouse: put the OK pieces back").

**Only one box came back (built 2026-11-04)** (`scripts/migrations/2026-11-04_returns_one_box.sql`: `partial`, `box_names`). Owner rules: BUSINESS_WORKFLOW.md "Only one box came back". Code in `customer-return-split.ts`.
- **Boxes**: `orders.boxes_config` (2+ boxes; each box's `items[].id` is the `order_items.id`). `searchOrdersForParcel` returns `boxes`; `logReturnedParcel(..., boxIds)` requires a box choice for multi-box orders (all boxes = whole order). Case items = the chosen boxes' items; `createCustomerReturn` sets `partial` when an RTS case covers fewer pieces than the order and then does **not** set the order Returned. A whole-order courier-sync case is narrowed to the box, and an order wrongly set Returned is restored to its last delivery status from `order_logs`.
- **Resend** (`rts_decide` resend needs `shippingPayer` for partial) → after the check, `resend_box` → `resendBoxAsNewOrder`: OK pieces become a new order via `process_order_transaction` at **Packed** (same customer/agent/address/order date, `shipping_payment_type` from the payer, moved boxes with `cod_amount` = new balance). Money: box value = (price − discount) × qty + its share of the order's insurance; leaves the original (subtotal, discount, insurance, total). Paid covers the delivered box first: original keeps min(paid, new total), the rest moves as a pair of `payments` rows (−X on the original, +X on the new order, method "Order transfer", Verified). Linked as `replacement_order_id`. Stock nets to zero: original line reduced (shelf trigger puts back) + stock_level up (`adjustment`, not mirrored), new Packed order takes both down.
- **Cancel** (partial + `cancel_order`): the decision doesn't touch the order; "Remove box from order & put back: done" (`shelved` → `removeBoxFromOrder`, needed even if all damaged) takes the box's lines off the order and its value off the totals (amount_paid unchanged → negative balance = overpaid → owners bell). stock_level +OK pieces (`adjustment`); the line removal puts every piece back on `shelf_stock`, so damaged pieces are taken off again with `change_shelf_stock`.
- **Courier sync** (`useCourierSync`): a Returned row on a multi-box order no longer changes the status or opens a case (message: log it and pick the box).
- Limits: on a resend, damaged pieces of the box stay on the original order (owners decide, e.g. replacement); refunds/credit for an overpaid cancelled box are done by the owners outside the case.

**Part-only returns (built 2026-12-04)** (`scripts/migrations/2026-12-04_part_only_returns.sql`). Owner rules: BUSINESS_WORKFLOW.md "Part-only returns". Code: `customer-return-parts.ts` (reads: `loadBundleRecipes`, `lineUnits`, `allDamagedResolvedForReship`, `reshipDamageCleared`, `pieceLabel`) and `customer-return-swap.ts` (writes: `expandBundleReturnItem` / `expandBundles`, `swapDamagedPartFromShelf`); UI `check-return-row.tsx`, `swap-source-picker.tsx`, `swap-part-dialog.tsx`, `return-pieces-picker.tsx`, `replacement-line-mode.tsx`, `customer-return-items.tsx`.
- **Columns** on `customer_return_items`: `part_description` (single SKU), `parent_product_id` / `parent_product_name` (a row that is one part of a split bundle; same `order_item_id` as the bundle line), `swapped_from_shelf_qty`.
- **Bundles split on demand**: list / get / `getReturnableLines` attach `bundleComponents`. Opening a case can pick parts (validated against the recipe); the check can "Split into parts" (`splitBundles`: the bundle row is replaced by one row per part, qty × qtyPerBundle). Parts of one line count as **bundle units, once** (`lineUnits`): `inOpenCaseQty`, the partial-RTS test, and `customer-return-split.ts` (`movesFor` returns one move per order line; `removeBoxFromOrder` moves stock per case row's own product; a re-sent box carries good + swapped pieces, a bundle only when all its parts are intact). Good parts restock individually (`shelveGoodPieces`; parts have no recipe).
- **Swap from shelf** (`swap_from_shelf`, warehouse/owners; inline in the check with `swapFromShelfQty`): re-ship, checked, not sent yet; `qty ≤ damaged − swapped`; claims the case on `updated_at` and the row on `swapped_from_shelf_qty`; `increment_stock(-qty)` + movement `return` (mirrored to `shelf_stock`) for the bundle part, the chosen loose part, or the same product; `replacementProductId: null` = a spare, no stock. Event `swapped_from_shelf`.
- **Re-ship first**: `computeStage` returns `to_do` (not `needs_owner`) for a re-ship whose damaged pieces are all swapped or replaced; `outcome_done` requires `reshipDamageCleared` (swapped / replaced, or the owners already decided on every damaged piece). The broken pieces still wait for Throw away / 2nd-hand afterwards.
- **Replacement order lines** (`ReplacementLineInput.mode`): `same`, `catalog_part` (a loose-part product, not a bundle or `[DELETED]`), `note_only` (`productId: null`, "[PART ONLY] part — product"). `process_order_transaction` now skips product lookup and stock for null `productId` lines (both loops); `applyOrderStockDelta` and `useShelfGuard` skip them; `shelf_order_targets` already did.

**Before phase 1**: `returns` table + `ProcessReturnDialog` (Orders page) + `/dashboard/inventory/returns` log. `restock` added stock with no check, `exchange` and `writeoff` only logged a row (40 of 44 uses were "exchange"). `useCourierSync` set orders to `Returned` and nothing happened after that.

Original plan:

**One case per order problem** (`customer_returns` + `customer_return_items` + events timeline). Source: RTS / damage reported / customer shipping back. Photo(s), items and qty, what happened (damaged in transit, defective, wrong item, rejected, customer cancelled). Whether the item comes back is the owner's call (below), except RTS, which is always coming back.

| Step | Who | What |
|---|---|---|
| **Opened** | Anyone (agent from the order, staff); auto when courier sync sets `Returned` | Case appears on the open list; owners get a bell alert |
| **Owner decides** (one tap on the phone) | Owners | Re-ship / Send replacement / Full refund / Partial refund (amount) / Store credit (amount, via existing carry-over credit) / Cancel order, **plus "Ask for it back?" yes/no** (default no for damage reports; partial refund is always no, customer keeps it). Optional "Claim from courier" |
| **Waiting for parcel** | — | Only when the owner asked for it back (or RTS); days counted. A replacement can ship now or wait until the item arrives (owner picks) |
| **Check on arrival** (required) | Staff | Each piece: **Good** or **Damaged** (photo). No other way to put a returned piece back in stock |
| **Do the outcome** | Staff / owners | Re-ship → order back to For Shipping, new tracking. Replacement → linked ₱0 order through normal pick/pack. Refund / credit → owner marks sent |
| **Damaged piece** | Owners | Throw away (write-off, loss) or Sell as 2nd-hand. "Never came back" when the customer keeps it |
| **Closed** | — | When the outcome is done and every damaged piece has a decision |

**Stock**: Good piece → back on the shelf (`stock_level` and `shelf_stock` up, mirrored movement type e.g. `customer_return`, consistent with "a return arriving back raises unallocated"). Damaged piece → never on the shelf; held as "returned damaged" until the owner picks throw away / 2nd-hand. Re-ship of an unopened good parcel → no stock movement. Replacement → normal order deduction and pick.

**Open list** (everyone): tabs Needs owner / Waiting for parcel / To check / To do / Done, days open, red when overdue. Owner-decision and to-check cases also go on the Priority List.

**Phases**: (1) cases, owner decision, required Good/Damaged check, open list, auto case from courier `Returned`, owner bell; replace the old Process return dialog. (2) linked replacement orders, refund/credit tied to accounting, Priority List, overdue timers. (3) courier claim tracking (filed / paid amount), 2nd-hand selling, loss report.

**Open questions**: how 2nd-hand items are sold (own SKU or sale price); who pays the shipping when a customer ships an item back. (Answered 2026-10-31: refunds go to Expenses; replacements are one-tap ₱0 orders; who pays replacement shipping is decided per case.)

### Order Stock Deduction: at Creation Only (corrected 2026-10-14)

`products.stock_level` is **Available (Unreserved) Stock** = physical shelf − unpicked reservations (see "Physical Shelf Count Audits" above). The `process_order_transaction` RPC deducts stock **when the order is created**, and order edits (`editOrder`) reverse and re-deduct on that same assumption.

#### Stock Transition Handling
`handleStockStatusTransition(supabase, orderId, oldStatus, newStatus)` in `@/lib/services/orders/order-update` (called by the Orders page, picker, and packer):
1. Moving through `Picked` / `Picked (with issue)` / `Packed` / `Shipped` / etc. does **not** touch stock — it was already taken out at creation.
2. → `Cancelled`: stock is restored (`applyOrderStockDelta(..., +1)`, reason `Order Cancelled: #<id>`).
3. `Cancelled` → anything else: stock is re-deducted (reason `Order Un-cancelled: #<id>`).

**Regression history:** commit `0144a8b` (2026-10-08) switched to "deduct only at pick/pack" in app code but never removed the creation-time deduction from `process_order_transaction`. From 2026-10-08 to 2026-10-14 every picked/packed order was deducted twice (movements with reason `Order Allocated (<status>): #<id>`), and cancelling a `Processing` order did not restore its stock. Fixed by reverting to the creation-only rule above. A one-off repair added the extra deductions back, skipping any that a later manual shelf count had already absorbed. If deduct-at-pick is ever wanted, the RPC, `editOrder`, the cancel helpers, and Inventory Guardian's reservation math must all change together.

#### Manual Stock Adjustments
Authorized inventory/management staff adjust stock in **unallocated** terms (free pieces on the shelf), never raw `stock_level`:
- **UI**: Products Table (`ProductsTable.tsx` → "Adjust Stock" row action; hidden for bundles) opens `ProductUnallocatedStockDialog`, which fetches `GET /api/inventory/unallocated-stock?productId=` and shows the shared `EditUnallocatedStockDialog` — the same dialog, number and audit trail as the Procurement Sheet and Inventory List.
- **Why (changed 2026-10-20)**: the old `AdjustStockDialog` wrote the typed number straight into `stock_level`, which already has open orders netted out, and logged it as a Guardian "Physical Count". Staff typing a shelf count there double-counted lay-aways and pending orders. For example, *Water pot - Gold 2L* was set to 2, but the Procurement Sheet showed 3 because it adds unscanned lay-aways back.

#### Unallocated Stock Tracking & Edit Audit History (added 2026-10-08)
The Procurement Sheet tracks when unallocated stock was last edited and attributes the change to the specific staff member or owner:
- **Last Edit Metadata**: `getProcurementDashboardData` queries `inventory_guardian_memory` (and `inventory_movements` adjustments) for each procurement item to resolve `lastEditedAt` and `lastEditedBy`.
- **UI Attribution & Interactivity**: In `procurement-item-row.tsx`, the unallocated stock number, pencil icon, and date timestamp badge are interactive buttons. Clicking any of them opens `EditUnallocatedStockDialog.tsx`.
- **Embedded Audit Timeline**: `EditUnallocatedStockDialog.tsx` displays the last edit date/time and actor name in the header banner, and embeds `InventoryGuardianMemoryTimeline.tsx` at the bottom of the modal, allowing staff and management to expand and review the complete chronological history of physical count verifications, stock adjustments, and staff notes.

#### Received & Purchase History in the Edit Unallocated Stock dialog (added 2026-10-09)
Above the Guardian timeline, the dialog embeds `ReceiveHistoryTimeline` (`receive-history-timeline.tsx`), a collapsible that lazy-loads `GET /api/inventory/procurement/receive-history?productId=` on first expand. It answers "where did this product's stock come from?" by splitting stock-in into two groups, each with an entry count and unit total:
- **Went through purchase workflow**: `purchase_order_items` whose parent PO is **not** `STAFF_DRAFT` (management tapped Buy). Dated by the PO's `created_at` (the buying timestamp), with supplier, unit cost, and a status derived from `received_qty` vs `expected_qty` (`received` / `partial` / `awaiting`). Bought-but-undelivered lines are listed too.
- **Received without a purchase**: (a) `STAFF_DRAFT` lines with `received_qty > 0` — received straight off the staff sheet without a Buy; and (b) positive `inventory_movements` of type `restock` (any casing) or `initial_stock` — unexpected deliveries, bulk receives, direct restocks, Guardian backfills.
- **No double counting**: movements whose reason starts with `Received from PO` or `Discrepancy reported` are skipped, because those receipts are already represented by their `purchase_order_items` row. `inventory_movements` has no link back to a PO line, so this reason-prefix match is the only join — if `/api/inventory/receive/pending-pos` ever changes those reason strings, update `PO_RECEIPT_REASONS` in the route.
- **Known limits**: a draft line has no receive timestamp, so it is dated by its request date (labelled "Requested"). A draft receipt later repaired via `repairFromPurchaseItem` moves onto a real PO and therefore shows under purchases. Positive manual count adjustments are deliberately excluded (they live in the Guardian timeline).
- **Dialog height**: `DialogContent` here carries `max-h-[90dvh] overflow-y-auto`. The shared `DialogContent` has no height cap, so without it the expanded sections push the footer and close button off-screen with no way to scroll.

#### Inventory List: unallocated stock for every product (added 2026-10-09)
`/dashboard/inventory/print-list` is now labelled **Inventory List** (formerly "Print Inventory List"; the URL is unchanged). Besides the printable count sheet, it shows an **Unallocated** column for every product and lets inventory/management staff edit it.
- **One formula, every page**: `getInventoryListStockInfo` (`src/lib/services/inventory-list-service.ts`) uses the LOCKED shelf formula from `shelf-stock-service.ts`, the same as the Procurement Sheet (see "Unallocated Stock = What Is on the Shelf"). The pages must always show the same number for the same product.
- **Why it is a server route**: the number needs live open-order demand, so the page fetches `GET /api/inventory/unallocated-stock` separately from the product rows (`useAllProductsForPrint`). It computes all ~2,500 products in one call and takes several seconds; the column shows a skeleton until it arrives.
- **Editing**: the cell opens the shared `EditUnallocatedStockDialog`, which posts to `/api/inventory/procurement/edit-unallocated-stock` — same movement log, Guardian memory entry and owner alert as an edit from the Procurement Sheet. The edit button is gated on `canManageProducts`.
- **Bundles**: shown as "-" and not editable, because bundles hold no stock of their own (see "Bundle Products & Assembly Recipes").
- **Print & Excel**: both include the Unallocated column.

---

## Supabase Client Usage

```typescript
// In CLIENT components:
import { useSupabase } from '@/lib/supabase/hooks';
const supabase = useSupabase();

// In SERVER components / API routes:
import { createClient } from '@/lib/supabase/server';
const supabase = await createClient();
```

### ⚠️ The 1000-row query cap (recurring bug source)

An unfiltered `.select()` from the Supabase client **silently caps at 1000 rows** (PostgREST default) — no error, it just quietly returns an incomplete result. This has caused real, confirmed production bugs twice already:
- `useProducts.ts` fetched the whole `products` table unfiltered, ordered by name — once the catalog passed 1000 rows, every product alphabetically past the cutoff (e.g. anything starting with "Ti" onward) was completely invisible in the UI, including newly-added ones. Staff kept re-adding products they couldn't find, creating duplicates.
- `pnl-report.tsx` and `dashboard/page.tsx` fetched all `order_items`/`orders`/`expenses` unfiltered — with 1000+ order_items in the table, this silently zeroed out Cost of Goods Sold and Net Profit for whichever periods landed past the cutoff.

**Rule going forward**: never fetch a full table unfiltered and rely on it being complete.
- If the data is naturally scoped (by date range, by a set of IDs), filter **at the query level** — see `dashboard/page.tsx`'s date-range-scoped `orders` query.
- If the full table genuinely needs to load (e.g. a catalog/list page), page through it explicitly with `.range()` in a loop until a page comes back short — see `useProducts.ts`.
- Never fetch everything and filter/paginate client-side in JS; that's what silently breaks once a table crosses 1000 rows.

---

## AI Layer (Genkit)

Located in `/src/ai/`:

| File | Purpose |
|---|---|
| `genkit.ts` | Genkit stub (no-op); real Genkit only runs under `genkit:dev` |
| `flows/generate-marketing-recommendations.ts` | Generates product marketing copy |

> Receipt scanning is **not** a Genkit flow (though it does call Gemini directly over REST,
> bypassing the broken Genkit bundling). It lives in the Procurement Sheet — see
> **"Scan Receipt"** under the Procurement Sheet section below. Entry: `POST /api/inventory/scan-receipt`,
> readers in `src/lib/receipt-ocr.ts`.

AI flows are called from `/src/app/api/` route handlers, not directly from components.

**Planned** (not yet built):
- `flows/chatbot.flow.ts` — Internal business assistant chatbot
- `flows/order-assistant.flow.ts` — AI-assisted order creation

---

## E-commerce Website (`/website`)

A **separate Vite + React app** deployed independently.

- Has its own `package.json` and `node_modules`
- Connects to the **same Supabase project** for product data
- Currently has no shared type definitions with the main app
- **Integration plan**: Phase 3 will define a shared API contract

---

## Bus Shipping Fees (added 2026-11-05)

Owner workflow: docs/BUSINESS_WORKFLOW.md, "Bus shipping and shipping fees". Bus
orders never went through For Shipping: they sat at Photo / Packed with
`not_for_shipping_reason` "BUS SHIPPING" and were set Shipped by hand, with the bus
typed into `tracking_number`.

- **Tables** (`scripts/migrations/2026-11-05_bus_shipments.sql`, RLS on, service role
  only): `bus_shipments` (one trip: company, destination, fee, kg, declared value,
  boxes, receipt photo, money check `advance_sf / credit_used / sf_owed / sf_extra /
  balance_after`, pop-up state `settled_at / ask_again_at`, `expense_id`) and
  `bus_shipment_orders` (order + `fee_share`). Photos: public bucket `bus-receipts`.
- **Page** `/dashboard/bus-shipping`: tabs Waiting (default) / Record fee / Bus rates
  (`?order=` from the "Ship by bus" buttons on Packed Orders and For Shipping opens
  Record fee; `?tab=rates`). API `/api/shipping/bus` (+ `/photo`), any staff role.
- **Marked for bus** (`bus_ship_requests`, one row per order: company, station, note,
  who/when; `scripts/migrations/2026-11-05_bus_ship_requests.sql`). Service
  `bus-request-service.ts`: `markForBus` (one customer, open statuses, not already on
  a trip; sets `not_for_shipping_reason` = "BUS SHIPPING: company — station" only if
  empty or ours), `unmarkForBus` (clears only our reason), `listBusQueue` (groups by
  customer + company + station; drops marks on closed orders or orders already on a
  trip), `listBusSuggestions` (open orders whose notes / tracking / reason mention
  bus). Saving a trip deletes the marks. `BusCandidateOrder.busPlan` carries the mark,
  and the fee form takes company + station from it.
- **Rules** `src/lib/services/shipping/bus-fee-rules.ts` (pure, used by screen and
  server): `defaultShares` (advance SF first, rest by item value), `busSfResult`
  (advance = `amount_paid − total_amount` above 0, summed over the trip), and
  `estimateBusFees` (3+ weighed trips → least-squares line; else nearest trip scaled
  by kg; no weight → median).
- **Save** `bus-shipment-service.ts`: per order `shipping_fee += share`,
  `total_amount += share`, `balance_due` recomputed, status `Shipped`, tracking text,
  guarded on unchanged `amount_paid` / `total_amount`; store credit −= `credit_used`
  (guarded); one `expenses` row (category `Shipping Fee`, "Bus SF: …"). Any failure
  rolls everything back. Then `order_logs` (snapshot has `bus_shipment_id`) and
  `resolveOpenOrderIssues`. Free shipping: shares are stored for history, orders aren't charged.
- **Pop-up** `bus-sf-popup.tsx` in the dashboard layout, for the trip's
  `sales_person_name` (owners for trips with no agent). Owed clears itself when the
  orders' summed `balance_due` drops to `balance_after − sf_owed`.
- **Reports**: `salesAmount()` in `report-orders-service.ts` (= `total_amount −
  shipping_fee`) for Sales, Sales Summary, Sales by Person and Commission. P&L still
  uses `total_amount` (SF revenue and the SF expense cancel out).

## SPX Remittance Rules

**Location**: `src/app/dashboard/accounting/remittances/page.tsx`

Staff upload SPX's "Account Transaction List" Excel export. For each tracking number in the file, the system matches it to an order and buckets it into one of two paths:

- **Needs payment**: the order isn't yet marked as COD-received — the file's COD amount is applied toward the order's balance (capped at what's still owed), a payment record is created, and any leftover COD is used to offset shipping/processing fees.
- **Already paid**: the order's balance is already settled (e.g. status is `Payment Received (COD)`, or an SPX remittance payment already exists) — the row is informational only (it doesn't touch `amount_paid` / `balance_due`), but the courier fee SPX actually deducted still gets recorded as an Expense.

A duplicate-guard (matches existing Expense descriptions like `SPX ... Fee for Order #XXXXX`) prevents re-uploading an overlapping file from double-recording the same courier fee.

**Double-booking bug (fixed 2026-07-16)**: the actual logic lives in `useSPXRemittance.ts`. For each tracking number, `balanceNeeded` is computed from `order.amount_paid` at fetch time — if a staff member already manually logged the down payment (e.g. an `Installment`-method payment entered as soon as the rider confirmed COD collection, before the remittance Excel was ever processed), `balanceNeeded` correctly comes out to `0`. The code used to then fall into an `else if (order.status !== 'Payment Received (COD)')` branch that applied the *entire* collected COD as a brand-new payment anyway — reasoning "there's still real money here, don't lose it" — which silently double-booked the same down payment as two separate `payments` rows (one `Installment`, one `SPX COD Remittance`) whenever the manual entry preceded the file upload. The fallback branch was removed; `codToApply` is now `0` whenever `balanceNeeded` is already satisfied, matching the older one-off migration script (`scripts/migrations/process_spx.mjs`) which never had this bug. The "already settled" branch (fee-only recording, no new payment) now also fires whenever real COD was reported but none of it could be applied for this reason, so it's still visible in the sync results instead of silently vanishing.

There are also specific rules regarding fees:

1. **Valuation Charge**: (1%) This is charged to the customer (part of the Order Total).
2. **COD Fee**: (~0.5%) This is **not** charged to the customer. It is absorbed by the business as a "hidden fee".
3. **Hidden Fee Calculation**: Since the SPX Excel file might not explicitly break down these fees in separate rows, the system automatically calculates the hidden courier fee by taking the **Expected Collection Amount** and subtracting the **Net Remittance** (COD collected minus any explicit shipping fees in the file).
4. **Installment/Layaway Expected Collection**: For installment orders, the Expected Collection Amount is specifically the expected downpayment minus what has already been paid, **not** the full order total. This prevents the system from inflating courier fees for unpaid future installments.

---

## Payments Dashboard

**Location**: `src/app/dashboard/accounting/payments/page.tsx`

Shows all logged payments across three tabs (Pending / Verified / Rejected). Payments get created via two paths: the initial payment logged at order creation (`src/lib/services/order-service.ts`), and payments logged later against an existing order (`src/components/dashboard/log-payment-dialog.tsx`).

**OCR auto-fill** (`src/app/api/payments/extract-ocr/route.ts`): when a payment has a proof-of-payment image, an async (non-blocking) request fires to this route right after the payment is created. It runs Tesseract.js first — free, runs in-process, no external API or key needed — to read the reference number and amount off the receipt. If Tesseract can't find one of those two fields, it retries with Google Cloud Vision (`GOOGLE_CLOUD_VISION_API_KEY` env var) as a paid fallback; Vision handles real camera photos (glare, angle, background clutter) far more reliably than Tesseract, which is strongest on clean in-app screenshots. Results populate the payment's `reference_number` / `ocr_amount` columns for staff to cross-check against the reported amount. Because Tesseract needs `worker_threads` and a `.wasm` core that Next's bundler/file-tracer won't pick up by default, `next.config.ts` lists `tesseract.js`/`tesseract.js-core` under `serverExternalPackages` and explicitly traces the `.wasm` files in via `outputFileTracingIncludes`.

**Verify via Statement** (`src/app/api/payments/verify-pdf/route.ts`): staff upload a password-protected bank/GCash statement PDF. The route extracts transaction rows from the PDF by grouping `pdfjs-dist` text fragments by Y-position (naively joining all text on a page collapses every row into one string and breaks row boundaries), then matches each Pending payment's OCR'd reference number against a real transaction row. Since a single real transfer can legitimately be split across multiple payment rows (e.g. applied toward two different orders), matching is grouped by reference number and compares the *summed* amount across every payment sharing that reference against the real transaction amount, with a small (₱5) tolerance for minor OCR amount misreads. Matching payments get marked `Verified`.

---

## Installment Pricing, Early Settlement & Payment-Terms Edits (added 2026-07-21)

Installment "interest" exists in **two different places**, and they are NOT the same thing:

1. **Order-level markup** — for an Installment order, `orders.total_amount = downpayment + (monthly_payment × installment_months)`, which staff set higher than the cash price. This applies to every installment order.
2. **Item-level markup** — for installment **first-timers only** (`isInstallmentFirstTimer` in the order dialog), items are priced at `products.installment_price` instead of `selling_price`, so the markup is **baked into `subtotal`** via `selling_price_at_sale`.

**The "cash basis" formula** used everywhere: `subtotal − total_discount + insurance_fee + shipping_fee`. Reverting an installment order to this waives markup #1 automatically, but NOT markup #2 (first-timer item pricing stays in `subtotal`) — which is why the Early Settlement dialog makes the settlement total editable.

### Early Settlement (customer pays off an installment plan early)

Business policy: a customer who received their item may pay the remaining balance in full; the unearned installment interest is **waived by reverting the order to the cash price** — never by recording a discount (discounts would distort margin/sales reports).

- **UI**: Orders table → ⋮ menu → "Early Settlement (Pay in Full)" (`src/components/dashboard/early-settlement-dialog.tsx`). Shown only for Installment orders with `balance_due > 0` that aren't Cancelled/Returned.
- **DB**: `settle_installment_order(payload)` RPC — locks the order row (`FOR UPDATE`), refuses non-installment orders, computes the payment due from the **live** `amount_paid`, inserts the final payment (note records the plan and waived interest), converts the order to `Full Payment` / `Completed` with `balance_due = 0`, and routes any excess prior payments to `customers.store_credit` (+ an `accounting_expenses` "Customer Store Credit Liability" row) — all in one transaction.

### Edit Payment Terms (`src/components/dashboard/edit-payment-terms-dialog.tsx`)

Backed by the `update_payment_terms(payload)` RPC (same atomic/locking approach). Two invariants that were once bugs — do not reintroduce them:

- The dialog's amount field means **"payment collected now"** and is **added** to `orders.amount_paid` server-side. It must never overwrite the accumulated total (the old client-side version wiped prior payments when switching to COD).
- Moving **away** from Installment reverts `total_amount` to the cash basis (including insurance + shipping fees); `balance_due` is capped at ≥ 0 (the old version could go negative when switching to Full Payment). Moving **to** Installment sets `total_amount = amount_paid + payment_now + monthly × months` (the schedule covers only the *remaining* balance).

Both RPCs live in `scripts/migrations/add_settlement_and_terms_rpcs.sql` (applied 2026-07-21 via the Supabase Management API — `SUPABASE_ACCESS_TOKEN` + `SUPABASE_PROJECT_REF` in `.env.local`). Payment-proof uploads and the fire-and-forget OCR trigger stay client-side; everything that touches money is inside the RPCs.

---

## Price List & Price Types (added 2026-10-09)

One physical product is **one SKU with several prices** — never a second "SALE" SKU, which splits stock and orders (see "Duplicate SKU" problems in inventory). All rules live in `src/lib/pricing.ts`; use its helpers everywhere a price is charged or shown.

| Price type | Column on `products` | When blank |
|---|---|---|
| `regular` | `selling_price` | — |
| `sale` | `sale_price`, only while `is_on_sale` and below `selling_price` | not offered (`is_on_sale` alone is a badge-only, same-price sale) |
| `ads` | `ads_price` | sale price, else regular |
| `live` | `live_price` | sale price, else regular |
| `installment` | `installment_price` | regular; applied automatically for first-timer Installment orders |
| `custom` | — (hand-typed) | price managers only, reason required |

- **Order form** (`OrderItemsPanel`): staff pick a price **type** per line; the amount comes from the price list. The price box is read-only except for price managers, whose typed price becomes `custom` and needs a reason. A new line starts on `sale` if the product has one, otherwise `regular`.
- **What is saved**: `order_items.price_type`, plus `price_override_reason` / `price_override_by` for custom lines. The `process_order_transaction` RPC does not know these columns (and deletes/re-inserts lines on edit), so `saveOrderItemPriceTypes` in `orders/order-utils.ts` writes them right after the RPC on both create and edit. Lines from before this change have `price_type = NULL`.
- **Price managers**: Admin/Owner plus `PRICE_MANAGER_EMAILS` in `src/hooks/useRoleCheck.ts` (`canManagePrices`). Only they can edit a product's prices; other product editors see the pricing fields disabled and `useProductSubmit` does not write price columns for them.
- **Price history**: every price change made in the product editor is written to `audit_logs` (`table_name = 'products'`, `record_id` = product id, old/new values of only the changed columns) and shown under Pricing in the Edit Product dialog (`ProductPriceHistory`).
- **Guard**: non-managers cannot create a product or variation whose name contains the word "sale".
- **Enforcement is in the app, not the database** — there is no RLS or trigger behind these rules.
- **Where prices are set**: Products page → edit a product (or a single variant) → **Pricing** section (`ProductPricingFields`): Cash, Installment, Ads, Live, the On Sale switch and Sale Price. Prices are per SKU, so each variant is priced on its own; there is no bulk price editor.
- **Sales workflow**: add the product to the order as usual → it arrives on Sale (if on sale) or Regular → if the customer came from an ad or the Live, change the picker under the product name to Ads or Live → the price fills in. One order can mix types. A special price needs a price manager to open the order, type it, and give a reason.
- **Migration**: `scripts/migrations/add_price_list.sql` adds `products.ads_price / live_price` and `order_items.price_type / price_override_reason / price_override_by`. Applied to production 2026-10-09 via the Supabase Management API. `selectWithPriceColumns` (in `pricing.ts`) still retries product reads without the two new columns if they are ever missing (e.g. a fresh database), so the order form degrades to regular/sale prices instead of breaking.
- Per-item `discount` on an order is still free-typed by any staff.

---

## Cost of Goods Sold (COGS) & Just-In-Time Costing

This business runs **just-in-time inventory** — a product is bought only after a customer orders it, so the real cost is not known at order-creation time. `order_items.cost_price_at_sale` is snapshotted from `products.initial_unit_cost` the moment an order is created (in the `process_order_transaction` Postgres RPC, defined in `update_order_func.sql` at the repo root) and **never updated automatically after that** — so for a JIT business this snapshot is usually `0` until something explicitly backfills it.

**Where the real cost gets captured**: the Procurement Sheet (`src/app/dashboard/reports/procurement/page.tsx`, "Click 'Buy' to record items as you shop") is where staff enter what they actually paid. `POST /api/inventory/procurement` ([route.ts](src/app/api/inventory/procurement/route.ts)) does three things when a purchase is recorded:
1. Updates `products.initial_unit_cost` (so *future* orders snapshot the right cost going forward).
2. **Backfills `order_items.cost_price_at_sale`** for the orders that were actually waiting on this product — oldest first, only fully covering an order line if the purchased quantity can cover it entirely (a line's cost is never split across two purchases). Extra units bought beyond current demand aren't assigned to any order; they're already handled by the `initial_unit_cost` update, since the next order placed will snapshot that value.
3. Auto-resolves any open `procurement_issues` for that product.

Products that have genuinely never been purchased (no cost on file anywhere) can't be backfilled automatically — those need a real "Buy" action before their cost is known. **Known limitation**: there's no true FIFO/batch cost tracking (the `stock_batches` table exists in the schema but nothing ever writes to it — it's dead code, despite the "FIFO" naming that used to appear in the P&L report). If a product is bought at one price, then bought again later at a different price before the first batch sells through, a future order may get costed at whichever price was entered most recently rather than the price of the specific physical unit sold.

**Where COGS gets consumed** — two independent implementations that must stay in sync:
- Dashboard home (`src/app/dashboard/page.tsx`) — Net Profit widget, scoped to the selected date range at the query level.
- P&L Statement report (`src/app/dashboard/reports/pnl-report.tsx`) — same calculation, its own date-range picker.

Both sum `order_items.cost_price_at_sale × quantity` for non-void (`Cancelled`/`Returned` excluded) orders in the period, then subtract expenses **excluding category `"Cost of Goods Sold"`**.

⚠️ **That exclusion used to be described as avoiding double-counting. It wasn't** (corrected 2026-07-22). COGS is computed *only* from `cost_price_at_sale`; the `expenses` table is never read back for it. So an expense row written under category `"Cost of Goods Sold"` was excluded from operating expenses **and** never counted as COGS — it landed nowhere and silently vanished from the P&L. The old Encode Pending Costs handler wrote exactly such a row on every save, stranding **171 rows / ₱229,983 (2026-05-27 → 2026-06-17)**. It no longer writes them; `cost_price_at_sale` is the single path that moves COGS. The historical rows are still unreconciled — see the backfill note below.

**Gotcha worth remembering**: expense records use the column `expense_date`, not `date` or `created_at` (both of those were used by mistake in different files and either error outright or silently return nothing). Every `expenses` insert in the codebase writes to `expense_date` — filter by that column, always.

**Gotcha**: this data is exactly what tripped the 1000-row query cap described under "Supabase Client Usage" — always scope these queries by date range at the query level, never fetch-everything-then-filter.

### Uncosted receipts: stock that arrives before anyone knows the price (added 2026-07-22)

The JIT loop above assumes every purchase goes through "Buy", which is where `supplier_id` and `unit_cost` are set. **One path deliberately bypasses it.** `GET /api/inventory/receive/pending-pos` does *not* filter out `STAFF_DRAFT` items ("so that inventory can receive them even if management hasn't finalized the amount/qty"), so inventory staff can receive goods straight off the to-order sheet. The POST then calls `increment_stock` with `new_unit_cost: poItem.unit_cost || 0` — **stock enters inventory costed at ₱0, with no supplier**, and the buy never reaches the Purchases Report. This is intended: staff genuinely don't know the price, and suppliers are management-confidential (see below). The cost is meant to be encoded afterwards.

Backlog when this was first measured (2026-07-22): **495 zero-cost RESTOCK movements / 11,804 pcs** since 2026-06-05, and 39 `purchase_order_items` rows received with no supplier or cost.

**Two surfaces fix it, keyed off different tables:**

| Surface | Keyed by | Use when |
|---|---|---|
| Purchases Report warning banner ([purchases-report.tsx](src/components/dashboard/reports/purchases-report.tsx)) | `purchase_order_items` | The buy is missing from the report |
| Encode Pending Costs (`/dashboard/inventory/pending-costs`) | `inventory_movements` | Stock entered at ₱0 from any path |

They don't list identical sets — a row missing *only* a supplier (cost already present) never appears on the Encode screen, which filters `unit_cost = 0`. Shared steps live in [purchase-repair-service.ts](src/lib/services/purchase-repair-service.ts) precisely so the two can't drift; the COGS half is [cost-backfill-service.ts](src/lib/services/cost-backfill-service.ts), also called by the normal Buy flow.

**A repair touches four things** — miss any one and the money stays unaccounted:
1. The `inventory_movements` ledger row (cost + supplier name), *amended in place* rather than offset by a compensating adjustment. If no uncosted receipt exists to amend, a quantity fix books its own `adjustment` movement — stock never moves without a trail.
2. `products.initial_unit_cost` + the `supplier_pricing` price book.
3. **`order_items.cost_price_at_sale`** via `backfillOrderItemCosts` — the only thing that actually moves the P&L.
4. The `purchase_order_items` row, moved onto a real PO **dated to when the goods landed**. Required because the report buckets by the parent PO's `created_at` and skips `STAFF_DRAFT` POs entirely — setting supplier/cost in place is not enough. An item already on a real PO is left where it is; moving it would rewrite a purchase date already known to be correct.

**Date attribution**, in priority order: the date a human entered → the uncosted receipt movement → *any* RESTOCK movement → the item's `created_at`. **Never `now()`** — an early version fell through to the default and filed a Jul 18 buy under Jul 22. `inventory_movements` has no FK back to `purchase_order_items`, so matching is best-effort on `product_id`; the date field is editable in the banner for exactly that reason.

**⚠️ `expected_qty` is demand, not a purchase quantity.** On a `STAFF_DRAFT` line it's a live counter of how many units customers are waiting for — `POST /api/inventory/procurement-request` adds to it, `autoCleanupStaffDrafts` subtracts and deletes the line at zero. The Purchases Report values purchases at `expected_qty`, so leaving it alone meant **reported spend could drift on a day nothing was bought** (a cancelled order lowers the counter, shrinking a historical purchase total). Recording a purchase therefore pins `expected_qty = received_qty` — **but only for `STAFF_DRAFT` lines**. On a real PO `expected_qty` means "what we ordered", and a shortfall against it is genuine information about an undelivered balance; overwriting it would erase that.

**Still open**: the 171 stranded expense rows. The reconciliation is a one-time script, not a screen — the recoverable slice is ~**₱61,777 across 113 zero-cost sold order lines**, priced from the latest costed RESTOCK movement per product (`initial_unit_cost` recovers only ₱5,030, since later product edits reset it). 21 further lines have no cost recorded anywhere and need a human. The expense rows should be *recategorised*, not deleted, so they can never double-count if the P&L logic changes.

**UI gotcha (recurring):** shadcn's `<ScrollArea>` puts `overflow-hidden` on its root while the viewport is `h-full`, so a `max-h-*` class **clips** content instead of scrolling it — the banner silently showed 4 of 39 rows. Use a plain `div` with `overflow-y-auto` for a max-height scroll region. The "By Product (Consolidated)" tab still has the same latent pattern.

---

## Buying days on the Receive screen (added 2026-07-22)

Management taps **Buy** item by item, so each purchase creates its own PO with `notes = null`. The receive screen groups by `notes`, which meant every buy fell through to a hardcoded `'Unknown Batch'` heading with no date. `GET /api/inventory/receive/pending-pos` now derives the heading instead: `STAFF_DRAFT` → "Pending Staff Requests", a named batch → its own name, otherwise **"Purchases — <PHT date of the PO>"**. Sorted newest buying day first, staff requests last (they're the not-yet-bought backlog, not a delivery). **Update 2026-10-29**: `STAFF_DRAFT` lines are no longer returned at all — see "Receipt-first receiving".

This is display-level only — no change to PO structure, so the Purchases Report keeps a distinct timestamp per buy, and it fixed all existing rows retroactively.

**⚠️ Supplier confidentiality**: staff must not learn who the business buys from. `pending-pos` returns only product name, quantities and `batchName` — **no supplier field**, and nothing on the staff-facing receive path exposes `purchase_order_items.supplier_id`. `procurement-batch`'s consolidation omitting `supplier_id` is deliberate for the same reason, not an oversight. (The manual "Record a new shipment" form that let staff type a supplier name was removed on 2026-10-29.) **Never add a supplier column to a staff-facing inventory screen** — see "Supplier / cost hiding for non-admins" for the screens gated so far.

---

## Pending-receive queue: the draft-line lifecycle (recurring bug source)

**Location**: "Pending Incoming Items" on the Receive screen (`pending-purchases.tsx` → `usePendingPurchases.ts`), backed by `GET /api/inventory/receive/pending-pos`.

**What the queue lists**: every `purchase_order_items` row with `status = 'pending_receipt'`, filtered to those with something left to receive — `remaining = expected_qty - received_qty > 0`. A row whose `received_qty` has caught up to (or passed) `expected_qty` has `remaining = 0` and is **filtered out**, even if its status is still `pending_receipt`.

**Display quirk**: the bold number under the "Expected Qty" column is actually the **remaining** (`expected_qty - received_qty`), and "(N prev. received)" is `received_qty` — not the raw `expected_qty`. So "1 / (6 prev. received)" means `expected_qty = 7, received_qty = 6`.

**The one-shared-line model**: out-of-stock reports funnel into a single `STAFF_DRAFT` `purchase_order_items` row **per product** (created/updated by `POST /api/inventory/procurement-request`). Historically that same row was reused for every subsequent request for that product. Receiving increments `received_qty` on it; `autoCleanupStaffDrafts()` can lower `expected_qty` on it without touching `received_qty`.

### Borrow/replace cycle stranded re-requests (fixed 2026-07-27)

Real workflow that exposed this: an item is pulled back **out** of an already-picked order because it's needed elsewhere before that order ships; staff re-scan the order to re-flag it out of stock (re-request); the replacement arrives and is received; then the item gets pulled again — the same loop repeats several times per order.

Because every cycle reused the one shared draft line, `received_qty` accumulated past `expected_qty` (e.g. `received 4 / expected 1`), so the line's `remaining` sat permanently at 0. A re-scan still re-flagged the order (new open `order_issues` row, sales rep notified) and flipped the line back to `pending_receipt`, but produced **no receivable line** — the queue's `remaining > 0` filter hid it. Symptom: "I scanned an old order and it didn't show up in the pending-received list." Only *old* orders (ones that had already been through a full request→receive cycle) hit it.

**Fix** ([procurement-request/route.ts](src/app/api/inventory/procurement-request/route.ts)): only merge a new request into a draft line that is still an **open request** — `received_qty === 0 || received_qty < expected_qty`. A line already received against belongs to a *completed* cycle, so it's left alone and a **fresh line** is started for the new cycle, keeping each cycle's `expected`/`received` aligned. There's no unique constraint on `(po_id, product_id)`, so multiple lines per product on the STAFF_DRAFT PO are allowed; because a finished line becomes `status = 'received'`, only ever **one open (`pending_receipt`) line per product** exists at a time — the invariant the Procurement Sheet's `draftMap` (keyed by `product_id`) relies on still holds.

### Short-delivery phantom remainder (purchaser encoding mistakes)

A genuine purchase received short leaves a correct non-zero remainder: receiving 6 against an expected 7 logs `inventory_movements` "Received 6 out of 7 remaining — <reason>" and leaves the line at `remaining = 1`, still waiting. But if the over-order was a **purchaser typo** (they encoded 7 when only 6 were ever coming), that "1 waiting" lingers in the queue forever — nothing more will arrive to receive against it. Two ways to clear it:

- **Close it at the received qty** — set `expected_qty := received_qty`, `status := 'received'`. Keeps the buy in the **Purchases report** and records the truth (ordered 6, received 6). Preferred, but there is **no UI to edit `expected_qty` down** today, so it's a manual data correction.
- **Delete it** — the trash button calls `POST /api/inventory/receive/pending-pos/cancel`, which only `DELETE`s the `purchase_order_items` row. Stock (`products.stock_level`), `inventory_movements`, and product cost (`initial_unit_cost`) are **untouched** — the already-received units stay counted. The only loss: that buy no longer appears in the **Purchases report** (the PO line *is* the record). Fine for a pure mis-encode the business doesn't want on the books.

**Gap worth closing**: the Receive screen only offers "receive more" or "delete" — there's no "delivery complete / close the short remainder" action that would set `expected_qty := received_qty` from the UI. Until that exists, closing a short line without deleting the purchase record is a manual DB edit.

**Update 2026-10-09**: the Procurement Sheet's **Today's Purchases** popup (next section) can now lower a purchase's quantity down to what was received, which closes the line as `received` and keeps it in the Purchases report.

---

## Procurement Sheet is Owner/Admin only (enforced 2026-10-09)

The sidebar only ever listed the Procurement Sheet for management, but nothing stopped an Inventory account from opening `/dashboard/reports/procurement` by URL — where it saw supplier names as section headings, unit costs, and working Buy / Change Supplier controls. Closed on both sides:

- **Pages**: `reports/procurement` and `reports/trial-procurement` render an "Admins only" notice for non-management and skip their data fetch.
- **API** ([/api/inventory/procurement](src/app/api/inventory/procurement/route.ts)): `POST` / `PATCH` / `DELETE` return 403 for non-management. `GET` returns **only `reconciliationItems`** (product, stock, explaining order — no supplier or cost) with the other three arrays empty, because Reports → Stock Reconciliation ([to-order-report.tsx](src/components/dashboard/reports/to-order-report.tsx)) is open to Inventory and reads that list from this route. Don't turn the `GET` into a flat 403 without moving that report off it.
- **Staff entry point for Today's Purchases**: since the sheet is closed to them, Inventory staff open the popup from the **Today's Purchases & Received** button on Receiving (`inventory/receive`). It is the same component; the server decides what it shows. Admins see links to Snap Receipt and Purchases & Receipts there instead.
- Reports → Purchases no longer shows staff the saved-receipt-scans banner (the scan carries the supplier name and a photo of the receipt).

The role check is `isManagementUser()` in `purchase-summary-service.ts`, reading `roles` / `role` from the session user's `app_metadata` and `user_metadata` — the same metadata `useUserProfile` builds the client-side roles from, so the two can't disagree.

**⚠️ Not closed by this**: several screens read Supabase directly from the browser (e.g. `useReceiptDrafts` on `procurement_receipt_scans`, and `products.supplier_pricing` in `to-order-report.tsx` / the product details dialog). Hiding UI does not stop a staff session from querying those tables; that needs row/column-level security in the database, which has not been done. (The product details dialog's Supplier Pricing table is hidden from non-admins since 2026-10-29, but the data is still fetched.)

---

## Today's Purchases summary on the Procurement Sheet (added 2026-10-09)

**Location**: green **Today's Purchases** button in the Procurement Sheet header → [todays-purchases-dialog.tsx](src/components/dashboard/procurement/todays-purchases-dialog.tsx) (since 2026-10-29 a wrapper around `todays-purchases-panel.tsx`, which also renders the full-page **Purchases & Receipts**), backed by [/api/inventory/procurement/day-purchases](src/app/api/inventory/procurement/day-purchases/route.ts) and [purchase-summary-service.ts](src/lib/services/purchase-summary-service.ts).

**What it is**: the end-of-buying-day review — every recorded buy for one PHT day (defaults to today, date picker for earlier days), including lines already received, each with a Pending / Partial / Received status. This differs from the sheet's bottom "Purchased & Expected to Receive" table, which only lists lines still awaiting receipt.

**Same definition of "a purchase" as the Purchases report**: both call `fetchPurchasesInRange()` (non-`STAFF_DRAFT` `purchase_order_items`, bucketed by the parent PO's `created_at`), so the popup and Reports → Purchases can never disagree. The popup has its own route only because `/api/reports/purchases` also builds the all-time uncosted-receipts backlog and scans the whole product catalog, which is too slow for a quick popup. `isManagementUser()` lives in the same service and is shared by both routes.

**Confidentiality tier**: Owner/Admin see the list **grouped by supplier** with unit cost, line total, per-supplier subtotal and day total. Everyone else gets a flat list (product, qty, status, time) — the route blanks `supplierId` / `supplierName` / `unitCost` / `totalCost` and returns no supplier list, so the values never reach the browser. `PATCH` likewise ignores `unitCost` / `supplierId` from non-management callers.

**Fixing mistakes** — `PATCH` (edit) and `DELETE` (remove) on the same route, both requiring a signed-in session:

| Action | Who | Rule |
|---|---|---|
| Edit quantity | any signed-in user | Whole number ≥ 1; staff can't go below `received_qty`, Owner/Admin can (see Received tab). Recording a buy doesn't move stock (receiving does), so this only changes what receiving expects. Status becomes `received` when `received_qty` has caught up, else `pending_receipt`. |
| Edit unit cost / supplier | Owner/Admin | See the cost cascade below. |
| Remove | any signed-in user | Only while `received_qty = 0`; the trash icon is hidden otherwise. Deletes the line, and the PO too if it was its last line. The product reappears on the sheet if orders still need it. |

**Cost-correction cascade** (`editPurchaseLine`): the buy flow copies a line's cost onto `products.initial_unit_cost`, the `supplier_pricing` price book and waiting orders' `cost_price_at_sale` (`backfillOrderItemCosts`), and receiving copies it onto the `RESTOCK` movement. A corrected cost is pushed to each of those **only where it still holds the old wrong value**, so a cost since set by a newer purchase is left alone. The movement is matched best-effort (latest `restock` of the product at the old cost — there is no FK from `inventory_movements` to the purchase line).

### Received tab: bought vs received (added 2026-10-09)

The popup has two tabs. **Purchases** is the list above. **Received** lines up every receipt of the day against the purchase behind it (`fetchReceivedComparison`, rendered by [received-comparison.tsx](src/components/dashboard/procurement/received-comparison.tsx)) so the business can see what arrived versus what was bought.

**Why it exists — the "purchases" were mostly not purchases.** The intended flow is: the buyer records the buy, then staff receive against it. In practice the buy is often not entered (only the owner's wife may see supplier + price, so staff can't encode the receipt), and receiving then manufactures the record itself. On 2026-10-09 an H.A. Kitchenware receipt of 16 lines / ₱61,270 had **none** of its lines entered by a person, yet 7 showed up as purchases. Three paths produce a receipt with no real purchase:

| Kind | How it happens | What exists afterwards |
|---|---|---|
| `auto` | Staff receive a to-order (`STAFF_DRAFT`) line and the product's cost + supplier are known from history → `repairFromPurchaseItem` auto-records it. | A purchase line whose qty is **whatever staff counted** and whose price is the **last** price. Looks like a normal buy; bought always equals received. |
| `draft` | Same, but no cost is known, so nothing is auto-recorded. | Line stays on the `STAFF_DRAFT` PO with `received_qty > 0`; movement is `'Received from PO'` at cost 0. |
| `unexpected` | Item wasn't on the pending list, staff add it by hand. | Only a `RESTOCK` movement with `reason = 'Unexpected Delivery Item'`. No purchase line at all. |

The other kinds are `checked` (a buy was entered before the goods arrived — the only case where bought-vs-received is a real check), `confirmed` (one of the three above after an admin checked it) and `pending` (bought that day, nothing received yet).

**How a receipt is linked to its purchase** — **since 2026-10-30 the movement's `po_item_id` wins when present** (receipts since 2026-10-21 carry it; a link to a `STAFF_DRAFT` line means no real purchase → `draft`). Before that fix, two open buys of the same product (e.g. two Pinduoduo orders) pinned a delivery on the *newest* order, showing an in-transit order as "50 short". For older receipts with no link it is still product + time: the latest non-draft line for the product whose PO was created at or before the receipt (30-day lookback). **A PO whose `created_at` equals the receipt's timestamp (±2s) was created BY that receipt** — `createBackfillPurchaseOrder` stamps the PO with the movement's timestamp — and that equality is the only thing that tells `auto` from `checked`. Don't change how backfill POs are dated without revisiting this.

**"Checked" state lives in the movement's `reason`** (no schema change): recording an unexpected receipt rewrites it to `'Unexpected Delivery Item (recorded as purchase)'`; confirming an `auto`/`draft` one appends `' [purchase confirmed]'`. These strings are the only marker — don't reword the constants in `purchase-summary-service.ts` without migrating existing rows.

**The admin flow** (Owner/Admin only; staff see product / bought / received / result, no inputs — on an unchecked row their Bought side shows the product and the staff count, the same quantity the admin's box is pre-filled with, never price or supplier): for each highlighted row, type the **bought quantity and unit price from the supplier's receipt** and press Confirm (`auto` → `PATCH` with `confirmMovementId`) or Record (`unexpected` / `draft` → `POST`, cost > 0 required). Supplier and price are pre-filled from `suggestSupplierAndCost()` but are history, not this receipt. Each supplier header shows the checked total and the total *with the values typed so far*, so it can be matched to the receipt total before saving. Bought may differ from received in either direction — the row then shows "+N over" / "N short" — which is why management edits may set `expected_qty` below `received_qty` (`allowBelowReceived`); staff edits still can't. **None of this moves stock**: a miscount is corrected with a stock adjustment, not here.

**Scan receipt per supplier (added 2026-10-28)**: each supplier box on the Received tab (admin only) has a **Scan receipt** button. The photo goes to `POST /api/inventory/scan-receipt` with that supplier and the box's products as candidates; it is **read, never stored**. Matched lines fill the unchecked rows' Bought qty + price (marked "Filled from the receipt"); a notes panel lists receipt lines not received today, qty differences against already-recorded rows, unmatched lines, and received items missing from the receipt. **Confirm all N** saves the filled rows in sequence and reloads once. Photos are downscaled in the browser with `receiptFileToDataUri` ([receipt-image.ts](src/lib/receipt-image.ts), shared with `ScanReceiptDialog`).

- `POST` for `unexpected`: creates a PO dated to the receipt with `expected_qty` = bought, `received_qty` = the movement quantity, stamps cost/supplier on the movement, applies product cost / price book / primary supplier, backfills order COGS.
- `POST` for `draft`: runs `repairFromPurchaseItem` on the product's latest received `STAFF_DRAFT` line (same repair as the Purchases report banner), then applies the bought quantity.
- Encoding a cost through **Encode Costs** (`/api/inventory/pending-costs/save`) does *not* clear an `unexpected` row: with no purchase line to link to, that screen fixes the ledger and COGS but still leaves no purchase record.

**Badge**: the sheet's Today's Purchases button and the Received tab show the day's count of `auto` + `draft` + `unexpected` rows (`?countOnly=1`, which skips the supplier/cost suggestions). The Purchases tab flags `auto` lines inline and warns that its totals may be incomplete while that count is above zero.

**Not covered**: a receipt line that staff never received and nobody entered has no row anywhere — it only shows as the supplier total coming up short.

**⚠️ Known limits**:
- **Order COGS is only re-costed when the wrong price is unique to that one purchase line.** There is no link from an order line back to the buy that costed it, so if another purchase of the same product carries the same unit cost, `recostOrderLines` does nothing and those order lines need a manual check.
- **Remove does not roll back costs.** The product default cost, price-book entry and order COGS the mistaken buy already wrote stay as they are — the previous values aren't stored anywhere to restore.
- A supplier change adds/updates the new supplier's price-book entry but does not delete the entry the mistaken buy created for the wrong supplier.

---

## Correcting a mis-counted receipt: "Received today" (added 2026-10-21)

**Where**: Receiving (`/dashboard/inventory/receive`, called Bulk Receive before 2026-10-29), the **Received today** card under Pending Incoming Items ([received-today.tsx](src/components/dashboard/inventory/received-today.tsx)) → `GET/POST /api/inventory/receive/receipts` → [receipt-correction-service.ts](src/lib/services/receipt-correction-service.ts).

**Who can edit** (checked server-side from the session, not the request body):
- The person who received it, **same PHT day**, until an admin has checked it on the Today's Purchases → Received tab (`isConfirmedReason(reason)`: `[purchase confirmed]` suffix or `recorded as purchase`). A `checked` line (buy entered before arrival) has no confirm step, so it stays editable all that day.
- Owner/Admin: any receipt, any day (date picker). Staff only see today.

**Links that make it possible** (migration `scripts/migrations/add_receipt_links_to_movements.sql`, all nullable): `inventory_movements.po_item_id`, `warehouse_id`, `performed_by_id`, `performed_by_name`, `corrects_movement_id`. Written by `POST /api/inventory/receive/pending-pos` for PO receipts and unexpected items via `insertLinkedMovement` (falls back to a plain insert if the columns are missing, so receiving never breaks). **Receipts made before the migration have no `warehouse_id` and can't be edited** — they show a lock; use Adjust Stock. `repairFromPurchaseItem` repoints `po_item_id` when it splits a staff draft onto a new line (returns `lineId`), and `recordUnexpectedReceipt` links the movement to the line it creates.

**What one correction (old → new qty, 0 = undo) does**, in this order:
1. **Purchase line** `received_qty += delta`, status recomputed — a line that drops below `expected_qty` goes back on Pending Incoming Items. An **auto-recorded** line (PO `created_at` within 2s of the receipt, not confirmed — its "bought" is just the staff count) also moves `expected_qty`; undone to 0 it is deleted with its `procurement_request_sources` and its PO if empty. Confirmed/checked lines keep `expected_qty` (bought is the admin's number).
2. **Stock** `increment_warehouse_stock(product, movement.warehouse_id, delta)`. **Allowed to go negative** — `stock_level` is net of reservations, so negative = orders waiting for units that never arrived, which Need to Buy already picks up. The dialog warns instead of blocking.
3. **The receipt movement is amended in place** (`quantity_change := new`), or **deleted** when undone. Every consumer that reads RESTOCK movements (Received tab, receive history, Encode Costs, `findReceiptMovement`) therefore sees what arrived without netting anything.
4. **Trail**: a zero-quantity `movement_type = 'receipt_correction'` note row ("Receipt corrected: 10 → 1 pcs by …", `corrects_movement_id` → the receipt, null when undone) + an `audit_logs` row with old/new qty.
5. Staff corrections ping Admins/Inventory leads on the bell (`fanOutStaffNotifications`); admin corrections don't.

**Not covered**: Order COGS backfilled by an auto-record is not un-costed when the quantity drops (unit cost is still right). A wrong-product receipt is fixed as Undo + receive again on the right line. (The old Bulk Inventory Receiving form this section used to exclude was removed on 2026-10-29, see next section.)

---

## Receipt-first receiving, Snap receipt & supplier hiding (added 2026-10-29)

Business context lives in `docs/BUSINESS_WORKFLOW.md` (loaded for every agent via `CLAUDE.md`). Short version: the owners buy in Divisoria themselves and historically skipped recording purchases; staff then "received" stock with nothing behind it, so costs were guesses and miscounts went unnoticed. Suppliers and costs are owner-only.

### The three pages (Inventory Management)

| Page | Route | Who | What |
|---|---|---|---|
| **Receiving** (was "Bulk Receive") | `/dashboard/inventory/receive` | Inventory + Admin | Count in what was recorded as bought; match snapped receipt lines; Received today |
| **Purchases & Receipts** | `/dashboard/inventory/purchases-receipts` | Admin only | Same content as the Today's Purchases popup, full page, opens on the Received tab (bought vs received by supplier, per-supplier **Scan receipt**) |
| **Snap Receipt** | `/dashboard/inventory/snap-receipt` | Admin only | Phone page: optional supplier tap → photo(s) → done |

The Today's Purchases popup and the Purchases & Receipts page share one component, [todays-purchases-panel.tsx](src/components/dashboard/procurement/todays-purchases-panel.tsx); [todays-purchases-dialog.tsx](src/components/dashboard/procurement/todays-purchases-dialog.tsx) is a thin Dialog wrapper. Staff open the popup from Receiving; admins get links to the two admin pages instead.

### Receipt-first rule

**Staff can only receive what the owners recorded as bought** — a real (non-`STAFF_DRAFT`) `purchase_order_items` line from Buy / Scan Receipt on the Procurement Sheet, an online order, or Snap Receipt.

- **`STAFF_DRAFT` lines are no longer listed on Receiving.** They are staff procurement requests tied to customer orders — the shopping list (the Priority List treats them as state `buy`), not deliveries. Listing them is what let staff receive goods nobody recorded. `GET /api/inventory/receive/pending-pos` filters them out; they stay on the Procurement Sheet / Priority List. **Never delete them as "backlog"** — a snapshot of the 85 open requests at the switch is in `scripts/reports/staff_requests_snapshot_2026-10-29.csv` (local, untracked).
- **Server gate**: [receipt-gate-service.ts](src/lib/services/receipt-gate-service.ts) `checkReceiptGate()` runs in `POST /api/inventory/receive/pending-pos` **before any write**. A submission containing a `STAFF_DRAFT` line or any unexpected item → 403 for non-admins (even with an `overrideReason`); admins must send a non-empty `overrideReason`, logged per item to `audit_logs` (`logReceiptOverrides`, `new_values.override = 'received without receipt'`). Movement `reason` strings are untouched on purpose — `UNEXPECTED_REASON` is matched by equality in `purchase-summary-service.ts`.
- **Something arrived that isn't listed**: staff add it at the bottom ("Arrived but not on the list?" → `PendingProductSearch`). For staff the row shows **"No receipt yet / Ask the owners on Facebook"**, no qty box, no Save; the team asks over Facebook (an in-app "Ask for receipt" bell was built and removed at the owner's request). The list is kept in `localStorage` (`receivingAddedItems`) and an entry drops off by itself once its product appears in the pending list (pending-pos now returns `productId`). Admins see Save, which prompts for the override reason.
- The Bulk Inventory Receiving form (`useBulkReceive`, deleted) was removed: 2 uses in 90 days, and it let stock in with no purchase.

### Snap Receipt pipeline

Built so the owners' whole job is "take the photo". Files: [snap-receipt-view.tsx](src/components/dashboard/procurement/snap-receipt-view.tsx) + [useSnapReceipt.ts](src/hooks/useSnapReceipt.ts) (client), [purchase-receipt-service.ts](src/lib/services/purchase-receipt-service.ts) (server), routes `api/inventory/purchase-receipts` (`GET` recent receipts + suppliers, `POST` start a receipt), `api/inventory/purchase-receipts/photo` (`POST` one photo, `maxDuration` 60), `api/inventory/receipt-lines` (`GET` lines to match, `POST` resolve). Admin routes check `getRequestEditor().isManagement` ([request-editor.ts](src/lib/services/request-editor.ts), session-based).

Per photo (`processReceiptPhoto`):
1. Uploaded to the **private** `purchase-receipts` storage bucket as `<receiptId>/<photoId>.jpg`, row in `purchase_receipt_photos` (`reading` → `read` / `failed`).
2. Read with `readReceiptImage()` from [receipt-matching.ts](src/lib/receipt-matching.ts) (Gemini first, Tesseract / Vision fallback — moved out of the Scan Receipt route so both scanners share it).
3. Matched: a remembered staff match in `receipt_line_aliases` (keyed by supplier id or `''` + normalised `textKey(description)`), else exact supplier code, else name score ≥ **0.6** (`AUTO_NAME_THRESHOLD`, stricter than Scan Receipt's 0.34 shortlist threshold because nobody reviews these). Bundles never auto-match.
4. Sure lines are aggregated by product and recorded through `processProcurementPurchases` — the same path as Buy — **passing each product's open `STAFF_DRAFT` line as `draftItemId`** so the purchase takes over the request (otherwise the item would stay on the shopping list and get bought twice). Supplier may be null ("Don't know"); cost comes from the receipt line.
5. Every line is stored in `purchase_receipt_lines` (`recorded` / `unmatched` / `not_product` / `not_in_list`) with `po_id`, so the receipt can be audited later.

Photos upload one at a time from a queue while the page stays open (photos added mid-upload join the queue; failures keep a Retry). On iPhone the page must stay open — no background upload.

**Staff matching** — [receipt-lines-to-match.tsx](src/components/dashboard/inventory/receipt-lines-to-match.tsx) + [useReceiptLinesToMatch.ts](src/hooks/useReceiptLinesToMatch.ts), shown above Pending Incoming Items as "From receipts: match these". `GET receipt-lines` returns **only `id`, `description`, `createdAt`** (no qty, price or supplier). Actions: **Pick the product → Confirm** (records a purchase for that one line via the same `recordPurchases`, upserts the alias, then the item appears in the list below to count in), **Not a product** (bag / fee / discount), **Not in our list** (shows on the owner's Snap Receipt page with qty × price so they can add the product). A line already handled returns "Someone already handled this line".

**Tables** — `scripts/migrations/2026-10-29_purchase_receipts.sql` (applied by the owner via the SQL editor): `purchase_receipts`, `purchase_receipt_photos`, `purchase_receipt_lines`, `receipt_line_aliases`. **RLS is on with no policies**: only the service role (API routes) can read them, so receipt prices never reach a staff browser. Verified: an anon-key read returns `[]`.

### Supplier / cost hiding for non-admins

Added an `isManagement` gate to every screen that showed supplier names or costs to Inventory accounts (Jas included):

| Screen | Was showing | File |
|---|---|---|
| Products → View Details | Supplier Pricing table (supplier + unit cost) | `view-product-details-dialog.tsx` |
| Stock Batch List | Supplier column (unit cost was already gated) | `app/dashboard/inventory/batches/page.tsx` |
| Inventory History | Supplier column; Edit form's Unit Cost and Supplier fields | `inventory/movements/page.tsx`, `inventory/edit-movement-dialog.tsx` |
| Notification details | "Supplier: …" | `notification-details-dialog.tsx` |
| Alerted Items Review trail | Supplier + cost per movement | `inventory/alert-review-trail-dialog.tsx` |

Checked live with an Inventory account on 2026-10-30. **UI-level only**: the browser still queries `products.supplier_pricing` / `inventory_movements.supplier_name` directly, so a determined user with dev tools could read them. Real protection needs RLS / column security (not done). Older movement `reason` text can still contain a supplier name (e.g. "Bulk receive from …").

### Known gaps / next

- **Blind counting is not built.** Staff still see Expected Qty, a "Matches N?" placeholder and Auto-Fill Expected, and a count that differs from the purchase **still goes through** (short requires a reason + notifies; over is silent). Planned: hide expected qty, block a mismatching count, ask for a blind recount, and send "same number twice" to the owners — the owner still has to choose whether that case receives the counted qty or waits for approval.
- Jas's **Pick the product → Confirm** path was not exercised against live data before release (it would have recorded a real purchase); it reuses `processProcurementPurchases`.
- The old Procurement Sheet **Scan Receipt** still saves draft photos to the **public** `proof_of_payment/receipts/` bucket (4 older photos from 2026-10-10..20 are still there). The 2026-10-30 Sissy draft was moved to `purchase-receipts/legacy-scans/` and marked `status = 'discarded'` (a new status value; `useReceiptDrafts` only lists `draft`). Owners should use Snap Receipt.

---

## Procurement Sheet: three numbers that must not be confused

**Location**: `src/app/dashboard/reports/procurement/page.tsx`, backed by `GET /api/inventory/procurement`.

**As of 2026-07-16, the sheet lists a product if *either*:**
1. It has an active **Staff Draft** — a `purchase_order_items` row on the special `purchase_orders.notes = 'STAFF_DRAFT'` PO, created via `POST /api/inventory/procurement-request` (called from the Picker app on out-of-stock report, the "Add Missing Item" dialog, or the standalone Procurement Request page); **or**
2. It's already on a real purchase order pending receipt; **or**
3. `products.stock_level < 0` **and** it has at least one genuinely unfulfilled order (`needToBuyQty > 0` — see the table below), even if nobody has filed a draft for it yet.

(3) exists because a draft is normally only created when a *picker* reports a shortage while picking — an order still sitting in `Processing` (not yet picked) previously left a real, already-oversold shortage completely invisible until someone happened to pick it. The admission check deliberately uses **Need to Buy**, not the broader **Total Open Demand** (see below): a stock deficit fully explained only by an already-`Picked`/`Photo`/`Packed`/`For Shipping`/`For Pick-up`/`Completed`/`Shipped` order is real, but nobody is blocked on it — a picker already secured a physical unit, so buying more wouldn't help. Using Total Open Demand as the admission test was tried first and rejected: it put fully-fulfilled orders' negative stock onto the "what do we need to buy right now" list, which reads as "need to buy 4" when the true answer is "already handled, nothing to buy." Those negative-but-fulfilled products instead show up on the separate **Stock Reconciliation** report (below).

Each row then shows three numbers that look similar but answer different questions:

| Column | Meaning | Source |
|---|---|---|
| **Current Stock** | Running ledger: total ever purchased minus total committed to every open order — including already-picked/packed ones, since stock is deducted the moment an order is *placed*, not when it's picked. Can drift stale if manually mis-synced. | `products.stock_level` |
| **Staff Req. (note)** | A manually-typed number from whoever submitted the request. Informational only — never auto-grows when new orders arrive, only auto-shrinks when an order is edited down. **Never used to decide how much to buy.** | `purchase_order_items.expected_qty` on the STAFF_DRAFT row |
| **Need to Buy (buy qty)** | Live count of orders still needing this item that have **not yet been picked** (`Pending Payment`, `Processing`, `Picked (with issue)`, `On-Hold`, `Waiting for Stock`). Drives the "Buy" quantity default. Orders already `Picked`/`Photo`/`Packed`/`For Shipping`/`For Pick-up` are excluded — a real unit was already pulled for those. Lay-away orders are excluded (they consume stock but aren't auto-bought). For `Picked (with issue)` orders, a line only counts if it has an **open `order_issue`**, keyed on the actual short product — the **component** for a bundle line, not the bundle SKU (see "Bundle-component shortages dropped from Need to Buy"). | Live `order_items` query in the GET route |

A fourth, internal-only **Total Open Demand** (every open order regardless of pick status — the true counterpart to `stock_level`'s ledger math) exists only to detect when Current Stock has drifted from reality (the orange "Current Stock doesn't match total open orders" warning + "Sync Stock" button — which syncs Current Stock to Total Open Demand, not to Staff Req.).

**Gotcha**: clicking Current Stock or Staff Req. opens the same "Stock Allocation Details" popup (`reserved-stock-dialog.tsx`) that Need to Buy uses, and all three now share one status filter — `Pending Payment`, `Processing`, `Picked (with issue)`, `On-Hold`, `Waiting for Stock`. Plain `Picked`, `Photo`, `Packed`, `For Shipping`, and `For Pick-up` orders are excluded from the popup's row list because the item has already been physically pulled off the shelf by that point (`Picked (with issue)` stays, since that pull may not have actually succeeded). This means the popup's visible rows can sum to *less* than the Current Stock deficit / Total Open Demand number that opened it — that underlying number is unchanged and still counts every open status for the ledger-accuracy check above. Only the popup's displayed list was narrowed, to answer "what still needs physically allocating" rather than "what's on the books."

**Order attribution** (`procurement_request_sources`, migration in `scripts/migrations/add_procurement_request_sources.sql`): when a request is tied to a specific order (currently only the Picker app's out-of-stock report), this table records which order(s) contributed to a draft line's quantity, so "Staff Req." can show "for #A232A043 (Customer Name)" instead of an anonymous number. 

**Order Validation Rule:** Ad-hoc requests created via the standalone Procurement Request page now strictly require a valid Order Number for each item. The system enforces that:
1. The typed Order Number (even a short prefix) resolves to a valid order in the database.
2. The requested product is either directly part of the order (`order_items`) or is an underlying component/part of a bundle product in that order (`assembly_recipe`).
3. The requested quantity **cannot exceed** the total quantity needed by that order for that item (including expansion logic if the item is a component of a requested bundle).

### "Affected Active Orders" panel on a procurement issue (fixed 2026-08-04)

Opening a procurement issue (Dashboard → Procurement Issues widget, `src/components/dashboard/procurement-issues.tsx`) shows an **Affected Active Orders** panel — the orders still waiting on the flagged product. It's backed by `GET /api/inventory/procurement-issues/orders?productId=` ([route.ts](src/app/api/inventory/procurement-issues/orders/route.ts)), **separate** from the procurement sheet's own demand query but meant to answer the same "who's blocked on this item" question.

**The bug**: the route filtered orders against a hard-coded **lowercase/underscore** status list — `['pending', 'processing', 'for_pick_up', 'for_shipping']` — but orders store the **capitalized/spaced** values (`Processing`, `For Pick-up`, `Picked (with issue)`, `Waiting for Stock`, …). Nothing ever matched, so the panel **always showed 0** even while the same product sat on the procurement sheet with real demand. Confirmed against prod: product `White Non stick Egg Pan Steak Pan 2in1` had one genuinely-waiting `Picked (with issue)` order yet the panel read "No active orders found."

**The fix** brings the panel into parity with the sheet:
- Filters by the shared **`UNFULFILLED_STATUSES`** constant (`procurement-service.ts`) — the same "not yet picked, still needs buying" set the sheet's **Need to Buy** uses — instead of a private status list. Do not re-inline status strings here; import the constant so the two can't drift.
- **Expands bundle demand**: an order for a bundle whose `assembly_recipe` consumes this product never references the product's own `product_id`, so the route also matches bundle-parent ids and scales by `qty-per-bundle`, tagging those rows "via bundle" in the UI (same pattern as the sheet — see Bundle Products below).
- **Mirrors the sheet's two guards** so it doesn't over-count: skips `order_items.is_packed` lines (unit already secured), and for `Picked (with issue)` only counts a line when an **open `order_issue`** exists for it (a sibling line's issue must not drag an already-picked item onto the panel). That issue is keyed on the **component** being requested — for a bundle line, the shortage is logged against the component's `product_id`, **not** the ordered bundle SKU — so the check matches on the component id (falling back to the ordered `product_id`). See "Bundle-component shortages dropped from Need to Buy" below.

### Bundle-component shortages dropped from Need to Buy (fixed 2026-08-25)

**Symptom**: a product frequently showed **Need to Buy = None** on the sheet even though its **Staff Req.** number was non-zero and its Staff Request Details listed real, still-open COD orders. Confirmed against prod on `Big Size Stainless Steel WOK ONLY 43CM`: Staff Req. = 2 (two COD orders), Need to Buy = None.

**Root cause**: the affected product was a **bundle component** (the WOK is part of "…WOK WITH TAKIP -43CM"), so its demand only arrives via the bundle's `assembly_recipe`, and the two orders were `Picked (with issue)`. For `Picked (with issue)` orders, a line only counts toward Need to Buy when an **open `order_issue`** exists — but the shortage is logged against the **component's** `product_id` (what the picker actually flagged short), while the demand loop looked the issue up by `row.product_id`, which for a bundle line is the **bundle SKU**. The key never matched, so the genuine shortage was silently dropped. Lay-away and already-picked (`Photo`/etc.) siblings were correctly excluded, which is why the column looked plausibly "empty" rather than obviously broken.

The **Staff Req.** count didn't have this bug — `autoCleanupStaffDrafts` already checks the issue against both the component *and* the bundle parent (see "Orphaned Staff Requests") — which is exactly why the two numbers disagreed.

**The fix** keys the `Picked (with issue)` issue lookup on the product the demand is attributed to (the component), falling back to the ordered `product_id`, everywhere the guard is applied:
- `procurement-dashboard-service.ts` — the Need to Buy / Total Open Demand count (`isUnfulfilledFor(row, targetProductId)` helper).
- `reserved-stock-dialog.tsx` — the "Orders Needing This Item" popup (checks `item.product_id` **or** any product-family id).
- `GET /api/inventory/procurement-issues/orders` — the "Affected Active Orders" panel (checks the requested component id **or** the ordered `product_id`).

Do not re-narrow any of these back to the ordered `product_id` alone — that reintroduces the drop for every bundle-component product with a `Picked (with issue)` order.

### Active Orders Popup: Excluding Fulfilled Items on Picked (with issue) Orders (fixed 2026-09-25)

**The Bug:**
In multi-item orders where only one product was missing, the order status transitions to `Picked (with issue)`. Previously, clicking "Need to Buy" or "Current Stock" opened `ReservedStockDialog.tsx`, which checked:
```typescript
if (item.orders.status === 'Picked (with issue)') {
  return statusFilter.includes('Picked (with issue)');
}
```
Because the check evaluated only the order-level status, items in that order that were already picked and secured by the picker were still displayed in the popup for those products. For example, in an order containing both a Cookware Set and a Wok, if only the Wok was out of stock, clicking Need to Buy on the Cookware Set would still display that order as active demand, confusing staff into thinking more Cookware Sets were needed.

**The Fix:**
In [`ReservedStockDialog.tsx`](src/components/dashboard/reserved-stock-dialog.tsx), line items under `Picked (with issue)` orders now check if that specific product actually has an open issue in `order_issues`.
- If `hasOpenIssue` is true, the item is genuinely missing and displayed as active demand.
- If `hasOpenIssue` is false, the item was already picked and physically set aside; it behaves as `Picked` and is excluded when `statusFilter` only queries unfulfilled purchase demand.

### Partial Purchases: Retaining Unbought Remainder in Staff Request (fixed 2026-09-25)

**The Bug:**
When purchasing goods from the Procurement Sheet, management often buys fewer units than requested (e.g. supplier only had 3 units available out of 8 requested).
Previously, `processProcurementPurchases` took the single `STAFF_DRAFT` `purchase_order_items` line, moved it to the newly created purchase order, and overwrote `expected_qty` with the bought quantity (`boughtQty`).
This caused the remaining unbought units (e.g. 5 units) and their linked order attributions (`procurement_request_sources`) to vanish from the `STAFF_DRAFT` PO entirely. As a result:
- `Staff Req.` dropped from 8 down to 3, drifting below `Need to Buy` (8).
- The unbought orders lost their draft line representation until manually re-requested or re-scanned.

**The Fix:**
Implemented `splitStaffDraftLine` in [`procurement-service.ts`](src/lib/services/procurement-service.ts):
1. When `boughtQty < existingDraft.expected_qty`, the system carves off only the purchased quantity into a new PO item row assigned to the purchase order.
2. Linked `procurement_request_sources` are split proportionally (oldest orders first assigned to the purchase row; unfulfilled remainder kept on the draft).
3. The remaining quantity (`expected_qty - boughtQty`) stays on the existing `STAFF_DRAFT` line so `Staff Req.` remains accurate and matches unfulfilled demand until fully purchased.

### Bought-but-not-received was invisible to Need to Buy (fixed 2026-10-14)

The "purchased, pending receipt" query in `procurement-dashboard-service.ts`, `getSingleProductProcurementDemand` and `inventory-list-service.ts` filtered with `.neq('purchase_orders.notes', 'STAFF_DRAFT')`. Buy-flow POs have `notes = null`, and `null <> 'STAFF_DRAFT'` is null in SQL, so **every real purchase was dropped**: Need to Buy never netted off units already bought, and the "Purchased & Expected to Receive" table was always empty. All three now use `.or('notes.is.null,notes.neq.STAFF_DRAFT', { foreignTable: 'purchase_orders' })` (the same filter `fetchPurchasesInRange` already used). Any new query that means "real purchases" must handle the null case the same way. The netting also changed from `expected_qty` to **`expected_qty − received_qty`**: received units are already stock, and a part-received line (e.g. 49 of 50) can stay `pending_receipt` indefinitely, which would otherwise hide 49 units of demand.

### Online order tracking — Pinduoduo / Shopee (added 2026-10-14)

Online buys take 1–4+ weeks to arrive, so a bought line can sit in `pending_receipt` for a month. Tracking records where it is.

- **Data**: one purchase order = one platform checkout, so shipment fields live on `purchase_orders`: `tracking_route` (`china_import` | `local`; null = not tracked), `platform_order_no`, `tracking_no`, `tracking_stage`, `tracking_stage_at`, `expected_arrival`. Every stage change (and note-only entries, `stage = 'note'`) is logged to `purchase_order_tracking_events` with the admin's name. Migration: `scripts/migrations/add_online_order_tracking.sql`.
- **Stages** are defined once in [online-order-tracking.ts](src/lib/online-order-tracking.ts): the 24-step Pinduoduo → consolidator → sea freight → PH customs → J&T path (`china_import`), and a short domestic path (`local`). Each stage belongs to a phase (With seller, China warehouse, China customs, Shipping to PH, PH customs, PH courier, Out for delivery, Delivered). Stage **keys are stored in the DB — rename labels, never keys**.
- **Recording**: the Buy and Record Selected dialogs have an "Online order — track shipment" section, switched on automatically when the supplier name looks like Pinduoduo/Taobao/1688 (`china_import`, default ETA +30 days) or Shopee/Lazada/TikTok (`local`, +7 days). It sends `tracking` alongside `purchases` to `POST /api/inventory/procurement`; the PO starts at `ordered`.
- **Items not on the sheet**: the sheet only lists products that are short, so a stock-up buy has no Buy button. **Record Online Order** (header button → [record-online-order-dialog.tsx](src/components/dashboard/procurement/record-online-order-dialog.tsx)) records a whole checkout: any products (searched, not limited to the sheet), qty × price per line (price pre-filled from the supplier price book / default cost), supplier defaulting to Pindoudou, plus the tracking fields. It posts to the same `POST /api/inventory/procurement` as Buy, taking over a product's staff draft when the sheet has one. Bought products are then part of the sheet's product set (purchased lines feed `initialProductIdsToFetch`), so they appear with the chip. The link to a sheet row is **by product id** — an advance order nets off Need to Buy whenever demand for that product shows up later. To make that visible, each picked line shows a hint ("On the sheet: Need to Buy 24 · 20 already on the way", or "Not on the sheet"); no hint for a product you expected on the sheet means a different SKU was picked. **Bundles** (`assembly_recipe` non-empty) are swapped for their components in the dialog (bundle qty × qty per bundle, merged into existing lines, with a notice), and `addLinesToPurchaseOrder` rejects them, because bundles hold no stock and demand/netting is on the components.
- **Duplicate order # guard**: one platform order # legitimately spans several purchases (management records PDD orders product by product, and the seller may pack them in one box with one tracking #). What is blocked is the **same product under the same order #** when the tracking #s match or either is blank — a double entry that would net Need to Buy twice, double Bulk Receive's expected qty and the Purchases report cost. Same product + same order # + *different* tracking # is only warned (split boxes). `checkOrderNo` / `assertNoDuplicateOrderLines` in `online-order-tracking-service.ts` (case- and space-insensitive) run before any write in `processProcurementPurchases`, in `updatePoTracking` when the order/tracking # changes, and in `addLinesToPurchaseOrder` (which also rejects a product already in that purchase). The Buy / Record Selected / Record Online Order dialogs call `GET /api/inventory/procurement/order-check` as the order # is typed (`OrderNoCheckNotice`): red box + Save disabled for a conflict, amber for a different-tracking match, and a note listing what that order # already holds.
- **Sheet**: under Need to Buy, an `InTransitChip` shows units still on the way (expected − received on tracked POs) and the oldest order's age. Colour: sky = on track, amber = due within 3 days, red = past expected arrival (or 30+ days with no date), green = delivered (go receive it). Need to Buy itself already excludes these units (see the fix above); the chip explains why.
- **Updating**: the chip, or the Track / Add tracking button on the "Purchased & Expected to Receive" table (now one row per order), opens `ShipmentTrackingDialog` → `GET/PATCH /api/inventory/procurement/tracking` (Owner/Admin only). "Mark next" advances one stage; any stage can be clicked to jump. Status is updated by hand: Pinduoduo has no buyer API.
- **Prices**: online prices change often, so the popup lists every line of the order with an editable unit cost and the order total (to match the platform's checkout total). Saving goes through `PATCH /api/inventory/procurement/day-purchases` → `editPurchaseLine`, the same correction path as Today's Purchases (purchase line, product default cost / supplier price book, received stock cost, waiting orders' COGS). The bottom table shows each line's `@ ₱cost`.
- **Editing the purchase**: the popup shows only lines still waiting; fully received ones sit behind a "Show N already received" toggle (a multi-item Record Selected buy can have many). Each line's qty is editable too (same `editPurchaseLine` path); lines with nothing received can be removed (`DELETE .../day-purchases`, which deletes the PO if it was the last line). Lines with units received show a **greyed-out trash icon** instead ("Already received — lower the quantity instead"; clicking explains it): those units are already in stock and the line is their purchase record, so deleting it would drop the buy from the Purchases report. If the rest won't arrive, lower the qty to the received amount — the line closes as `received`. "Add item" → `POST /api/inventory/procurement/tracking` → `addLinesToPurchaseOrder`, which records each line through the same `recordPurchaseLine` as a normal Buy (takes over the product's staff draft, stamps cost/supplier, backfills COGS, resolves issues), defaulting the supplier to the one most of the order's lines use, and flips a `received` PO back to `partially_received`.
- **Bulk Receive**: a bought line is listed on Bulk Receive as soon as Buy is pressed (grouped by buying day), not when it arrives. For tracked POs, `GET /api/inventory/receive/pending-pos` adds `shipping` = phase, stage label, status and expected date, which `pending-purchases.tsx` shows as a badge under the product ("🚚 PH customs · expected Oct 28", "Delivered — ready to receive", "· overdue"). **Status only** — no platform, order #, tracking #, supplier or cost, because Bulk Receive is a staff page and buying sources are management-only.
- **"Delivered" is not "received"**: stock only moves through the normal Receive flow. Once the PO lines are fully received they leave `pending_receipt` and drop off the sheet.

### Stock Reconciliation report (added 2026-07-16)

**Location**: Reports → "Stock Reconciliation" tab (`to-order-report.tsx`, still the `to-order` tab value under the hood — only the label changed). Reads `reconciliationItems` from the same `GET /api/inventory/procurement` response used by the sheet above.

This is the deliberate complement of the procurement sheet: every `stock_level < 0` product that did **not** get admitted onto the actionable sheet because `needToBuyMap` is `0` for it — i.e. no order is currently unfulfilled, so there's nothing to buy right now, but the deficit is still real. It's not a purchasing task; it's a periodic cost/inventory review. Split into two groups, computed by checking `order_items` for *any* non-void (`Cancelled`/`Returned` excluded) order ever, regardless of status:

- **"No connected order — likely a data error"**: nothing in order history explains the deficit at all (should be rare — the initial cleanup pass on 2026-07-16 reset 13 such products to `stock_level = 0`, each logged as an `inventory_movements` adjustment). Has a one-click **"Reset to 0"** button per row, which just calls the existing `POST /api/inventory/procurement/sync` with `targetQty: 0`.
- **"Explained by an already-fulfilled order — accounting debt"**: a real order consumed the stock but already shipped/completed with no purchase ever recorded to true up its cost (see COGS section above — `cost_price_at_sale` stays `0` until a purchase backfills it). No reset button here on purpose: zeroing this would erase the only signal that a real cost still needs recording, and would silently remove the mechanism that would otherwise catch shrinkage/theft or an unpaid supplier. Left negative until someone actually restocks it.

### Agentic AI Physical Inventory Guardian & Monitoring System (added 2026-09-08)

**Files**:
- Service: [`src/lib/services/inventory/inventory-guardian-service.ts`](src/lib/services/inventory/inventory-guardian-service.ts)
- API: [`src/app/api/inventory/guardian/anomalies/route.ts`](src/app/api/inventory/guardian/anomalies/route.ts)
- Pop-up Modal: [`src/components/dashboard/inventory/InventoryGuardianAlertModal.tsx`](src/components/dashboard/inventory/InventoryGuardianAlertModal.tsx)
- Header Trigger: [`src/components/dashboard/inventory/InventoryGuardianTrigger.tsx`](src/components/dashboard/inventory/InventoryGuardianTrigger.tsx)
- Hook / Context Provider: [`src/hooks/useInventoryGuardian.tsx`](src/hooks/useInventoryGuardian.tsx)
- Types: [`src/types/inventory-guardian.types.ts`](src/types/inventory-guardian.types.ts)

**The Problem Solved**:
In fast-moving JIT operations, management frequently purchases goods that arrive physically at the warehouse, but staff or purchasers forget to encode a purchase order before the items are picked and packed. Because sales orders immediately deduct from `products.stock_level` at order creation, `stock_level` constantly plunges into negative numbers (`-1`, `-4`, `-8`) even though physical boxes are sitting on warehouse shelves. 

Furthermore, `products.stock_level` does **not** represent physical shelf count — it represents **Available (Unreserved) Stock** (`Physical Count − Active Unfulfilled Orders`). When staff previously tried editing products to fix negative stock, two bugs broke the attempt:
1. **Option C Overwrite Bug (fixed 2026-09-08)**: `src/app/api/inventory/procurement-request/route.ts` previously had code that forcibly calculated `targetStockLevel = -newTotalExpected` whenever a picker reported an issue, overwriting manual stock adjustments back to negative numbers. This was deleted.
2. **Product Edit Dialog Stock Saving (fixed 2026-09-08)**: `useProductSubmit.ts` accepted `quantityOnHand` in the form, but omitted `stock_level` in its Supabase `.update()` statement for existing products, silently discarding manual stock edits. Fixed to update `stock_level` and log an audited `inventory_movements` adjustment.

**How the Guardian Works**:
1. **Autonomous Watchdog**: `detectInventoryAnomalies()` runs on Supabase queries (zero external AI API / Gemini cost). It cross-checks negative stocks against live unfulfilled orders (`Processing`, `Picked`, `Packed`, etc.) and open picker shortage tickets (`order_issues`). It classifies anomalies into:
   - `unrecorded_purchase`: Stock is negative while unfulfilled order demand is 0 (all orders shipped; goods arrived and were sold without an encoded purchase).
   - `picker_shortage`: Picker flagged missing items on the floor for an active order.
   - `borrowed_debt`: Items borrowed to fulfill an order that still need replenishment.
2. **Interactive Alert Modal (`InventoryGuardianAlertModal`)**: Mounted globally in `src/app/dashboard/layout.tsx` for Owner, Admin, and Inventory roles. When discrepancies are detected, a non-blocking modal provides three 1-click resolution actions:
   - **Set Shelf Count**: Staff inputs what they physically see on the shelf (e.g. `2`). The system automatically calculates active unpicked reservations and sets `stock_level = physicalShelfCount − activeReservations`, logging an audited `inventory_movements` adjustment. Eliminates all mental math on negative numbers.
   - **Backfill Purchase**: Staff inputs quantity, unit cost, and supplier. Increments `stock_level`, logs a `RESTOCK` movement, and sets `initial_unit_cost`.
   - **Borrowed Stock**: Marks stock as borrowed for an order, allowing packing to complete while preserving replenishment demand on the Procurement Sheet.
3. **Header Trigger (`InventoryGuardianTrigger`)**: A 🛡️ icon in the dashboard header displays a badge with the count of active stock anomalies (e.g. `🛡️ 3`) and opens the modal on click.

### Scan Receipt (added 2026-08-19, updated 2026-09-08)

> **2026-10-29**: for in-person buying, owners should use **Snap Receipt** instead (see "Receipt-first receiving, Snap receipt & supplier hiding"). Reading and matching now live in [receipt-matching.ts](src/lib/receipt-matching.ts), shared by both; this route is a thin wrapper. **Save as Draft below uploads the photo to a public bucket** — receipts carry supplier prices.

Reads a **supplier's receipt photo**, matches each line to a product, learns the supplier's own
product codes for next time, and hands the confirmed items to the existing bulk **Record Selected**
flow. Scoped to **one supplier at a time** — the button sits in each supplier group header, inline
with "Copy Order" (`src/components/dashboard/procurement/supplier-group-card.tsx`), wired from the
sheet (`page.tsx`) into `ScanReceiptDialog` (`src/components/dashboard/procurement/scan-receipt-dialog.tsx`).

This **replaced** an older, dead "Upload Receipt" page that ran through a Genkit/Gemini flow
(`parse-receipt-flow.ts`) whose `ai` client is a no-op stub — it always returned `null` and every
scan errored. The old page is retained for now but unlinked from the new flow.

**Reading the image** — `POST /api/inventory/scan-receipt` ([route.ts](src/app/api/inventory/scan-receipt/route.ts)),
helpers in [`src/lib/receipt-ocr.ts`](src/lib/receipt-ocr.ts). Strategy is **Gemini-primary, OCR fallback**:
1. **Gemini vision** (`runGeminiReceipt`) is the default reader — a direct call to the Generative
   Language REST API (`gemini-3.6-flash`, override via `GEMINI_MODEL`) with a JSON `responseSchema`,
   returning structured `{ code, name, quantity, unitCost }` per line. It handles handwritten / thermal
   / angled receipts that flat OCR cannot, which is the common real-world case here. Returns `null` on
   any failure (missing key, quota, bad response) so the caller falls back rather than erroring.
2. **Tesseract** (`runTesseractBase64`) + **Google Vision** (`runGoogleVisionBase64`) run only if Gemini
   returns nothing. These are a receipt-only **copy** of the payment-proof OCR
   (`api/payments/extract-ocr`), adapted to take base64 image content instead of a stored URL, feeding
   a best-effort line parser (`parseReceiptLines`). There is no UI toggle — the engine is chosen
   automatically and reported back as `engine` (`gemini` / `tesseract` / `vision`).

**Env**: `GEMINI_API_KEY` (the committed `.env` value is dead — set it in Vercel, and locally in
`.env.local`), `GOOGLE_CLOUD_VISION_API_KEY` (shared with payments OCR). `next.config.ts` traces the
Tesseract WASM into this route the same way it does for `extract-ocr`, or the fallback breaks in
serverless.

**Matching cascade** — per parsed line, against a **supplier-scoped** candidate set (the sheet's
current items for this supplier + all products whose `supplier_pricing` names this supplier):
1. **Exact supplier code** — `line.code` equals a product's saved `supplier_pricing[].supplierCode`
   for this supplier. This is the payoff of code-learning: a receipt code like `CYL4` auto-resolves.
2. **Fuzzy name** — token-overlap (`tokenScore`) against the supplier's product names.
3. **Unsure** (below threshold) — the line is returned unmatched with a **shortlist** of candidates
   (top fuzzy hits, widened by a broad `ilike` on the longest description token). The dialog shows
   these as one-tap chips plus a free product search / "add new product", so the user resolves it.

**Supplier-code learning** — when a line is matched and its receipt code is new (or differs from
what's stored), the dialog offers a pre-checked (but editable) "save code" toggle. On confirm it
calls `PATCH /api/inventory/procurement` with `{ productId, newSupplierId, supplierCode }`, which
routes to **`setSupplierProductCode`** (`procurement-purchase-service.ts`) — a code-only upsert into
`products.supplier_pricing[].supplierCode` that deliberately does **not** reassign `products.supplier_id`.
The toggle prevents silently storing OCR/AI garbage.

**Drafting & "Save for Later" Workflow (added 2026-09-08)**:
In physical procurement, purchasers often capture photos of paper receipts while in the market or at a supplier counter, but lack the time to immediately match dozens of line items on mobile.
- **Save as Draft**: Inside `ScanReceiptDialog`, clicking **"Save as Draft"** uploads the receipt photo to Supabase Storage (`proof_of_payment/receipts/`) and stores the scanned lines, quantities, unit costs, codes, and matching state in the `procurement_receipt_scans` table (`status: 'draft'`).
- **Resuming in Procurement**: The Procurement Master Sheet header provides a **"Saved Scans"** button with a live badge count. Clicking it opens `SavedReceiptsDialog` (`src/components/dashboard/procurement/saved-receipts-dialog.tsx`), displaying all saved drafts with thumbnails and match counts. Clicking **"Resume Review"** re-opens `ScanReceiptDialog` with the full draft state and image restored.
- **Purchases Report Awareness**: In `src/components/dashboard/reports/purchases-report.tsx`, an alert banner surfaces when unrecorded receipt drafts are waiting, allowing staff/management to review them and jump directly into Procurement to record them.
- **Modular Component Split**: To comply with the repository's 400-line limit rule, `ScanReceiptDialog` was modularized into `src/components/dashboard/procurement/product-picker.tsx` (product search command popover) and `src/components/dashboard/procurement/scan-receipt-table.tsx` (editable line items table), with operations encapsulated in `src/hooks/useReceiptDrafts.ts` and types in `src/types/supplier.types.ts`.

**Recording** — confirmed rows (`{ productId, qty, cost, supplierId }`) are handed up to the sheet's
existing `BulkBuyDialog` → `POST /api/inventory/procurement` → `processProcurementPurchases`, the same
path the "Record Selected" button uses (creates the PO + `purchase_order_items`, updates supplier
pricing/cost). If resuming a draft, the draft in `procurement_receipt_scans` is automatically updated to `status: 'completed'`. Items without a `draftItemId` are inserted as new lines, so a scanned receipt records
cleanly even for products not currently on the sheet.

**Auth caveat**: like `extract-ocr`, this route has **no auth gate** — anyone who knows the URL can
POST images (triggering Gemini/OCR cost) and read back product name/SKU matches. Worth a
management-only check later.

---

## Bundle Products & Assembly Recipes

Some products are **bundles** assembled from other real, purchasable products — e.g. "Cy19 Stainless Pan 32cm with Takip" = 1x pan + 1x glass cover. This is modeled via `products.assembly_recipe` (a JSON array of `{ productId, quantity }`), configured per bundle product. A bundle's own `stock_level` is not meaningful for purchasing — suppliers only sell the components, never the bundle itself.

**Expansion happens in five places:**
- `POST /api/inventory/procurement-request` — when a picker/staff reports a bundle out of stock **by the bundle's own id**, the request is expanded onto its components (`requestedQty × component.quantity`) before being written to `purchase_order_items`, so the resulting draft targets something a supplier can actually sell. (A request already keyed to a leaf component id passes through unexpanded.)
- `GET /api/inventory/procurement` ([route.ts](src/app/api/inventory/procurement/route.ts)) — separately expands *order demand* for a bundle onto its components (section "3a/3b" in the route) so both Total Open Demand and Need to Buy reflect real customer orders for the bundle, not just direct component orders.
- `GET /api/inventory/procurement-issues/orders` ([route.ts](src/app/api/inventory/procurement-issues/orders/route.ts)) — the "Affected Active Orders" panel (above) expands the same way, in reverse: given a component id, it finds bundle parents whose recipe consumes it and scales their order demand by `qty-per-bundle`, so a bundle-only order still surfaces against the component's issue.
- `reserved-stock-dialog.tsx` (Stock Allocation Details popup) — does the same expansion client-side, tagging each bundle-driven row with "via <bundle name>", so its customer list matches the number shown on the procurement sheet.
- **Picker app UI** (`usePicker.ts` / `pick/page.tsx`, added 2026-07-30) — expands a set into its component rows *at flag time* so a picker can report a **single missing part** rather than the whole set. Unlike the other three (which expand a bundle-level number into components), this one never sends the bundle id at all: it flags and requests the chosen component's own `product_id` directly. See "Order Fulfillment Pipeline → Picker app" for the full behavior and the sales-notification rule.

**Gotcha**: `assembly_recipe` defaults to `[]` (empty array), **not `null`**, on almost every product. A `.not('assembly_recipe', 'is', null)` filter matches nearly the whole catalog and silently truncates at the 1000-row cap (see "1000-row query cap" above) before it reaches the bundle you actually need. Page through with `.range()` and check `recipe.length > 0` client-side instead.

**Self-healing leaked bundle drafts**: if a bundle's `assembly_recipe` wasn't configured yet at the moment someone reported it out of stock — or a product merge accidentally reassigns a `purchase_order_items` row onto a bundle's `product_id` — the expansion above has nothing to expand, and the draft lands directly on the bundle's own `product_id`, where it's stuck forever, since a bundle is never a real thing to "Buy". `migrateLeakedBundleDrafts()` (top of `GET /api/inventory/procurement`) runs on every Procurement page load: it finds any `STAFF_DRAFT` item whose product now has a non-empty `assembly_recipe`, and migrates it onto its components, merging into whatever component draft already exists. Because this route can be hit by two near-simultaneous requests, each leak is claimed via an atomic `DELETE ... RETURNING` (not a status flip — `purchase_order_items.status` only allows `pending_receipt`/`received` by a DB check constraint) so only one concurrent request processes a given leak; the other sees nothing deleted and skips it.

---

## Soft-Deleted Products (`[DELETED]` prefix)

Products are never hard-deleted — they're renamed with a `[DELETED] ` prefix. `useProducts.ts` (the main Products page) filters these out with `.not('name', 'ilike', '[DELETED]%')`.

**Rule going forward**: every product search box in the app must apply this same filter, or literal `[DELETED]`-named products become fully searchable and orderable again. This filter was missing from 6 different search components in one audit — order "Add Product" (`useProductSearch.ts`), Bulk Receive (`product-search.tsx`), Receive's "Add Unexpected Item" (`pending-product-search.tsx`), `scan-product-search.tsx`, Procurement's "Add Missing Item" dialog, and `view-supplier-products-dialog.tsx` — check any new product-search UI against this pattern before shipping it.

**Orphaned children (recurring data bug)**: `useProducts.ts` only fetches variant children for parent IDs that survived the `[DELETED]` filter — so if a parent was renamed to `[DELETED]` without first reassigning its children to a new parent, those children become invisible on the Products page (not a top-level row, and not fetched as anyone's child either) even though they still carry real stock and order history. One cleanup pass found and merged 23 such orphans, several with real inventory (one had 4,200 units sitting invisible). If a product seems to have vanished from the Products page, or shows stock/orders with no visible source product, check `products.parent_id` against a `[DELETED]`-named parent first.

---

## Products page stock dialogs — Reserved vs Packed (`ReservedStockDialog`)

The Products page shows Reserved / Packed / Allocated counts per product, each opening the shared `ReservedStockDialog` ([reserved-stock-dialog.tsx](src/components/dashboard/reserved-stock-dialog.tsx)) with a different `statusFilter`. The dialog **excludes `is_packed` rows by default** — correct for the Reserved and Allocation views, where a packed unit is already secured and shouldn't show as "waiting." But the **"Packed Stock Details"** reuse wants the opposite, so it passes the **`packedOnly`** prop (added 2026-08-06): with it the dialog keeps *only* `is_packed = true` rows. Before the prop, the packed popup queried `status = 'Packed'` and then filtered out every packed row, so it always rendered "No active reservations found" no matter how many packed units existed. If you add another packed-oriented view pass `packedOnly`; do **not** drop the default `is_packed` exclusion — the Reserved/Allocation views depend on it.

---

## Order Fulfillment Pipeline

Scope: Picker app → Second Check → Packer app → Packed Orders review → For Shipping / For Pick-up.

Each scan app is a thin page backed by its own hook. Same shape every time: scan a QR → fetch the order by id → update `orders.status` → append a row to `order_logs`.

| Stage | Page | Hook | Status transition |
|---|---|---|---|
| Picker app | `src/app/dashboard/pick/page.tsx` | `src/hooks/usePicker.ts` | `Processing` → `Picked` (or `Picked (with issue)` if items are flagged out of stock) |
| Second check | `src/app/dashboard/verify/page.tsx` | inline in the page | `Picked` / `Picked (with issue)` → `Photo` |
| Packer app | `src/app/dashboard/pack/page.tsx` | `src/hooks/usePacker.ts` | `Photo` → `Packed` |
| Packed orders | `src/app/dashboard/packed-orders/page.tsx` | inline in the page | `Packed` → `For Shipping` (Verify), stays `Packed` with `not_for_shipping_reason` set (Delay), or → `Processing` (Revert) |
| For shipping / for pick-up | `src/app/dashboard/for-shipping/page.tsx`, `src/app/dashboard/for-pick-up/page.tsx` | `src/hooks/useForShipping.ts` | `For Shipping` → shipped/completed |

Detail per stage:

- **Picker app** — flags out-of-stock items with a missing quantity. On submit with issues: inserts rows into `order_issues`, posts an initial message to `order_issue_messages`, calls `POST /api/inventory/procurement-request` to auto-create restock requests, and (conditionally — see below) inserts a `notifications` row for the sales rep. **Set-aware flagging (added 2026-07-30):** an order line whose product has a non-empty `assembly_recipe` renders as a display-only "Set" header followed by one flaggable row **per component** (part qty = `component.quantity × set qty`), so a picker can flag *just the part that's short* instead of the whole set. A flagged component files its `order_issues` row and its `procurement-request` against the **component's own `product_id`** (not the stockless bundle SKU), and its issue message reads "… (part of set <set name>) …". Because the request already carries a leaf component id, the procurement endpoint's own bundle-expansion is a no-op for it (it only expands ids that themselves have a recipe). Out-of-stock is tracked per **row key** — `"<orderItemId>::<componentId>"` for a part, the plain `order_item.id` for a normal line. **Sales-notification rule**: a **component** shortage is treated as a quiet inventory/procurement matter (the part auto-reorders), so it does **not** ping the sales rep; the `notifications` insert fires only when at least one **whole ordered item** is short. Either way the order still becomes `Picked (with issue)` and still gets a tracked `order_issues` row, so an incomplete set can't silently flow on to packing.
- **Second check** — re-diffs the order's current items against the picker's `order_logs` snapshot (`snapshot_data.items`) to catch edits made to the order after picking, and surfaces them as warnings before allowing submission.
- **Packer app** — assigns items into one or more boxes with dimensions/weight (`boxes_config`), and on submit auto-resolves any open `order_issues` for that order.
- **Packed orders** — a review page, not a scanner. `verify-shipping-dialog.tsx` collects shipping address/COD/payment details and moves the order to `For Shipping`; `not-for-shipping-dialog.tsx` delays it; `revert-pending-dialog.tsx` sends it back to `Processing`.
- **For shipping / for pick-up** — syncs SPX courier files, exports courier-format sheets, and marks orders shipped via `mark-shipped-dialog.tsx`.

**Packer app blocks packing until Second Check has run.** `usePacker.ts`'s `handleScanSuccess` previously only checked whether an order was *already* `Packed`/`For Shipping`/`For Pick-up` — it never checked whether the order had passed Second Check (`Photo`) at all, so a packer could scan an order straight from `Picked` / `Picked (with issue)` and confirm it packed without anyone having verified it. Fixed by hard-blocking `handlePackOrder` unless `orderDetails.status === 'Photo'`: submitting shows a destructive toast naming the order's actual current status, and `pack/page.tsx` shows a matching red "Second Check Required" banner (same treatment as the existing "Unresolved Issue" banner) and disables the "Confirm Packed" button while the condition holds. This doesn't change the state machine — `Photo` was already the required predecessor status per the table above — it just closes the gap where the Packer app wasn't actually enforcing it.

**`order_issues` auto-resolution isn't just the Packer app.** `resolveOpenOrderIssues()` + `STATUSES_THAT_CLEAR_ORDER_ISSUES` in `src/lib/services/order-service.ts` is the single source of truth for "which statuses mean the issue is behind us" (`Picked`, `Photo`, `Packed`, `For Shipping`, `For Pick-up`, `Shipped`, `Completed`, `Payment Received (COD)`, `Cancelled`, `Returned`). It's called from every path that can move an order into one of those statuses — the Packer app, a clean re-pick in the Picker app, the manual "Update Status" dropdown / bulk status change on the Orders page, `mark-shipped-dialog.tsx`, COD payment completion, `process-return-dialog.tsx` (finalizing a full return), and the Order Detail page's "Mark as Completed" button. Any *new* path that transitions an order's status must call this too, or its issue tickets go stale and sit open on the dashboard forever even after the order shipped (confirmed bug: found 30 stale-but-resolved tickets in one audit before every path was wired up; a second audit later found 19 more stale tickets from orders that had been `Cancelled`/`Returned` — statuses that weren't in the clearing list yet — or edited to remove the missing product entirely).

**Issue resolution on order edit, not just status change.** `editOrder()` also calls `resolveOrderIssuesForRemovedProducts()`, which resolves an order's open `order_issues` for any product that's no longer in the order's item list — covers the case where sales removes/replaces the specific out-of-stock item instead of moving the order's status. It skips issues with no `product_id`: order-level issues (e.g. the auto-created On-Hold issue) aren't tied to any item, so `null` would never match the "remaining products" list and the issue would get wrongly auto-resolved — and immediately replaced with a generic "System (Auto)" placeholder — on *any* edit to an On-Hold order, silently discarding the actual reason staff had entered.

**Re-reporting must clear the previous report before inserting a new one, not just at status-clearing points (confirmed bug, fixed).** Two paths were found accumulating duplicate open `order_issues` instead of replacing the previous report:
- `usePicker.ts`'s `handleSubmitPicking()` only called `resolveOpenOrderIssues()` when a re-pick came back completely clean (`!hasIssues`). A *partial* re-pick — still short on some items, but fewer than before — left every previously-reported item stuck `open` forever while inserting a fresh row for whatever was still missing on top of it, so the Missing Items dialog kept accumulating duplicates across every re-pick attempt instead of reflecting just the latest one. One real order accumulated 18 open `order_issues` rows (several of the same product duplicated up to 4x) from repeated partial re-picks over about a week, even though most of those items had long since been purchased. Fixed by calling `resolveOpenOrderIssues()` unconditionally before inserting the current attempt's issues, on every submit (clean or partial).
- `on-hold-reason-dialog.tsx` inserted a fresh order-level issue on every "Place On-Hold" confirmation with no check for an already-open one — unlike `editOrder()`'s own On-Hold path a few paragraphs up, which already guards against this. Re-using the dialog on an already On-Hold order would pile up duplicate order-level tickets the same way. Fixed with the same existing-open-issue guard; if one's already open, the new reason is logged as a message on it instead of inserting a duplicate.

Six other orders were found with the same pre-fix duplication (leftover from before these fixes landed) and cleaned up in a one-time data fix — for each order/product pair with multiple open entries, the newest was kept and the older repeats marked `resolved`. Any *new* path that (re-)reports an `order_issues` row for something that might already have one open should call `resolveOpenOrderIssues()` (or an equivalent existing-issue check) first, not just on the "fully fixed" case.

### Shared data layer

The apps never call each other directly — they coordinate entirely through shared Supabase tables.

| Table | Written by | Read by |
|---|---|---|
| `order_issues` (+ `order_issue_messages`) | Picker app (on out-of-stock report); Bulk Receive (on qty shortfall — see below); `POST /api/staff-messages` (manual staff tagging — see below) | Dashboard `order-issues.tsx` widget via `GET /api/inventory/issues`; `POST /api/inventory/procurement-request` auto-creates restock requests consumed by the Procurement Request page and Procurement Sheet report; Inbox Drawer (all issue types) |
| `order_logs` | Every stage (Picker, Second check, Packer, Packed orders Delay/Revert, issue resolution — see "Order Trail" below) | `src/lib/services/order-trail-service.ts`'s `fetchOrderTrail()`, consumed by `order-trail-dialog.tsx` and the Overdue Order dialog; Second check and Packer both read the latest `Picked`/`Picked (with issue)` log to detect edits made after picking |
| `notifications` | Picker app (issue reported), Packer app (order packed), `POST /api/staff-messages` (`source: 'staff_message'`, one row per tagged recipient), `POST /api/inventory/issues/messages` (`@mention` fan-out — see "@Mention Tagging" below), `overdue-order-dialog.tsx`'s `handleSendNote` (Order Notes `@mention` fan-out, client-side) | Bell-icon notifications for the sales rep who owns the order |

`orders.status` is the state machine; `order_logs` / `order_issues` / `notifications` are side channels that keep reporting and alerts in sync without the apps knowing about each other.

### Overdue Orders widget ↔ `order_issues`

**Overdue Orders** (`src/components/dashboard/orders/OverdueOrders.tsx`, rendered at the top of `src/app/dashboard/orders/page.tsx`) is a pure date filter over the already-loaded `orders` list — `orderStatus === "Processing" && paymentType !== "Lay-away" && daysSince(orderDate) > 10` — with no query of its own. It doesn't know about `order_issues` by default; an order can be "overdue" for reasons that have nothing to do with a reported stock problem (most currently are — customer waiting on payment, bundled with another order, waiting on a reply — not a logged issue at all).

The two surfaces are linked at the data layer (same `order_issues` table, filtered to `issue_type = 'order'`, `status = 'open'`) but were only linked in the UI **per-order, on click**: `overdue-order-dialog.tsx` fetches `GET /api/inventory/issues`, filters client-side for the opened order's ID, and shows an "Active Inventory Issue" box (missing items + message thread) if one exists.

As of 2026-07-16, `OverdueOrders.tsx` also fetches `/api/inventory/issues` once for the whole grid (in a `useEffect` keyed on `orders`), builds an `order_id → { count, productNames }` map client-side, and renders a red "Stock issue reported" `Badge` (icon: `PackageX`) directly on any card whose order has an open issue, with the affected product name(s) printed inline underneath (not hover-only, so it also works on touch/mobile) — so a stuck-and-flagged order is visible at a glance in the grid, not just after opening it. This reuses the existing endpoint and the existing per-order dialog fetch is unchanged (still refetches on open, so it stays correct even if the grid-level fetch is stale).

**Second, independent check: live stock, not just reported issues.** Cross-referencing confirmed **zero** of the 35 currently-overdue orders had an open `order_issues` entry — the reported-issue badge above had nothing to show. But that doesn't mean the orders aren't blocked by inventory; it means nobody had filed a report. A direct query of `order_items` joined to `products.stock_level` for those same 35 orders found **25 of them (71%)** contain at least one line item whose product is currently at `stock_level <= 0` — the real, current blocker for most of these orders, just never logged as an `order_issues` row. `OverdueOrders.tsx` now runs this as a second, independent `useEffect` (batches `order_id` in chunks of 150 via the client-side `useSupabase()` client, not an API route) and renders an amber "Still out of stock" badge with the specific product name(s) and quantities, alongside — not instead of — the reported-issue badge. The two badges intentionally don't dedupe against each other: one answers "did someone report a problem," the other answers "is a product in this order actually out of stock right now," and an order can be true on one, both, or neither.

**On-Hold badge on the demand/issue surfaces (added 2026-08-21).** An order manually paused via `on-hold-reason-dialog.tsx` (which sets `orders.status = 'On-Hold'`) now carries an amber "⏸ On Hold" pill everywhere it surfaces in the dashboard's demand/issue views, so a paused order reads at a glance instead of blending in as a generic status. Three surfaces: (1) the **Order Issues** card (`order-issues.tsx`) — the list branch of `GET /api/inventory/issues` now selects `orders.status` (previously only `id, customer_id, customers`), and the grouped card renders the pill under the order number; (2) the **Overdue Orders** grid (`OverdueOrders.tsx`) — keyed off the already-loaded `order.orderStatus`, alongside the existing "Stock issue reported" / "Still out of stock" badges; (3) the **Total Open Demand / reserved-stock** pop-up (`reserved-stock-dialog.tsx`) — On-Hold rows render the amber pill instead of the plain grey status `Badge`. This is **display-only and changes no demand math**: On-Hold orders still count toward **Total Open Demand** (they hold allocated stock — stock is deducted at order creation) but are excluded from **Need to Buy** (`UNFULFILLED_STATUSES` in `procurement-service.ts` is `Processing` / `Picked (with issue)` / `Waiting for Stock`, and omits `On-Hold`), so a paused order never generates a purchase suggestion — the badge just explains why the reservation is still holding stock.

**Not connected to any of this**: `excel/not_found_orders.xlsx` is an export from the courier/SPX reconciliation flow (`src/hooks/useCourierSync.ts`'s `'not_found'` category) — tracking numbers SPX couldn't match to an order during a sync. It has no relationship to `order_issues` or the Overdue Orders widget; verified by cross-referencing its real order-ID references against the DB — none were in the overdue list, and the matched orders were already `Completed`/`Returned`/`Payment Received (COD)` (a few sitting in `Photo`/`Picked`, but none `Processing`).

### Order Trail: one merged history instead of four separate silos

Before 2026-07-16, "the order's history" was scattered across four places with no single view: `order_logs` (status changes only, rendered by `order-trail-dialog.tsx`), `orders.notes` (freeform staff chat, rendered only in the Overdue Order dialog), `order_issues`/`order_issue_messages` (stock-issue reports + discussion, rendered only in the Active Issue box), and `orders.not_for_shipping_reason` (the Packed Orders "Delay" reason, a live field with no history at all — overwriting it lost the previous reason permanently). Worse, **issue resolution was completely silent**: `resolveOpenOrderIssues()` / `resolveOrderIssuesForRemovedProducts()` (`src/lib/services/order-issues-service.ts`) and the manual "Resolve" `PATCH /api/inventory/issues` just flipped `order_issues.status` to `'resolved'` with no timestamp, actor, or record anywhere that it happened.

**`src/lib/services/order-trail-service.ts`** (`fetchOrderTrail(supabase, orderId)`) is the new single source of truth: it merges `order_logs`, parsed `orders.notes` entries (split on the same `\n\n` boundary `handleSendNote` appends with), and `order_issues` + `order_issue_messages` (fetched via `GET /api/inventory/issues?orderId=` — matching the rest of the codebase's pattern of never querying `order_issues` directly client-side) into one `OrderTrailEntry[]` sorted newest-first. Both `order-trail-dialog.tsx` (the existing "View Trail" button on the order detail page) and `overdue-order-dialog.tsx` (a new "Order Trail" box, below the issue/stock status section) now render this same merged list — so a note added from one place, or a delay reason set in Packed Orders, shows up in both.

**Making resolution and delay actions actually loggable** (previously nothing to merge, since these events wrote nowhere):
- `resolveOpenOrderIssues()` / `resolveOrderIssuesForRemovedProducts()` now take an `actorName` param and insert an `order_logs` row (`status: 'Issue Resolved'`, `snapshot_data: { productName }`) for each issue they resolve. The manual PATCH route does the same.
- `not-for-shipping-dialog.tsx` ("Delay" action) now logs `status: 'Marked Not Ready to Ship'` with `snapshot_data: { reason }` — so past delay reasons stop getting silently overwritten and lost; `revert-pending-dialog.tsx` logs `'Reverted to Processing'`.
- `order_logs` has no dedicated "detail" column, so `snapshot_data` (jsonb, previously only used by the Picker for an item-quantity snapshot) is reused generically as `{ reason }` or `{ productName }` — `fetchOrderTrail` reads either as the entry's `detail` line.
- **Known limitation, on purpose**: `resolveOpenOrderIssues()` is also called from `usePicker.ts` just to clear stale issues before a re-pick attempt, even when the re-pick is still partial (not truly resolved — a fresh issue gets reported right after). Logging "Issue Resolved" there would be misleading, so it takes a 4th param, `logResolution`, passed as `!hasIssues` — only a genuinely clean re-pick writes the log entry. Every other call site (Packer, Mark Shipped, COD completion, Process Return, manual/bulk status change, order edit) defaults to logging, since those really do mean the issue is behind the order.
- **Also known and accepted**: only 2 of 8 `resolveOpenOrderIssues()` call sites (`usePacker.ts`, `usePicker.ts`) pass a real actor name — the rest default to `'System'`, since threading `useUserProfile()` through every dialog wasn't worth the blast radius for this change. A future pass could wire the rest through.
- Historical Delay reasons and resolutions from before this change aren't retroactively logged — the trail only gets richer going forward, same pattern as other "known limitation" notes in this file.

#### "View Trail" from the Procurement Sheet pop-ups (added 2026-07-30)

The same `OrderTrailDialog` (`order-trail-dialog.tsx`) that backs the order detail page's "View Trail" button is now embedded **per order row inside the two Procurement Sheet pop-ups**, so a buyer can check an order's history right where they decide whether to reorder — without navigating away to the order page. Each dialog got a new **"Trail"** column with a per-row **"View Trail"** button that opens `OrderTrailDialog` for that order (nested inside the dialog, driven by its own `trailOrderId` state).

**⚠️ There are two near-identical pop-ups, both reached from the Procurement Sheet, and it's easy to edit the wrong one** (this exact mistake happened — the first fix landed on the dialog the user *wasn't* using):

| Pop-up title | Component | Opened from | Order-id field used for the trail |
|---|---|---|---|
| **"Staff Request Details"** | `staff-request-dialog.tsx` | the **Staff Req.** number | `order.orderId` (full uuid; from `procurement_request_sources` / `sourceOrders`) |
| **"Orders Needing This Item"** / "Stock Allocation Details" | `reserved-stock-dialog.tsx` | the **Current Stock** or **Need to Buy** number (`onViewAllocated`) | `order.fullOrderId` |

Note this corrects an earlier claim under "Procurement Sheet: three numbers that must not be confused" that clicking **Staff Req.** opens the same `reserved-stock-dialog.tsx` popup — it actually opens the separate `staff-request-dialog.tsx`. In `staff-request-dialog.tsx`, a manually-added request with no linked order (`order.orderId` null) shows a `-` instead of a button.

#### Consolidated Order Activity & Notes on Order Details (`/dashboard/orders/[id]`) (added 2026-09-22)

Previously, order history was hidden behind the "View Trail" modal button, while freeform notes were only viewable and editable inside `overdue-order-dialog.tsx`.

As of 2026-09-22, the Order Details page directly embeds **`OrderActivityCard`** (`src/components/dashboard/orders/order-activity-card.tsx`), uniting all order notes and the audit trail into a single chronological feed right on the page:

1. **Unified Timeline Feed**: Merges status changes (`order_logs`), staff notes (`orders.notes`), and order stock issues / messages (`order_issues` / `order_issue_messages`) into one seamless vertical timeline with distinct visual styles (blue cards for notes, indigo dots for status changes, red dots for stock issues).
2. **Instant Filter Tabs**: Allows staff to toggle between:
   - **All Activity**: Chronological union of all notes and events.
   - **Notes Only**: Internal staff notes and message discussions.
   - **System Trail**: Status changes, assignments, and audit transitions.
3. **Inline Quick-Note Composer with `@` Staff Mentions**:
   - Staff can write and post notes directly on the Order Details page.
   - Powered by an enhanced **`MentionInput`** (`src/components/dashboard/mention-input.tsx`) supporting multiline notes (`multiline={true}`) and upward/downward suggestion dropdown positioning (`dropdownPosition="top"`).
   - Typing `@` opens an instant autocomplete dropdown of staff members from `useStaffDirectory`.
4. **Dual Notification & Messaging Integration**:
   - When staff members are tagged (e.g. `@Jasmin Urs`), posting the note calls `createStaffMessage` (`src/lib/services/staff-message-service.ts`), which automatically:
     - Creates an `order_issues` thread (`issue_type: 'staff_message'`) linked to the order.
     - Registers the sender and tagged staff as thread members (`joinThreadMembers`), surfacing the conversation in the **Messages** inbox (`/dashboard/messages`) with unread tracking.
     - Fans out high-priority in-app notifications (`fanOutStaffNotifications`) linking directly to the order (`/dashboard/orders/[id]`).
   - Simultaneously persists the note to `orders.notes` via `addOrderNote` in `order-trail-service.ts` for full backwards compatibility with reports and overdue views.
   - `fetchOrderTrail` automatically deduplicates entries between `orders.notes` and `order_issue_messages` so the timeline remains clean and never shows duplicate note cards.
5. **Direct Page Navigation**: The top action bar's "Activity & Notes" button smoothly scrolls down to `#order-activity` on the page instead of opening a popup.

### Purchase-Receiving Discrepancies → Inbox Drawer

`order_issues` isn't picker-only. Bulk Receive (`src/app/dashboard/inventory/receive`, `POST /api/inventory/receive/pending-pos`) inserts an `order_issues` row with `issue_type: 'purchase_discrepancy'` (`order_id` left null, `po_id` set instead) whenever received qty is less than expected and staff enters a shortage note — same table as picker-reported issues, discriminated by `issue_type` (`'order'` is the default). This reuses the existing realtime plumbing rather than building a parallel system: the Inbox Drawer (`src/components/dashboard/inbox-drawer.tsx`, global in the dashboard header, not scoped to any one role) subscribes to `INSERT` on `order_issue_messages` and fires an urgent toast + browser notification whenever a message has `requires_attention: true`, regardless of issue type. Clicking a purchase-discrepancy card opens `purchase-issue-dialog.tsx` (reply thread + Resolve) instead of `overdue-order-dialog.tsx`, which handles picker-reported issues.

`GET /api/inventory/issues` (used by the `order-issues.tsx` dashboard widget and `overdue-order-dialog.tsx`) filters to `issue_type = 'order'` only — purchase-discrepancy issues are inbox-only and intentionally don't appear on that widget.

### Message Staff (manual tagging) → Inbox Drawer

A third `issue_type` value, `'staff_message'`, extends the same pattern to manually-composed messages — staff proactively tagging a colleague about an order or a product, as opposed to a system-generated stockout/shortage report. Entry point is `StaffMessageFab` (`src/components/dashboard/staff-message-fab.tsx`), a floating button fixed to the bottom-right of every dashboard page (mounted globally in `src/app/dashboard/layout.tsx`, alongside `InboxDrawer`/`NotificationBell`), which opens `MessageStaffDialog` (`src/components/dashboard/message-staff-dialog.tsx`) — pick "Order Issue" or "Product Issue", pick the order/product, tag one or more staff via `StaffSearch`, write a message, send.

`POST /api/staff-messages` (`src/app/api/staff-messages/route.ts`) does three inserts: an `order_issues` row (`issue_type: 'staff_message'`, `order_id` or `product_id` set depending on the chosen type, never both), the first `order_issue_messages` row (`requires_attention: true`, `mentions` set to the tagged staff's full names — reusing the same mentions mechanism the Inbox Drawer already matches against the viewer's name for urgent toasts), and one `notifications` row **per tagged recipient** (fan-out, not a single multi-recipient row — `notifications` has no recipient-list concept, so N tags means N rows, each independently `is_read` via the existing `sales_person_name`-keyed pattern). `StaffMessageThreadDialog` (`src/components/dashboard/staff-message-thread-dialog.tsx`) is what the Inbox Drawer opens for `staff_message` cards — same message-bubble UI as `overdue-order-dialog.tsx`, replies go through the existing `POST /api/inventory/issues/messages` (no new reply endpoint needed).

`notifications.source` (added by `scripts/migrations/add_source_to_notifications.sql`, run manually — no migration runner in this repo) is set to `'staff_message'` on these fan-out rows, distinguishing them from system notifications (order packed, issue reported) that leave `source` null — not currently read by any UI, but there for future filtering if needed.

**`StaffMessageFab` history.** It first shipped with its own unread badge (counting `notifications` where `source = 'staff_message'`), which was removed as redundant with the Bell, making the FAB compose-only (opening `MessageStaffDialog` directly). As of 2026-07-21 it changed roles again: it now navigates to the Messaging Center (`/dashboard/messages` — see that section below) and carries a badge showing the *thread-level* unread total from `GET /api/messages/unread` — a different number than the Bell's (unread messages in threads you participate in, not unread notification rows), so the earlier duplication objection no longer applies. It hides itself on the messages page, and `MessageStaffDialog` is now opened from the messages page's "new topic" button instead. **(Superseded 2026-08-14 — see "Header Messages drawer vs. Notification Bell" below: the FAB is now a compose-only New-DM popup with no badge and no navigation; the header `MessagesDrawer` owns the inbox and unread badge.)**

**Staff picker source.** `StaffSearch` (`src/components/dashboard/staff-search.tsx`) calls `supabase.rpc('get_all_users')` — previously only known to be called from the Owner/Admin-gated User Management page (`src/app/dashboard/users/page.tsx`). It's unconfirmed whether the RPC itself restricts by role server-side or whether that page's `canManageUsers` check was the only gate; if the RPC turns out to reject non-Owner/Admin callers, `StaffSearch` will silently show an empty staff list for regular Sales/Inventory accounts.

### @Mention Tagging in Order Notes / Issue Discussion / Order Issue dialog (added 2026-07-16)

Three chat-style composers now support typing `@Name` inline with a live autocomplete dropdown, and tagging someone actually notifies them via the Bell: the **Order Notes** box and the **Issue Discussion** reply box in `overdue-order-dialog.tsx`, and the reply box in `order-issues.tsx`'s Order Issue dialog. Before this, Issue Discussion had a fragile `issueReplyText.match(/@\w+/g)` that only ever matched single-word handles and silently broke on real two-word staff names like "Czarina Suyat"; Order Notes and the Order Issue dialog's reply box had no mention support at all, and none of the three actually created a notification even when `mentions` was captured.

**`MentionInput`** (`src/components/dashboard/mention-input.tsx`) is a drop-in replacement for a plain `<Input>`. It's backed by **`useStaffDirectory`** (`src/hooks/useStaffDirectory.ts`) — the `supabase.rpc('get_all_users')` fetch/parse logic extracted out of `StaffSearch`, which now shares it too. Mentions are tracked as explicit state from dropdown selections (added when a suggestion is clicked/Enter'd), not by regex-parsing the text afterward — this is what makes multi-word names reliable, since there's no ambiguity about where a name ends.

**Notification fan-out is centralized server-side, not per-composer.** `POST /api/inventory/issues/messages` — the one endpoint both the Overdue modal's Issue Discussion box and the Order Issue dialog's reply box post through — now calls `fanOutStaffNotifications()` (generalized with optional `title`/`link` params; see "Message Staff" above for its original shape) whenever the request carries a non-empty `mentions` array, after looking up the message's `order_issues.order_id` to link the notification back to the order. Doing it in the route rather than in each component means any future composer that posts through this same endpoint gets mention notifications for free, with no extra wiring.

**Order Notes is the exception** — it writes straight to `orders.notes` (a single free-text column, no API route — see "Order Trail" above) via a direct client-side Supabase call, so there's nowhere server-side to hook. `handleSendNote` in `overdue-order-dialog.tsx` calls `fanOutStaffNotifications()` directly, client-side, right after the `orders.notes` update succeeds.

**Replies now fan out to the whole thread, not just whoever the replier re-tags (added 2026-07-30).** The original fan-out only notified the sender's explicit `mentions`, so a reply that tagged no one — e.g. Czary answering a note she was tagged in — reached nobody, and the original tagger never got a Bell ping. Both reply paths now notify **every participant already in the thread** (minus the sender), so a thread behaves like a group chat once anyone has been pulled in:

- **Issue Discussion / Order Issue dialog** (`POST /api/inventory/issues/messages`, server-side): after inserting the new message, it selects all `order_issue_messages` rows for that `issue_id` and unions their `sender_name` + `mentions` with the request's own `mentions`, then `resolveRecipientNames()` de-dupes and drops the sender. The `order_issue_messages` rows are the durable participant record here — no extra column needed.
- **Order Notes** (`handleSendNote` in `overdue-order-dialog.tsx`, client-side): `orders.notes` is free text with no structured sender list, so participants are reconstructed from the note body — `NOTE_AUTHOR_RE` parses the `[Mon D, YYYY h:mm AM] Name:` header lines to recover past authors, and any known staff full name (from `useStaffDirectory`) appearing as `@name` in the text is added. `localNotes` at fan-out time is the thread *before* the new note is appended, so the current sender isn't re-counted; `resolveRecipientNames()` drops them regardless.

Both paths keep the **"tagged you"** wording only for names the sender actually @-mentioned in *this* message and send everyone else a **"… replied on Order #XXXX"** notification, so a looped-in participant isn't misleadingly told they were tagged. The Bell still matches on `sales_person_name` (full name), which is what both the parsed note authors and `get_all_users` names resolve to.

**An order's own sales rep is always an affected party, tagged or not (added 2026-08-04).** Messaging *about an order* — the Message Staff dialog (pick an order) and any reply in an order-linked issue thread — now always notifies `orders.sales_person_name`, on top of whoever the sender explicitly tagged. Before this, selecting an order only attached the message to it; the person who actually owns/is affected by the order got nothing unless someone remembered to tag them by hand. The affected-rep concept already existed for **product** shortages (`getAffectedSalesReps`/`getAffectedSalesRepOrders(productId)` in `procurement-service.ts`, used by Bulk Receive and the procurement-issue report) — this extends the same "ping who's blocked" idea to the order-message path, which is simpler because an order has exactly one rep:
- **Message Staff** (`createStaffMessage` in `src/lib/services/staff-message-service.ts`): when `issueType === 'order'`, it looks up the order's `sales_person_name` and merges it into the recipient list used for the first message's `mentions`, the thread-member registration, and the Bell fan-out. Deduped case-insensitively and never the sender.
- **Replies** (`POST /api/inventory/issues/messages`): resolves the thread's `order_id` up front and, if set, adds that order's `sales_person_name` to the participant pool alongside the whole-thread fan-out above. So a reply reaches the order's rep even on a thread they never posted in and weren't tagged on.

This was verified live against production with a controlled end-to-end call (fake sender + placeholder tag on an owner-held order): two `notifications` rows resulted — one for the tagged placeholder, one for the order's rep who was never tagged — then the test rows were deleted.

**`orders.id` is `uuid`, and this project's PostgREST does not support the `column::type` cast-in-filter trick.** `OrderSearch` (`src/components/dashboard/order-search.tsx`) originally tried `.filter('id::text', 'ilike', ...)` to prefix-search order numbers — confirmed by direct REST testing that this project's PostgREST returns the same `operator does not exist: uuid ~~* unknown` error with or without the cast. Fixed by fetching a bounded batch (`limit(500)`, most recent first) once per popover-open and filtering by ID-prefix/customer-name client-side instead of pushing the `ilike` into Postgres. The same bug (plain `.ilike('id', ...)` with no cast attempt) was also fixed in `src/app/api/inventory/procurement-request/route.ts` by using a UUID prefix range match.

### Messaging Center — `/dashboard/messages` (added 2026-07-21)

A Slack-style two-pane messaging page (`src/app/dashboard/messages/page.tsx`: thread list left, conversation + composer right) that deliberately **reuses `order_issues` + `order_issue_messages` as its thread/message store** rather than adding a parallel messaging schema — every open order issue, PO shortage, and staff message is already a "topic", so the page is a richer view over the same rows the Inbox Drawer, dashboard widget, and realtime toasts already consume. Nav entry in `layout.tsx` (all roles), plus the `StaffMessageFab` (see above).

**`thread_participants`** (`scripts/migrations/add_thread_participants.sql`, applied 2026-07-21) is the one new table: `(issue_id, user_id) → display_name, is_member, last_read_at`. Three invariants:

- **Keyed by `auth.users.id`, not display name.** Everything older in the notification stack is name-keyed (`sales_person_name`, `mentions`), which is unreliable — the user table contains three separate "keneth ornos" accounts. Names on this table are display-only.
- **`is_member` distinguishes "involved" from "has read".** Members (`true`) are shown in the thread header's avatar stack: the sender, @mentioned staff, and both sides of a DM, auto-joined on send/mention (`joinThreadMembers` in `src/lib/services/thread-service.ts`; also called from `createStaffMessage` so Message Staff dialogs populate membership). A `false` row is just a read marker for someone who opened a thread they're not part of.
- **Unread = messages newer than my `last_read_at`, excluding my own; no row = 0.** So browsing staff don't get badge inflation from the ~90 open issue threads they never touched. Newly-mentioned members get `last_read_at = 1970-01-01` so the message that pulled them in counts as unread; senders get `now()`.

**Direct messages are `order_issues` rows with `issue_type: 'direct'`** (null `order_id`/`product_id`; 1:1 only, find-or-create via `POST /api/messages/direct` which matches on the exact member pair). Reusing the table means DMs get the message pipeline, realtime channel, and read tracking for free — but it also means **any query that lists `order_issues` broadly must exclude `issue_type = 'direct'` or private DMs leak to all staff**. Two such leaks were fixed in `inbox-drawer.tsx` at build time: its list query (added `.neq('issue_type', 'direct')`) and its realtime toast handler (looks up the parent issue's type and bails on `direct` — otherwise every online staff member got a toast with the DM's content). `GET /api/inventory/issues` was already safe (filters `issue_type = 'order'` or scopes by id). Any future `order_issues` query needs the same treatment.

**API** (`src/app/api/messages/`): `GET threads` (all order/issue threads for everyone — same visibility model as the Messages drawer — plus only the caller's DMs, each with per-thread unread; resolved threads capped at 30 most recent for the collapsed "Resolved" archive section), `POST send` (insert message, auto-join sender + mentions; **creates NO notification-bell rows at all** — a DM or an @mention sent from the messaging center reaches recipients through the Messages drawer because they're joined as thread members, see the split note below; mentions are ignored on DMs so a 1:1 stays 1:1), `POST read` (bump `last_read_at`), `POST direct`, `GET unread` (drawer badge total). All server-side via service role; shared logic in `src/lib/services/thread-service.ts`.

### Header Messages drawer vs. Notification Bell — the split (2026-08-14)

The header had two icons that both read as "notifications", and DMs surfaced in the wrong one: the chat-bubble button was the **Issue Inbox** (`inbox-drawer.tsx`, an all-open-`order_issues` view that explicitly excluded DMs), while a sent DM wrote a `notifications` row via `fanOutStaffNotifications`, so it landed in the **Bell**. Staff couldn't find their DMs. Fixed by making the two surfaces exclusive:

- **💬 `MessagesDrawer`** (`src/components/dashboard/messages-drawer.tsx`, replaces the deleted `inbox-drawer.tsx`) is now conversations only. It reads `GET /api/messages/threads` (the same source as the Messages page — DMs the caller belongs to + open order/issue threads), shows a **true unread badge** (`totalUnread`, not the old "count of open issues" placeholder), and its realtime handler only toasts for messages in threads the viewer is a `thread_participants` member of (never the whole team). Clicking opens `/dashboard/messages`.
- **🔔 `NotificationBell`** keeps the `notifications` table: system/order alerts and `@mention` fan-outs. Order issues still reach the affected staff here (they already fan out notifications), which is where the removed team-wide Issue Inbox browsing folded to.
- **`POST /api/messages/send` no longer writes `notifications` rows at all** (both branches). DMs and @mentions typed in the messaging center reach recipients via thread membership → the Messages drawer (badge + realtime toast), never the Bell. The order-issue reply route (`/api/inventory/issues/messages`) and the Message Staff dialog (`createStaffMessage`) still fan out to the Bell — only the messaging-center composer was moved, per the "Messages page composer only" scope decision.
- **`StaffMessageFab` is a compose-only DM popup again** (2026-08-14). It no longer navigates to the inbox or carries an unread badge (the header `MessagesDrawer` owns the inbox + badge now); clicking it opens a "New direct message" dialog — pick a colleague, type, send (found-or-create the 1:1 via `POST /api/messages/direct` then `POST /api/messages/send`), all in place. Still hidden on `/dashboard/messages` (that page has its own composer).

**UI decisions**: DM section is rendered *above* the order-thread section because dozens of open issues would otherwise bury it off-screen; messages never change `order_issues.status` (resolution stays owned by the packer/issue flows — resolved threads are readable and still accept messages from the archive); composer reuses `MentionInput` on issue threads and a plain input on DMs; timestamps render via `toLocaleString('en-PH')`.

### Realtime Channel Subscriptions (recurring bug source)

`MessagesDrawer` (formerly `InboxDrawer`) and `NotificationBell` both live in the dashboard layout (global, on every page) and each open a Supabase Realtime channel in a `useEffect`. Two rules keep this from crashing the entire dashboard shell on load:

- **Depend on primitives, not the `userProfile` object.** `useUserProfile()`'s `userProfile` is a new object reference on nearly every render — it's rebuilt via `useMemo` off `useUser()`'s `user` state, and `user` itself gets a fresh object literal from `fetchUser()` and again from every `onAuthStateChange` event (`INITIAL_SESSION`, `SIGNED_IN`, etc.) firing in quick succession after mount. An effect with the raw `userProfile` object in its dependency array re-fires several times right after mount as a result. Depend on `userProfile?.id` / `?.firstName` / `?.lastName` instead.
- **Guard against re-subscribing to a channel that's already subscribed.** Calling `.channel(topic).on(...)` on a topic that's already past `.subscribe()` throws (`cannot add \`postgres_changes\` callbacks... after \`subscribe()\``), and since these two components sit in the layout, the throw takes down every dashboard page, not just one component. The repeated effect fires above are exactly the condition that triggers this. Before creating the channel, remove any existing one on the same topic: `supabase.getChannels().filter(c => c.topic === 'realtime:<name>').forEach(c => supabase.removeChannel(c))`. This also covers React Strict Mode's dev-only double-invoke of effects, which can trigger the same race even with a stable dependency array.

### Inventory Guardian — Agentic AI Physical Stock Watchdog & Telegram Alerts (added 2026-09-11)

The **Inventory Guardian** is an automated watchdog and physical inventory reconciliation assistant that protects stock accuracy and catches silent inventory leaks in real-time. Instead of demanding massive full-warehouse stocktaking, it continuously scans ledger anomalies, matches them with warehouse reality, and guides staff through a manageable **5-product-per-day progressive physical audit**.

#### 1. Core Anomaly Detection Engine
Implemented in `src/lib/services/inventory/inventory-guardian-service.ts`, the Guardian periodically evaluates product variations against open orders and warehouse states:
- **Unrecorded Supplier Deliveries (`unrecorded_delivery`)**: Caught when physical stock in the database is `<= 0` (or negative), but orders containing this item are actively being packed, verified, or picked on the floor. This proves physical goods exist on warehouse shelves that were never encoded through procurement/receipts.
- **Negative Physical Stock (`negative_stock`)**: Identifies items where booked sales exceeded recorded stock on hand without offsetting batch receipts.
- **Floor Shortages (`floor_shortage`)**: Surfaces order issues reported directly by pickers/packers where items could not be physically found.

#### 2. Long-Term Audit Memory & Conflict Detection
Stored in the PostgreSQL table `public.inventory_guardian_memory` (managed via `src/lib/services/inventory/inventory-guardian-memory-service.ts`), every physical stock count, recount, and resolution is permanently recorded with:
- `product_id`, `variation_id`, `audited_by` (user ID), `actor_name` (display name).
- `previous_stock`, `verified_physical_stock`, `discrepancy_delta`.
- `source_anomaly_type`, `resolution_action`, and audit `notes`.

**Memory Conflict Detection (`⚠️ Conflict with Verified Memory`)**:
When an anomaly triggers for a product that was already physically audited and verified by staff recently, the Guardian flags a prominent conflict warning (e.g., *"Audited by Tess 2 days ago as 15 pcs. Ledger now says -2 pcs."*). This instantly alerts management to a physical inventory leak, unrecorded withdrawal, or theft rather than a simple data-entry omission.

#### 3. Daily Progressive Goal & Carry-Over Engine
To eliminate operational fatigue while keeping warehouse accountability high, the Guardian uses a dynamic progressive quota engine (`inventory-guardian-carryover-service.ts`):
- **Base Target**: 5 priority products per working day.
- **Carry-Over of Unfinished Audits**: If authorized staff (Tess, Jasmin, Al) do not finish the day's quota, any unfinished shortfall automatically carries over to the next working day. For example, if 3 of 5 items are completed on Friday, the remaining 2 items roll into Saturday, making Saturday's target **7 items** (`5 base + 2 carry-over`).
- **Sunday Rest Day**: The business does not operate on Sundays. On Sundays, the target is 0 (`isRestDay = true`), modal auto-popups are completely suppressed, and no daily audit queue is required. Any unfinished quota from Saturday safely carries over to **Monday**.
- **Real-Time Progress & Celebration**: `getGuardianDailyProgress()` tracks unique audited products, displays real-time progress bars with carry-over badges, and shows `GoalCompletedModalView` when the daily target is reached.

#### 4. Staff Attribution Across All Edits
Physical audits and manual inventory changes are strictly attributed:
- **Guardian Modal Resolutions**: Handled via `src/lib/services/inventory/inventory-guardian-action-service.ts` with 1-click actions:
  - `set_physical_count`: Adjusts stock immediately and logs the audit to memory.
  - `backfill_purchase`: Creates a backfilled supplier receipt at cost to reconcile unrecorded stock.
  - `borrow_stock`: Transfers stock from an overstocked variation or sister product.
- **Manual Product Edits**: `src/hooks/useProductSubmit.ts` captures `userProfile.firstName` / `lastName` to record the exact editor in both `inventory_movements` (`created_by_name`) and `inventory_guardian_memory`.

#### 5. Role-Based Access Control (RBAC)
To prevent unauthorized adjustments or premature dismissals:
- **Authorized (`isUserAllowedGuardian`)**:
  - Keneth Ornos (`ornoskeneth@gmail.com`)
  - Tess (`tess@example.com`)
  - Jasmin (`jas@gmail.com`)
  - Al (`alpinakacute@gmail.com`)
- **Strictly Blocked**:
  - Sales staff, Rey Magbitang, Cedric Timpug, Danna Ornos, and non-inventory operational accounts cannot see the Guardian popup or trigger badge.

#### 6. Floor App Non-Intrusive Guidance & Modal Suppression
To safeguard warehouse throughput, the Guardian modal popup automatically suppresses itself on operational scanning pages:
- `/dashboard/pick`
- `/dashboard/pack`
- `/dashboard/verify`
Warehouse staff are never interrupted by popups or blocked camera scanners while actively scanning barcodes. The management alert badge remains accessible in the main dashboard header (`InventoryGuardianTrigger.tsx`).

**Inline Picker Memory Warnings**: On `/dashboard/pick`, when a picker toggles an item as "Out of Stock", `usePickerData` / `pickerMemoryHelper.ts` inspects recent `inventory_guardian_memory` records and current ledger stock. If staff recently verified physical stock (e.g. *"Tess verified 12 pcs on shelf 2 days ago"*) or the ledger shows positive units, an inline amber warning banner expands immediately below that row urging them to check back shelves, adjacent bins, or Room B before submitting a shortage. The picker is not blocked from submitting if the item is truly missing, but accidental shortage reports caused by misplaced items are dramatically reduced.


#### 7. 100% Free Telegram Bot Push Notifications
Integrated via `src/lib/services/inventory/inventory-guardian-telegram-service.ts` using the official Telegram Bot API:
- **Bot**: `@NegoPinoy_monitor_bot`
- **Recipient**: Keneth Ornos (`chat_id: 6530498446`)
- **Anti-Spam Throttling**: 12-hour in-memory deduplication window per product/anomaly.
- **Settings & Testing**: Includes a dedicated configuration panel in `/dashboard/settings` (`TelegramGuardianSettings.tsx`) allowing live connectivity test pings.

#### 8. Inventory Matching & Resolution Lifecycle
What happens across the system when inventory matches:
- **During Staff Physical Audits**:
  - When authorized inventory staff (e.g. Tess, Jasmin, Al) verify shelf count in the Guardian modal and submit a count (matching or correcting the target):
    1. **Auto-Resolves Open Issues**: Any open `order_issues` linked to this product are automatically set to `status: 'resolved'` in `inventory-guardian-action-service.ts`.
    2. **Durable Memory Recorded**: Inserts a row into `inventory_guardian_memory` logging verified physical count, system stock before/after, discrepancy delta, actor display name, and timestamp.
    3. **Daily Goal Progress Updates**: Anomaly disappears from the active queue and counts toward the daily 5-item quota (`getGuardianDailyProgress`), advancing the goal bar toward the 5/5 celebration card.
    4. **Future Floor Protection**: The count becomes the durable truth. If a picker later reports 0 on the shelf for this item, Guardian defends it with `⚠️ Conflict with Verified Memory`.
- **During Order Picking on the Floor**:
  - If all physical items match what the order requires, the picker leaves all "Out of Stock" checkboxes untoggled and submits picking.
  - The order transitions directly to `Picked` (or `Photo`) with zero `order_issues` created.
  - The order moves downstream immediately to the Packer queue (`/dashboard/pack`) with zero delays or disruptions.
  - The Guardian detects zero discrepancies and remains completely silent in the background.

---

## Key Files to Know

| File | Purpose |
|---|---|
| `src/app/dashboard/layout.tsx` | Main nav sidebar — role-based menu rendering |
| `src/app/dashboard/page.tsx` | Dashboard home — metrics, charts |
| `src/app/dashboard/orders/page.tsx` | Order list page (~714 lines — refactor in Phase 2) |
| `src/app/dashboard/messages/page.tsx` | Messaging Center — two-pane threads/DM view over `order_issues`, see "Messaging Center" |
| `src/components/dashboard/orders/OverdueOrders.tsx` | Overdue Orders widget & dialog for displaying and managing aging Processing orders — badges cards with an open `order_issues` entry, see "Overdue Orders widget ↔ order_issues" |
| `src/components/dashboard/order-dialog.tsx` | Order create/edit dialog (~1400 lines — refactor in Phase 2) |
| `src/components/dashboard/product-dialog.tsx`, `src/hooks/useProductDialog.ts` | Product create/edit dialog (~1200 lines — refactor in Phase 2) — see "Product Variants: name vs variant_name" |
| `src/lib/supabase/hooks.ts` | `useUser()`, `useAuth()`, `useSupabase()` |
| `src/hooks/useUserProfile.ts` | `useUserProfile()` — builds user profile from auth metadata |
| `src/types/index.ts` | Central type exports |
| `src/app/dashboard/accounting/remittances/page.tsx` | SPX remittance Excel upload — see "SPX Remittance Rules" |
| `src/app/dashboard/accounting/payments/page.tsx` | Payments Log — see "Payments Dashboard" |
| `src/app/api/payments/extract-ocr/route.ts` | Tesseract + Google Vision fallback OCR on payment proof images |
| `src/app/api/payments/verify-pdf/route.ts` | Bank/GCash statement PDF matching — see "Payments Dashboard" |
| `src/app/api/inventory/procurement/route.ts` | Procurement "Buy" action — updates product cost + backfills COGS (see "Cost of Goods Sold"); also self-heals leaked bundle drafts (see "Bundle Products & Assembly Recipes") and computes both the sheet's items and the Reconciliation report's `reconciliationItems` (see "Procurement Sheet: three numbers that must not be confused") |
| `src/lib/services/cost-backfill-service.ts` | `backfillOrderItemCosts()` — the **only** path that moves COGS; called by both the Buy flow and the uncosted-receipt repair, see "Cost of Goods Sold" |
| `src/lib/services/purchase-repair-service.ts` | Shared repair for stock received before its price was known — ledger row, product cost, COGS, and PO linking, see "Uncosted receipts" |
| `src/app/api/reports/purchases/route.ts`, `record/route.ts` | Purchases Report data + the warning banner's inline "record missing supplier/cost" action — see "Uncosted receipts" |
| `src/app/api/inventory/pending-costs/save/route.ts`, `src/hooks/usePendingCosts.ts` | Encode Pending Costs save path — replaced the old handler that wrote a `"Cost of Goods Sold"` expense row the P&L never read |
| `src/app/api/inventory/receive/pending-pos/route.ts` | Pending-receipt list grouped by buying day; since 2026-10-29 excludes `STAFF_DRAFT` lines and runs the receipt-first gate on `POST`, see "Receipt-first receiving" |
| `src/lib/services/receipt-gate-service.ts` | `checkReceiptGate()` / `logReceiptOverrides()` — staff can't receive unrecorded goods; admin override with reason → `audit_logs` |
| `src/app/dashboard/inventory/receive/page.tsx` | Receiving page (was Bulk Receive): snapped lines to match, Pending Incoming Items, Received today |
| `src/components/dashboard/pending-purchases.tsx`, `src/hooks/usePendingPurchases.ts` | Pending Incoming Items + "Arrived but not on the list?" (no Save for staff) |
| `src/app/dashboard/inventory/purchases-receipts/page.tsx`, `src/components/dashboard/procurement/todays-purchases-panel.tsx` | Admin-only Purchases & Receipts page; the panel is shared with the Today's Purchases popup |
| `src/components/dashboard/procurement/received-comparison.tsx` | Received tab: bought vs received by supplier + per-supplier Scan receipt |
| `src/app/dashboard/inventory/snap-receipt/page.tsx`, `src/components/dashboard/procurement/snap-receipt-view.tsx`, `src/hooks/useSnapReceipt.ts` | Snap Receipt phone page (admin only) |
| `src/lib/services/purchase-receipt-service.ts` | Snap Receipt server logic: store photo privately, read, auto-record sure lines, staff matching + aliases |
| `src/app/api/inventory/purchase-receipts/route.ts`, `purchase-receipts/photo/route.ts`, `receipt-lines/route.ts` | Snap Receipt and staff-matching API routes |
| `src/components/dashboard/inventory/receipt-lines-to-match.tsx`, `src/hooks/useReceiptLinesToMatch.ts` | "From receipts: match these" on Receiving (item text only) |
| `src/lib/receipt-matching.ts`, `src/lib/receipt-image.ts` | Shared receipt reading/matching (server) and photo downscaling (browser) |
| `scripts/migrations/2026-10-29_purchase_receipts.sql` | Snap Receipt tables, RLS on with no policies |
| `docs/BUSINESS_WORKFLOW.md`, `CLAUDE.md` | How the business buys, receives and counts — read before designing features |
| `src/components/dashboard/reports/to-order-report.tsx` | Reports → "Stock Reconciliation" tab — see "Stock Reconciliation report" |
| `src/app/dashboard/reports/pnl-report.tsx` | P&L Statement report — see "Cost of Goods Sold" |
| `update_order_func.sql` | `process_order_transaction` Postgres RPC — where `cost_price_at_sale` gets snapshotted |
| `src/hooks/useProducts.ts` | Products list — paginated fetch, see "1000-row query cap" and "Soft-Deleted Products" |
| `src/hooks/usePicker.ts`, `usePacker.ts`, `useForShipping.ts` | Scan-app hooks — see "Order Fulfillment Pipeline" |
| `src/hooks/useProductSearch.ts` | Order "Add Product" search — see "Soft-Deleted Products" for why every product search needs the `[DELETED]` filter |
| `src/lib/services/order-issues-service.ts` | `resolveOpenOrderIssues()` / `resolveOrderIssuesForRemovedProducts()` / `STATUSES_THAT_CLEAR_ORDER_ISSUES` — see "order_issues auto-resolution" under "Order Fulfillment Pipeline" and "Order Trail" |
| `src/lib/services/order-trail-service.ts` | `fetchOrderTrail()` — merges `order_logs` + `orders.notes` + `order_issues`/messages into one chronological list, see "Order Trail: one merged history instead of four separate silos" |
| `src/components/dashboard/reserved-stock-dialog.tsx` | "Stock Allocation Details" / "Orders Needing This Item" popup — bundle-aware; per-row "View Trail" button, see "Bundle Products & Assembly Recipes" and "View Trail from the Procurement Sheet pop-ups" |
| `src/components/dashboard/procurement/staff-request-dialog.tsx` | "Staff Request Details" popup (opened from the Staff Req. number) — per-row "View Trail" button, see "View Trail from the Procurement Sheet pop-ups" |
| `src/components/dashboard/order-trail-dialog.tsx` | `OrderTrailDialog` — renders `fetchOrderTrail()`; reused by the Procurement Sheet pop-ups |
| `src/components/dashboard/orders/order-activity-card.tsx` | `OrderActivityCard` — consolidated timeline of notes and audit trail on `/dashboard/orders/[id]` with `@` mention staff tagging and message thread creation |
| `src/components/dashboard/staff-message-fab.tsx`, `message-staff-dialog.tsx`, `staff-message-thread-dialog.tsx`, `staff-search.tsx`, `order-search.tsx` | "Message Staff" floating compose button, its dialog, thread view, and pickers — see "Message Staff (manual tagging) → Inbox Drawer" |
| `src/app/api/staff-messages/route.ts` | Creates a `staff_message`-type `order_issues` thread + fans out `notifications` to tagged staff |
| `src/components/dashboard/mention-input.tsx`, `src/hooks/useStaffDirectory.ts` | `@Name` autocomplete input + shared staff-directory hook — see "@Mention Tagging" |
| `src/lib/services/inventory/inventory-guardian-service.ts` | Guardian anomaly scanner, memory conflict checks, and daily goal progress — see "Inventory Guardian" |
| `src/lib/services/inventory/inventory-guardian-carryover-service.ts` | Calculates historical unfinished carry-over, Sunday rest day suppression, and progressive target quotas |
| `src/lib/services/inventory/inventory-guardian-action-service.ts` | 1-click resolution actions (`set_physical_count`, `backfill_purchase`, `borrow_stock`) |
| `src/lib/services/inventory/inventory-guardian-memory-service.ts` | Long-term physical audit memory persistence in `inventory_guardian_memory` |
| `src/lib/services/inventory/inventory-guardian-telegram-service.ts` | Free Telegram push notifications via `@NegoPinoy_monitor_bot` with 12h anti-spam throttling |
| `src/hooks/useInventoryGuardian.tsx` | Global Guardian provider, RBAC permissions, floor app suppression, and queue management |
| `src/components/dashboard/inventory/InventoryGuardianAlertModal.tsx` | Guardian popup modal with 5-item daily quota, memory timeline, and resolution actions |
| `src/components/dashboard/inventory/InventoryGuardianDailyGoalCard.tsx` | Progress bar, contributor stats, and daily goal completion celebration card |
| `src/components/dashboard/inventory/InventoryGuardianMemoryTimeline.tsx` | Product audit history timeline with actor attribution and discrepancy deltas |
| `src/components/dashboard/inventory/InventoryGuardianTrigger.tsx` | Dashboard header shield icon and active anomaly counter badge |
| `src/components/dashboard/settings/TelegramGuardianSettings.tsx` | Settings configuration card and live Telegram bot ping test button |
| `src/app/dashboard/inventory/alert-review/page.tsx` | Guardian Alert Review Sheet — purchasing-sheet style review of all alerted items with quick count actions |
| `src/components/dashboard/inventory/alert-review-trail-dialog.tsx` | Deep audit trail dialog showing movements, guardian memories, and active open orders for alerted items |
| `src/app/api/inventory/guardian/alert-review/route.ts` | API route delivering grouped alerted products and deep product trail data |
| `src/components/dashboard/procurement/edit-unallocated-stock-dialog.tsx` | Dialog for editing unallocated stock with embedded `InventoryGuardianMemoryTimeline` audit history |
| `src/components/dashboard/procurement/receive-history-timeline.tsx` | Collapsible stock-in history in the Edit Unallocated Stock dialog: purchases vs. stock received without a purchase |
| `src/app/api/inventory/procurement/receive-history/route.ts` | API route splitting a product's stock-in into purchase-workflow lines and direct receipts — see "Received & Purchase History" |
| `src/components/dashboard/procurement/procurement-item-row.tsx` | Renders procurement items with interactive unallocated stock cells, last edit date/time timestamps, and staff actor attribution |
| `src/app/dashboard/inventory/print-list/page.tsx` | Inventory List — all products with system stock and editable unallocated stock, plus the printable count sheet and Excel export |
| `src/lib/services/inventory-list-service.ts` | `getInventoryListStockInfo` — unallocated stock, lay-away qty and last-edit metadata for every product (same formula as the Procurement Sheet) |
| `src/app/api/inventory/unallocated-stock/route.ts` | API route serving `getInventoryListStockInfo` to the Inventory List page |

---

## Development Rules (Enforced from Phase 1 Onwards)

1. **Types come from `@/types`** — never define `type Foo = {...}` inline in a page or component
2. **Scripts go in `/scripts/`** — never put migration or fix scripts in the root
3. **Files stay under ~300 lines** — if it grows past that, split it
4. **Business logic goes in hooks or server actions** — components only render
5. **Don't commit leftover backup files** — no `old.tsx`, `old-*.tsx`, etc.

---

## Working with AI Effectively

When asking AI to make changes:

✅ **Good**: "In `src/components/dashboard/order-dialog.tsx`, fix the share receipt function around line 450"

❌ **Bad**: "Fix the order system"

✅ **Good**: "Look at `src/types/order.types.ts` for the `Order` type definition"

❌ **Bad**: "Look at however orders are typed"

**Start every session**: "Read `ARCHITECTURE.md` before making any changes."
