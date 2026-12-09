-- Split rollout switch: separate New Order (`order_create`) from Order Edit (`order_edit_items`)
-- so Show to Sales / Urgent Pop-up can enable new orders independently.

insert into public.messenger_ai_action_rules (
  action_type, label, phase, mode, enabled, show_in_sales_tasks, show_sales_popup, min_confidence
)
values (
  'order_create', 'New Order (Create Order)', 1, 'stage_confirm', true, false, false, 0.80
)
on conflict (action_type) do nothing;

update public.messenger_ai_action_rules
set label = 'Order Edit / Add-on'
where action_type = 'order_edit_items';

notify pgrst, 'reload schema';
