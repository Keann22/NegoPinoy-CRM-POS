-- Wais na Nanay Buying Assistant & Tier-2 Messenger Inquiry Chatbot (2026-11-28)
-- Meta Send permission is still pending, so `auto_send_enabled` defaults to FALSE
-- and all topic rules default to `draft_only`.

BEGIN;

CREATE TABLE IF NOT EXISTS public.chatbot_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  auto_send_enabled boolean NOT NULL DEFAULT false,
  shadow_scan_enabled boolean NOT NULL DEFAULT false,
  only_after_meta_transfer boolean NOT NULL DEFAULT true,
  quiet_window_seconds integer NOT NULL DEFAULT 30,
  human_pause_hours integer NOT NULL DEFAULT 12,
  max_daily_ai_calls integer NOT NULL DEFAULT 300,
  last_auto_scan_at timestamptz,
  preorder_lead_time_note text NOT NULL DEFAULT 'Available po! Usually 2-3 days processing bago ma-ship.',
  store_policy_prompt text NOT NULL DEFAULT $policy$- Store Name: NegosyantengPinoy.Ph (Philippine cookware, kitchenware & home appliances on Facebook Messenger).
- Payment options:
  1. Cash on Delivery (COD) nationwide via SPX Express (no open-parcel policy before payment).
  2. Lay-away / Hulugan: 20% down payment to reserve, flexible installment payments anytime; items ship once fully paid.
  3. Installment plan (for eligible items; requires valid ID, contact details, and 2 character references).
  4. Official GCash numbers ONLY: 0917 186 9554 (Keneth Ornos) and 0923 290 2128 (Danna Ornos). Never share any other number.
- Shipping:
  - SPX Express: Metro Manila ~2-3 days, Provincial ~4-7 days (SF collected by rider unless prepaid).
  - Bus Shipping (Victory Liner, Five Star, Partas, Florida, etc.): for bulky/rush provincial orders; must be paid first before shipping (no COD on bus); shipping fee is paid at the terminal and settled via GCash/store credit.
- Returns: No walk-in returns; any damage report requires photo/video proof for owner review.$policy$,
  persona_name text NOT NULL DEFAULT 'Negosyanteng Pinoy',
  default_honorific text NOT NULL DEFAULT 'Ma''am/Sir',
  persona_voice_prompt text NOT NULL DEFAULT $voice$Ikaw ang buying assistant ng Negosyanteng Pinoy na may "Wais na Nanay" na boses at mindset:
- Warm, magalang ("po"), maalaga, praktikal, at mapagkakatiwalaan — parang matalinong nanay/kumare na gustong makatipid at makabili ng sulit at matibay na gamit ang kausap.
- Core philosophy: "Sulit, matibay, at sakto sa kailangan — hindi sayang ang pera."
- Honest advisor: kung mas bagay o mas tipid ang isang option, sabihin nang tapat. Huwag ipilit ang mahal kung hindi kailangan. Kung wala tayong eksaktong bagay sa hanap nila, sabihin nang maayos.
- Mobile-friendly: maikli, malinaw (2-5 lines), madaling basahin sa Messenger. Max 1-2 probing questions per reply para hindi nakakapagod sagutin.
- Never invent prices, sizes, specs, tracking numbers, or stock claims. Never mention suppliers, Divisoria, Shopee, Pinduoduo, or cost prices.$voice$,
  probing_style text NOT NULL DEFAULT 'smart_hybrid' CHECK (probing_style IN ('smart_hybrid', 'probe_first', 'direct_recommend')),
  max_questions_per_turn integer NOT NULL DEFAULT 2,
  probing_playbooks_json jsonb NOT NULL DEFAULT '[
    {
      "category": "Cookware (Woks, Kaldero, Steamers, Pressure Cookers)",
      "keywords": ["wok", "wokpan", "kawali", "kaldero", "casserole", "steamer", "cookware", "pan", "pot", "pressure cooker"],
      "questionsToAsk": [
        "Pang-bahay po ba ito o pang-negosyo / handaan?",
        "Ilan po kayo sa bahay (para sakto ang cm size)?",
        "Gas stove, electric, o induction po ang gamit ninyo?"
      ],
      "matchingTips": "Match cm size to household/negosyo (28-34cm daily home 2-5 pax; 36-43cm big family; 50-60cm handaan/carinderya). Check description for induction compatibility."
    },
    {
      "category": "Food Storage & Rice Barrels",
      "keywords": ["rice barrel", "rice dispenser", "lagayan ng bigas", "container", "food warmer", "organizer", "rack"],
      "questionsToAsk": [
        "Ilang kilo ng bigas / dami ng pagkain po karaniwang iniimbak ninyo?",
        "Masikip po ba ang space sa kusina (para alam kung Slim type ang bagay)?"
      ],
      "matchingTips": "5kg-8kg for small households/condo, 15kg-25kg standard family, 43kg SLIM for tight spaces with big storage, 55kg for big family or eatery."
    },
    {
      "category": "Appliances & Bakeware",
      "keywords": ["blender", "air fryer", "oven", "mixer", "electric", "appliance", "juicer", "grinder"],
      "questionsToAsk": [
        "Pang-personal/home use po ba ito o pang-tindahan / negosyo?",
        "Mas gusto nyo po ba ang COD, cash, o hulugan / lay-away?"
      ],
      "matchingTips": "Highlight capacity/wattage from product description and mention Lay-away (20% DP) when item is mid/premium priced."
    },
    {
      "category": "OFW / Gift & Provincial Buyers",
      "keywords": ["ofw", "padala", "regalo", "gift", "nanay", "mama", "probinsya", "bus", "victory"],
      "questionsToAsk": [
        "Saan po sa Pilipinas ipapadala at para kanino po?",
        "Gusto nyo po bang bayad na pati shipping fee para wala nang babayaran ang tatanggap?"
      ],
      "matchingTips": "Explain COD vs prepaid SF / Bus Shipping clearly; never confuse sender number with receiver number."
    }
  ]'::jsonb,
  example_dialogues_json jsonb NOT NULL DEFAULT '[
    {
      "label": "Specific Item Inquiry (Price First + 1 Probe)",
      "customer": "Magkano po yung Stainless Wokpan ni Ms. D?",
      "idealReply": "Hello po Ma''am! 😊 Yung Premium Stainless Wokpan ni Ms. D (all with takip) ay nag-sstart po sa ₱570 (32cm) hanggang ₱2,xxx depende sa laki. Para po sakto at hindi sayang ang budget, pang-araw-araw na luto sa bahay po ba ito o pang-negosyo, at ilan po kayo sa pamilya?"
    },
    {
      "label": "Open-Ended Need (Probing Before Recommending)",
      "customer": "Ano po magandang set ng kaldero pang-regalo sa nanay ko?",
      "idealReply": "Ang sweet naman po Ma''am! 😊 Para mapili natin yung pinakasulit at magagamit talaga ni Nanay — gas stove po ba o induction ang kalan nila sa bahay, at mga ilang tao po ang pinaglulutuan niya karaniwan?"
    },
    {
      "label": "Tailored Wais Recommendation (2-3 Curated Picks)",
      "customer": "Gas stove lang po, 3 lang sila sa bahay, gusto sana makatipid pero matibay, COD.",
      "idealReply": "Sakto po Ma''am! Dahil 3 lang sila at gas stove, ito po yung 2 pinakasulit na rekomendasyon ko:\n1. Pinakasakto — Vichelena 6pcs Cookware Set (₱1,850 SALE): Makapal ang stainless at sakto sa 3–4 katao, tipid sa space.\n2. Kung mahilig sa sabaw/handaan — Vichelena 8pcs Casserole Set (₱2,350): Mas maraming kaldero sizes.\nPareho pong pwede sa COD! Alin po sa dalawa ang mas type ninyo para ma-assist ko kayo sa pag-order?"
    }
  ]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by_name text
);

INSERT INTO public.chatbot_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.chatbot_topic_rules (
  topic text PRIMARY KEY,
  label text NOT NULL,
  description text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  mode text NOT NULL DEFAULT 'draft_only' CHECK (mode IN ('draft_only', 'auto_send')),
  min_confidence numeric(3,2) NOT NULL DEFAULT 0.80,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by_name text
);

INSERT INTO public.chatbot_topic_rules (topic, label, description, enabled, mode, min_confidence) VALUES
  ('buying_consultation', 'Buying Assistant & Probing', 'Asks 1-2 smart wais questions and gives tailored 2-3 item recommendations.', true, 'draft_only', 0.80),
  ('product_inquiry', 'Product Price, Specs & Photo Search', 'Answers prices, variants, specs, and visual photo matches using lean stock + Out at Supplier flags.', true, 'draft_only', 0.82),
  ('faq_policy', 'Store FAQs & Policies', 'Answers COD, Lay-away/Hulugan, GCash numbers, and SPX/Bus shipping rules from verified FAQs.', true, 'draft_only', 0.85),
  ('order_status', 'Order Status & Tracking', 'Looks up linked customer order status, balance due, and courier tracking number.', true, 'draft_only', 0.88),
  ('order_intake', 'Guided Order Intake', 'Collects variant, qty, payment type, and delivery details (incl. Meta ready_to_buy) into a 1-click Draft Order.', true, 'draft_only', 0.85),
  ('general_greeting', 'Greetings & Warm Welcome', 'Friendly Wais na Nanay greeting and gentle prompt to understand what the buyer needs.', true, 'draft_only', 0.85)
ON CONFLICT (topic) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.chatbot_sessions (
  psid text PRIMARY KEY,
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  meta_thread_state text NOT NULL DEFAULT 'idle',
  last_transfer_at timestamptz,
  last_transfer_reason text,
  assigned_agent_name text,
  bot_paused boolean NOT NULL DEFAULT false,
  paused_until timestamptz,
  paused_reason text,
  buyer_needs_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  order_draft_json jsonb,
  last_customer_msg_at timestamptz,
  last_bot_draft_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.chatbot_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  psid text NOT NULL,
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name text,
  source_log_ids uuid[] NOT NULL DEFAULT '{}',
  meta_transfer_reason text,
  assigned_agent_name text,
  customer_message_excerpt text NOT NULL,
  attachment_url text,
  topic text NOT NULL,
  confidence numeric(3,2) NOT NULL DEFAULT 0.50,
  should_escalate boolean NOT NULL DEFAULT false,
  escalation_reason text,
  ai_reasoning text,
  draft_reply text NOT NULL,
  matched_products_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  matched_faqs_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  recommended_picks_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  buyer_needs_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  order_draft_json jsonb,
  created_order_id uuid,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'copied', 'sent_manual', 'auto_sent', 'escalated', 'dismissed')),
  actual_staff_reply text,
  actual_staff_reply_at timestamptz,
  verdict text CHECK (verdict IN ('good', 'edited', 'wrong')),
  edited_reply text,
  review_note text,
  reviewed_by_name text,
  reviewed_at timestamptz,
  delivery_error text,
  fb_mid text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chatbot_replies_psid_created
  ON public.chatbot_replies (psid, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_chatbot_replies_status_created
  ON public.chatbot_replies (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_chatbot_replies_topic_verdict
  ON public.chatbot_replies (topic, verdict);

ALTER TABLE public.conversation_logs
  ADD COLUMN IF NOT EXISTS chatbot_processed_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_conv_logs_chatbot_unprocessed
  ON public.conversation_logs (customer_psid, created_at)
  WHERE chatbot_processed_at IS NULL;

-- Security: RLS enabled, zero anon/PUBLIC access (authenticated staff + service_role only)
ALTER TABLE public.chatbot_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chatbot_topic_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chatbot_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chatbot_replies ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.chatbot_settings,
  public.chatbot_topic_rules,
  public.chatbot_sessions,
  public.chatbot_replies
FROM anon, PUBLIC;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.chatbot_settings,
  public.chatbot_topic_rules,
  public.chatbot_sessions,
  public.chatbot_replies
TO authenticated, service_role;

DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['chatbot_settings', 'chatbot_topic_rules', 'chatbot_sessions', 'chatbot_replies']
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = tbl AND policyname = 'Authenticated staff access ' || tbl
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (true) WITH CHECK (true)',
        'Authenticated staff access ' || tbl,
        tbl
      );
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
