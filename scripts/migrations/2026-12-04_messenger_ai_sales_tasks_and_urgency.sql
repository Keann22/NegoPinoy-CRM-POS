-- Messenger AI Copilot: Sales Check-First Mode & Urgent Pop-up Rollout (2026-12-04)
-- Separates checklist visibility (`show_in_sales_tasks`) from interrupting pop-ups (`show_sales_popup`),
-- and adds `sales_visible_since` so newly enabled categories can start fresh for Sales without dry-run backlog.

alter table public.messenger_ai_action_rules
  add column if not exists show_in_sales_tasks boolean not null default false,
  add column if not exists sales_visible_since timestamptz;

-- Preserve currently live Sales rules (e.g. payment_proof); keep all other rules OFF until owners toggle them.
update public.messenger_ai_action_rules
set show_in_sales_tasks = show_sales_popup
where show_in_sales_tasks = false and show_sales_popup = true;

notify pgrst, 'reload schema';
