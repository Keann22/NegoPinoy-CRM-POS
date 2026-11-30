-- The chatbot's Knowledge & FAQs "Dismiss" button sets pending_faqs.status = 'dismissed'
-- (dismissPendingFaq), but the check constraint only allowed 'pending' / 'verified',
-- so every dismiss failed (found 2026-11-30). Allow 'dismissed'.

ALTER TABLE public.pending_faqs DROP CONSTRAINT IF EXISTS pending_faqs_status_check;
ALTER TABLE public.pending_faqs
  ADD CONSTRAINT pending_faqs_status_check
  CHECK (status = ANY (ARRAY['pending'::text, 'verified'::text, 'dismissed'::text]));
