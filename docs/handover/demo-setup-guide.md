# Portfolio Demo Setup Guide (Option 1 — \$0/month)

This guide sets up an isolated **Portfolio Demo** deployment of NegoPinoy CRM POS so future employers can explore every role (**Owner**, **Sales**, **Inventory**) with 1-click login and guided tours, without touching production data or incurring extra hosting fees.

## 1. Create the Free Demo Supabase Project

Supabase Free allows up to **2 active Free projects total** per account (typically inside 1 Free organization).

1. Open your **Free organization** in the Supabase Dashboard.
2. Click **New Project**:
   - Name: `negopinoy-demo`
   - Region: `ap-southeast-1` (Singapore) or `ap-northeast-1` (Tokyo)
   - Plan: **Free (\$0/month)**
3. Wait until the project status is **Healthy**, then open **SQL Editor → New query**.
4. Paste and run `scripts/demo/demo-schema.sql` (exported from system catalogs only — zero production rows or PII).
5. Copy these 3 keys from **Project Settings → API**:
   - `Project URL` (`NEXT_PUBLIC_SUPABASE_URL`)
   - `anon` public key (`NEXT_PUBLIC_SUPABASE_ANON_KEY`)
   - `service_role` secret key (`SUPABASE_SERVICE_ROLE_KEY`)

> **Important:** Supabase Free projects auto-pause after **7 days of inactivity**. Before interviews or sending out your portfolio link, open the Supabase dashboard and click **Restore / Resume** if paused (takes ~1 minute), or set up a lightweight weekly health ping.

## 2. Seed the Demo Database Locally

Create a gitignored `.env.demo.local` file in the repo root (do **not** overwrite `.env.local`):

```env
NEXT_PUBLIC_DEMO_MODE=true
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_DEMO_PROJECT_REF.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=YOUR_DEMO_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY=YOUR_DEMO_SERVICE_ROLE_KEY

DEMO_OWNER_EMAIL=demo-owner@negopinoy.example.com
DEMO_OWNER_PASSWORD=DemoOwner!2026
DEMO_SALES_EMAIL=demo-sales@negopinoy.example.com
DEMO_SALES_PASSWORD=DemoSales!2026
DEMO_INVENTORY_EMAIL=demo-inventory@negopinoy.example.com
DEMO_INVENTORY_PASSWORD=DemoInv!2026
```

Run the triple-guarded seed script (it refuses to run without `--confirm-demo`, `NEXT_PUBLIC_DEMO_MODE=true`, and a non-production Supabase URL):

```bash
npx tsx scripts/seed-demo-data.ts --confirm-demo
```

## 3. Deploy the Separate Demo Vercel Project

1. In Vercel (**Add New → Project**), import `Keann22/NegoPinoy-CRM-POS` as a **new project** (e.g. `negopinoy-crm-demo`).
2. Add **ONLY** these Environment Variables (Production & Preview):
   - `NEXT_PUBLIC_DEMO_MODE` = `true`
   - `NEXT_PUBLIC_SUPABASE_URL` = *(Demo project URL)*
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = *(Demo anon key)*
   - `SUPABASE_SERVICE_ROLE_KEY` = *(Demo service_role key)*
   - `DEMO_OWNER_EMAIL`, `DEMO_OWNER_PASSWORD`
   - `DEMO_SALES_EMAIL`, `DEMO_SALES_PASSWORD`
   - `DEMO_INVENTORY_EMAIL`, `DEMO_INVENTORY_PASSWORD`
3. **NEVER add these production secrets to the Demo Vercel project:**
   - `GEMINI_API_KEY`
   - `GOOGLE_CLOUD_VISION_API_KEY`
   - `PANCAKE_PAGE_ACCESS_TOKEN`, `PANCAKE_PAGE_ID`, `PANCAKE_WEBHOOK_SECRET`
   - `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`
   - `SMTP_*`, `RESEND_API_KEY`, `SMSGATE_*`
4. Deploy. Employers can visit `https://your-demo-url.vercel.app` (or `?demo=owner`, `?demo=sales`, `?demo=inventory`) and use the **View as** role switcher + **Take Tour** spotlight guide.
