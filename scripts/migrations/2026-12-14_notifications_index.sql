-- Speed up All Notifications page queries, unread counts, and pagination per recipient.
CREATE INDEX IF NOT EXISTS idx_notifications_recipient_created
  ON public.notifications (sales_person_name, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_unread
  ON public.notifications (sales_person_name, created_at DESC)
  WHERE is_read = false;
