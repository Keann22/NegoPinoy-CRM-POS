-- ============================================================================
-- NegoPinoy CRM POS — Portfolio Demo Schema Export
-- Generated from system catalogs only (zero user rows / zero PII).
-- Run in your SEPARATE Free Demo Supabase project SQL Editor.
-- ============================================================================

SET statement_timeout = 0;
SET lock_timeout = 0;
SET check_function_bodies = false;

-- 1. Extensions
CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "extensions";
CREATE EXTENSION IF NOT EXISTS "pg_trgm" WITH SCHEMA "public";
CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";
CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions";
CREATE EXTENSION IF NOT EXISTS "vector" WITH SCHEMA "public";

-- 2. Standalone Sequences
CREATE SEQUENCE IF NOT EXISTS public."barangays_id_seq" AS integer INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS public."categories_id_seq" AS integer INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS public."cities_id_seq" AS integer INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS public."provinces_id_seq" AS integer INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS public."regions_id_seq" AS integer INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 NO CYCLE;
CREATE SEQUENCE IF NOT EXISTS public."shelf_stock_errors_id_seq" AS bigint INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 NO CYCLE;

-- 3. Tables (124)
CREATE TABLE IF NOT EXISTS public."_bak_danish_orderitems_20260806" (
  "order_item_id" uuid,
  "order_id" uuid,
  "product_id" uuid,
  "quantity" integer,
  "backed_up_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."_bak_danish_poi_20260806" (
  "poi_id" uuid,
  "po_id" uuid,
  "product_id" uuid,
  "expected_qty" numeric,
  "status" text,
  "backed_up_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."_bak_danish_products_20260806" (
  "id" uuid,
  "name" text,
  "stock_level" integer,
  "parent_id" uuid,
  "backed_up_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."_bak_oil_drainer_invmovements_20260902" (
  "id" uuid,
  "product_id" uuid,
  "quantity_change" integer,
  "movement_type" text,
  "timestamp" timestamp with time zone,
  "reason" text,
  "supplier_name" text,
  "unit_cost" numeric
);

CREATE TABLE IF NOT EXISTS public."_bak_oil_drainer_orderitems_20260902" (
  "id" uuid,
  "order_id" uuid,
  "product_name" text,
  "quantity" integer,
  "unit_price" numeric,
  "product_id" uuid,
  "cost_price_at_sale" numeric,
  "selling_price_at_sale" numeric,
  "discount" numeric,
  "is_packed" boolean
);

CREATE TABLE IF NOT EXISTS public."_bak_oil_drainer_poi_20260902" (
  "id" uuid,
  "po_id" uuid,
  "product_id" uuid,
  "supplier_id" uuid,
  "expected_qty" numeric,
  "received_qty" numeric,
  "unit_cost" numeric,
  "status" text,
  "created_at" timestamp with time zone,
  "requested_by_name" text,
  "manual_qty" integer
);

CREATE TABLE IF NOT EXISTS public."_bak_oil_drainer_products_20260902" (
  "id" uuid,
  "name" text,
  "category" text,
  "price" text,
  "description" text,
  "link" text,
  "search_vector" tsvector,
  "sku" text,
  "stock_level" integer,
  "is_induction_ready" boolean,
  "images" text[],
  "selling_price" numeric(10,2),
  "initial_unit_cost" numeric(10,2),
  "supplier_id" uuid,
  "supplier_pricing" jsonb,
  "shelf_location" text,
  "parent_id" uuid,
  "variant_name" text,
  "installment_price" numeric(10,2),
  "assembly_recipe" jsonb,
  "acknowledged_oos" boolean,
  "is_on_sale" boolean,
  "sale_price" numeric
);

CREATE TABLE IF NOT EXISTS public."_bak_spoon_draft_20260806" (
  "id" uuid,
  "po_id" uuid,
  "product_id" uuid,
  "supplier_id" uuid,
  "expected_qty" numeric,
  "received_qty" numeric,
  "unit_cost" numeric,
  "status" text,
  "created_at" timestamp with time zone,
  "requested_by_name" text
);

CREATE TABLE IF NOT EXISTS public."_bak_spoon_draft_sources_20260806" (
  "id" uuid,
  "purchase_order_item_id" uuid,
  "order_id" uuid,
  "quantity" integer,
  "created_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."agent_daily_logs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL,
  "log_date" date NOT NULL,
  "task_type" text NOT NULL,
  "proof_image_url" text,
  "image_hash" text,
  "notes" text,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "ai_feedback" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."audit_logs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "table_name" text NOT NULL,
  "record_id" text NOT NULL,
  "user_id" text,
  "user_email" text,
  "action" text NOT NULL,
  "old_values" jsonb,
  "new_values" jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public."barangays" (
  "id" integer DEFAULT nextval('barangays_id_seq'::regclass) NOT NULL,
  "city_id" integer,
  "name" character varying(255) NOT NULL,
  "slug" character varying(255) NOT NULL
);

CREATE TABLE IF NOT EXISTS public."bus_ship_requests" (
  "order_id" uuid NOT NULL,
  "customer_id" uuid,
  "bus_company" text NOT NULL,
  "destination" text NOT NULL,
  "note" text,
  "requested_by_name" text,
  "requested_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."bus_shipment_orders" (
  "shipment_id" uuid NOT NULL,
  "order_id" uuid NOT NULL,
  "fee_share" numeric DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS public."bus_shipments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "bus_company" text NOT NULL,
  "destination" text NOT NULL,
  "fee" numeric NOT NULL,
  "weight_kg" numeric,
  "declared_value" numeric,
  "box_count" integer,
  "receipt_url" text,
  "free_shipping" boolean DEFAULT false NOT NULL,
  "customer_id" uuid,
  "sales_person_name" text,
  "advance_sf" numeric DEFAULT 0 NOT NULL,
  "credit_used" numeric DEFAULT 0 NOT NULL,
  "sf_owed" numeric DEFAULT 0 NOT NULL,
  "sf_extra" numeric DEFAULT 0 NOT NULL,
  "balance_after" numeric,
  "settled_at" timestamp with time zone,
  "settled_by_name" text,
  "settle_note" text,
  "ask_again_at" timestamp with time zone,
  "expense_id" uuid,
  "recorded_by_name" text,
  "shipped_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "customer_pays_on_pickup" boolean DEFAULT false NOT NULL
);

CREATE TABLE IF NOT EXISTS public."categories" (
  "id" integer DEFAULT nextval('categories_id_seq'::regclass) NOT NULL,
  "name" character varying(100) NOT NULL,
  "slug" character varying(100) NOT NULL,
  "description" text
);

CREATE TABLE IF NOT EXISTS public."chat_followups" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_psid" text NOT NULL,
  "customer_name" text,
  "stage" smallint NOT NULL,
  "customer_last_at" timestamp with time zone NOT NULL,
  "window_closes_at" timestamp with time zone NOT NULL,
  "due_at" timestamp with time zone NOT NULL,
  "meta_agent_name" text,
  "assigned_user_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
  "reason" text,
  "customer_said" text DEFAULT ''::text NOT NULL,
  "draft" text DEFAULT ''::text NOT NULL,
  "status" text DEFAULT 'open'::text NOT NULL,
  "answered_by" uuid,
  "answered_by_name" text,
  "answered_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "recommended_product_id" uuid,
  "recommended_product_name" text,
  "recommended_product_price" numeric,
  "recommended_image_url" text,
  "recommendation_angle" text,
  "sent_via" text,
  "sent_at" timestamp with time zone,
  "pancake_message_id" text,
  "photo_sent" boolean DEFAULT false NOT NULL,
  "replied_at" timestamp with time zone,
  "delivery_error" text,
  "sending_started_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."chat_handover_watch" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "psid" text NOT NULL,
  "customer_id" uuid,
  "customer_name" text,
  "transfer_at" timestamp with time zone NOT NULL,
  "transfer_reason" text,
  "assigned_agent_id" uuid,
  "assigned_agent_name" text,
  "first_human_reply_at" timestamp with time zone,
  "order_id" uuid,
  "owner_alerted_at" timestamp with time zone,
  "agent_alerted_at" timestamp with time zone,
  "status" text DEFAULT 'watching'::text NOT NULL,
  "dry_run" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "source" text DEFAULT 'meta_ai'::text NOT NULL,
  "escalation_reason" text
);

CREATE TABLE IF NOT EXISTS public."chat_match_dismissals" (
  "psid" text NOT NULL,
  "customer_id" uuid NOT NULL,
  "dismissed_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."chatbot_past_answers" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_psid" text NOT NULL,
  "question" text NOT NULL,
  "answer" text NOT NULL,
  "asked_at" timestamp with time zone NOT NULL,
  "answered_at" timestamp with time zone NOT NULL,
  "reply_minutes" integer,
  "answer_uses" integer DEFAULT 1 NOT NULL,
  "answer_hash" text NOT NULL,
  "pair_hash" text NOT NULL,
  "embedding" halfvec(768),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."chatbot_replies" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "psid" text NOT NULL,
  "customer_id" uuid,
  "customer_name" text,
  "source_log_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
  "meta_transfer_reason" text,
  "assigned_agent_name" text,
  "customer_message_excerpt" text NOT NULL,
  "attachment_url" text,
  "topic" text NOT NULL,
  "confidence" numeric(3,2) DEFAULT 0.50 NOT NULL,
  "should_escalate" boolean DEFAULT false NOT NULL,
  "escalation_reason" text,
  "ai_reasoning" text,
  "draft_reply" text NOT NULL,
  "matched_products_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "matched_faqs_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "recommended_picks_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "buyer_needs_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "order_draft_json" jsonb,
  "created_order_id" uuid,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "actual_staff_reply" text,
  "actual_staff_reply_at" timestamp with time zone,
  "verdict" text,
  "edited_reply" text,
  "review_note" text,
  "reviewed_by_name" text,
  "reviewed_at" timestamp with time zone,
  "delivery_error" text,
  "fb_mid" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "handoff_sent_at" timestamp with time zone,
  "handoff_meta" jsonb
);

CREATE TABLE IF NOT EXISTS public."chatbot_sessions" (
  "psid" text NOT NULL,
  "customer_id" uuid,
  "meta_thread_state" text DEFAULT 'idle'::text NOT NULL,
  "last_transfer_at" timestamp with time zone,
  "last_transfer_reason" text,
  "assigned_agent_name" text,
  "bot_paused" boolean DEFAULT false NOT NULL,
  "paused_until" timestamp with time zone,
  "paused_reason" text,
  "buyer_needs_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "order_draft_json" jsonb,
  "last_customer_msg_at" timestamp with time zone,
  "last_bot_draft_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."chatbot_settings" (
  "id" integer DEFAULT 1 NOT NULL,
  "auto_send_enabled" boolean DEFAULT false NOT NULL,
  "shadow_scan_enabled" boolean DEFAULT false NOT NULL,
  "only_after_meta_transfer" boolean DEFAULT true NOT NULL,
  "quiet_window_seconds" integer DEFAULT 30 NOT NULL,
  "human_pause_hours" integer DEFAULT 12 NOT NULL,
  "max_daily_ai_calls" integer DEFAULT 300 NOT NULL,
  "last_auto_scan_at" timestamp with time zone,
  "preorder_lead_time_note" text DEFAULT 'Available po! Usually 2-3 days processing bago ma-ship.'::text NOT NULL,
  "store_policy_prompt" text DEFAULT '- Store Name: NegosyantengPinoy.Ph (Philippine cookware, kitchenware & home appliances on Facebook Messenger).
- Payment options:
  1. Cash on Delivery (COD) nationwide via SPX Express (no open-parcel policy before payment).
  2. Lay-away / Hulugan: 20% down payment to reserve, flexible installment payments anytime; items ship once fully paid.
  3. Installment plan (for eligible items; requires valid ID, contact details, and 2 character references).
  4. Official GCash numbers ONLY: 0917 000 0001 (Demo Owner) and 0917 000 0002 (Demo Cashier). Never share any other number.
- Shipping:
  - SPX Express: Metro Manila ~2-3 days, Provincial ~4-7 days (SF collected by rider unless prepaid).
  - Bus Shipping (Victory Liner, Five Star, Partas, Florida, etc.): for bulky/rush provincial orders; must be paid first before shipping (no COD on bus); shipping fee is paid at the terminal and settled via GCash/store credit.
- Returns: No walk-in returns; any damage report requires photo/video proof for owner review.'::text NOT NULL,
  "persona_name" text DEFAULT 'Negosyanteng Pinoy'::text NOT NULL,
  "default_honorific" text DEFAULT 'Ma''am/Sir'::text NOT NULL,
  "persona_voice_prompt" text DEFAULT 'Ikaw ang buying assistant ng Negosyanteng Pinoy na may "Wais na Nanay" na boses at mindset:
- Warm, magalang ("po"), maalaga, praktikal, at mapagkakatiwalaan — parang matalinong nanay/kumare na gustong makatipid at makabili ng sulit at matibay na gamit ang kausap.
- Core philosophy: "Sulit, matibay, at sakto sa kailangan — hindi sayang ang pera."
- Honest advisor: kung mas bagay o mas tipid ang isang option, sabihin nang tapat. Huwag ipilit ang mahal kung hindi kailangan. Kung wala tayong eksaktong bagay sa hanap nila, sabihin nang maayos.
- Mobile-friendly: maikli, malinaw (2-5 lines), madaling basahin sa Messenger. Max 1-2 probing questions per reply para hindi nakakapagod sagutin.
- Never invent prices, sizes, specs, tracking numbers, or stock claims. Never mention suppliers, Divisoria, Shopee, Pinduoduo, or cost prices.'::text NOT NULL,
  "probing_style" text DEFAULT 'smart_hybrid'::text NOT NULL,
  "max_questions_per_turn" integer DEFAULT 2 NOT NULL,
  "probing_playbooks_json" jsonb DEFAULT '[{"category": "Cookware (Woks, Kaldero, Steamers, Pressure Cookers)", "keywords": ["wok", "wokpan", "kawali", "kaldero", "casserole", "steamer", "cookware", "pan", "pot", "pressure cooker"], "matchingTips": "Match cm size to household/negosyo (28-34cm daily home 2-5 pax; 36-43cm big family; 50-60cm handaan/carinderya). Check description for induction compatibility.", "questionsToAsk": ["Pang-bahay po ba ito o pang-negosyo / handaan?", "Ilan po kayo sa bahay (para sakto ang cm size)?", "Gas stove, electric, o induction po ang gamit ninyo?"]}, {"category": "Food Storage & Rice Barrels", "keywords": ["rice barrel", "rice dispenser", "lagayan ng bigas", "container", "food warmer", "organizer", "rack"], "matchingTips": "5kg-8kg for small households/condo, 15kg-25kg standard family, 43kg SLIM for tight spaces with big storage, 55kg for big family or eatery.", "questionsToAsk": ["Ilang kilo ng bigas / dami ng pagkain po karaniwang iniimbak ninyo?", "Masikip po ba ang space sa kusina (para alam kung Slim type ang bagay)?"]}, {"category": "Appliances & Bakeware", "keywords": ["blender", "air fryer", "oven", "mixer", "electric", "appliance", "juicer", "grinder"], "matchingTips": "Highlight capacity/wattage from product description and mention Lay-away (20% DP) when item is mid/premium priced.", "questionsToAsk": ["Pang-personal/home use po ba ito o pang-tindahan / negosyo?", "Mas gusto nyo po ba ang COD, cash, o hulugan / lay-away?"]}, {"category": "OFW / Gift & Provincial Buyers", "keywords": ["ofw", "padala", "regalo", "gift", "nanay", "mama", "probinsya", "bus", "victory"], "matchingTips": "Explain COD vs prepaid SF / Bus Shipping clearly; never confuse sender number with receiver number.", "questionsToAsk": ["Saan po sa Pilipinas ipapadala at para kanino po?", "Gusto nyo po bang bayad na pati shipping fee para wala nang babayaran ang tatanggap?"]}]'::jsonb NOT NULL,
  "example_dialogues_json" jsonb DEFAULT '[{"label": "Specific Item Inquiry (Price First + 1 Probe)", "customer": "Magkano po yung Stainless Wokpan ni Ms. D?", "idealReply": "Hello po Ma''am! 😊 Yung Premium Stainless Wokpan ni Ms. D (all with takip) ay nag-sstart po sa ₱570 (32cm) hanggang ₱2,xxx depende sa laki. Para po sakto at hindi sayang ang budget, pang-araw-araw na luto sa bahay po ba ito o pang-negosyo, at ilan po kayo sa pamilya?"}, {"label": "Open-Ended Need (Probing Before Recommending)", "customer": "Ano po magandang set ng kaldero pang-regalo sa nanay ko?", "idealReply": "Ang sweet naman po Ma''am! 😊 Para mapili natin yung pinakasulit at magagamit talaga ni Nanay — gas stove po ba o induction ang kalan nila sa bahay, at mga ilang tao po ang pinaglulutuan niya karaniwan?"}, {"label": "Tailored Wais Recommendation (2-3 Curated Picks)", "customer": "Gas stove lang po, 3 lang sila sa bahay, gusto sana makatipid pero matibay, COD.", "idealReply": "Sakto po Ma''am! Dahil 3 lang sila at gas stove, ito po yung 2 pinakasulit na rekomendasyon ko:\n1. Pinakasakto — Vichelena 6pcs Cookware Set (₱1,850 SALE): Makapal ang stainless at sakto sa 3–4 katao, tipid sa space.\n2. Kung mahilig sa sabaw/handaan — Vichelena 8pcs Casserole Set (₱2,350): Mas maraming kaldero sizes.\nPareho pong pwede sa COD! Alin po sa dalawa ang mas type ninyo para ma-assist ko kayo sa pag-order?"}]'::jsonb NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by_name" text,
  "last_followup_scan_at" timestamp with time zone,
  "last_handover_watch_scan_at" timestamp with time zone,
  "handover_watch_popups_enabled" boolean DEFAULT false NOT NULL,
  "scan_lease_until" timestamp with time zone,
  "escalation_handoff_send_enabled" boolean DEFAULT true NOT NULL,
  "escalation_handoff_message" text DEFAULT 'Hello po! Sandali lang po, ipinasa ko na po ang inyong tanong sa aming sales team para masagot kayo nang tama at kumpleto. Salamat po sa pasensya!'::text NOT NULL,
  "escalation_telegram_enabled" boolean DEFAULT false NOT NULL,
  "escalate_draft_only_topics" boolean DEFAULT true NOT NULL,
  "comment_ai_enabled" boolean DEFAULT true NOT NULL,
  "comment_auto_reply_public" boolean DEFAULT false NOT NULL,
  "comment_auto_send_pm" boolean DEFAULT false NOT NULL,
  "comment_min_confidence" numeric(4,3) DEFAULT 0.80 NOT NULL,
  "followup_auto_send_enabled" boolean DEFAULT false NOT NULL,
  "followup_stage3_enabled" boolean DEFAULT true NOT NULL,
  "followup_include_product_photo" boolean DEFAULT true NOT NULL,
  "shop_links_enabled" boolean DEFAULT true NOT NULL,
  "shop_auto_create_suki_cod" boolean DEFAULT false NOT NULL,
  "shop_base_url" text
);

CREATE TABLE IF NOT EXISTS public."chatbot_topic_rules" (
  "topic" text NOT NULL,
  "label" text NOT NULL,
  "description" text NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "mode" text DEFAULT 'draft_only'::text NOT NULL,
  "min_confidence" numeric(3,2) DEFAULT 0.80 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by_name" text
);

CREATE TABLE IF NOT EXISTS public."cities" (
  "id" integer DEFAULT nextval('cities_id_seq'::regclass) NOT NULL,
  "province_id" integer,
  "name" character varying(255) NOT NULL,
  "slug" character varying(255) NOT NULL
);

CREATE TABLE IF NOT EXISTS public."conversation_logs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_psid" text,
  "customer_name" text,
  "message_text" text,
  "sender_type" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "metadata" jsonb,
  "ai_analyzed_at" timestamp with time zone,
  "ai_scan_attempts" smallint DEFAULT 0 NOT NULL,
  "chatbot_processed_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."customer_assignment_logs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_id" uuid NOT NULL,
  "from_agent_id" uuid,
  "from_agent_name" text,
  "to_agent_id" uuid,
  "to_agent_name" text,
  "source" text NOT NULL,
  "reason" text,
  "changed_by_id" uuid,
  "changed_by_name" text,
  "transferred_open_orders" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."customer_carryovers" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_id" uuid NOT NULL,
  "product_id" uuid NOT NULL,
  "product_name" text NOT NULL,
  "qty" integer NOT NULL,
  "unit_price" numeric DEFAULT 0 NOT NULL,
  "unit_cost" numeric DEFAULT 0 NOT NULL,
  "from_order_id" uuid,
  "note" text,
  "status" text DEFAULT 'open'::text NOT NULL,
  "added_to_order_id" uuid,
  "created_by_id" uuid,
  "created_by_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "closed_by_name" text,
  "closed_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."customer_email_logs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_id" uuid,
  "recipient_email" text NOT NULL,
  "recipient_name" text,
  "subject" text NOT NULL,
  "body" text NOT NULL,
  "status" text DEFAULT 'sent'::text NOT NULL,
  "mode" text DEFAULT 'resend'::text NOT NULL,
  "sent_by" text,
  "error_message" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "direction" text DEFAULT 'outbound'::text NOT NULL,
  "message_id" text,
  "in_reply_to" text,
  "thread_id" uuid
);

CREATE TABLE IF NOT EXISTS public."customer_merges" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "psid" text NOT NULL,
  "target_customer_id" uuid NOT NULL,
  "source_customer_id" uuid,
  "method" text DEFAULT 'manual'::text NOT NULL,
  "merged_accounts" boolean DEFAULT false NOT NULL,
  "target_before" jsonb,
  "source_before" jsonb,
  "moved" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "linked_by" uuid,
  "undone_at" timestamp with time zone,
  "undone_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."customer_profiles" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_id" uuid NOT NULL,
  "psid" text,
  "persona_type" text DEFAULT 'other'::text NOT NULL,
  "persona_label" text NOT NULL,
  "summary" text NOT NULL,
  "confidence" numeric(4,3) DEFAULT 0.5 NOT NULL,
  "interests" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "unbought_inquiries" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "life_clues" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "objections_and_pain_points" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "buying_style" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "sales_tips" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "next_action_type" text DEFAULT 'check_in'::text NOT NULL,
  "recommended_items" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "draft_message" text,
  "metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "source_order_count" integer DEFAULT 0 NOT NULL,
  "source_message_count" integer DEFAULT 0 NOT NULL,
  "last_message_at" timestamp with time zone,
  "model_used" text,
  "staff_verdict" text,
  "staff_correction_note" text,
  "staff_verified_by" text,
  "staff_verified_at" timestamp with time zone,
  "generated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "needs_refresh" boolean DEFAULT false NOT NULL,
  "needs_refresh_reason" text,
  "needs_refresh_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."customer_return_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "return_id" uuid NOT NULL,
  "event" text NOT NULL,
  "note" text,
  "actor_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."customer_return_items" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "return_id" uuid NOT NULL,
  "order_item_id" uuid,
  "product_id" uuid,
  "product_name" text,
  "qty" integer NOT NULL,
  "good_qty" integer DEFAULT 0 NOT NULL,
  "damaged_qty" integer DEFAULT 0 NOT NULL,
  "damaged_action" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "part_description" text,
  "parent_product_id" uuid,
  "parent_product_name" text,
  "swapped_from_shelf_qty" integer DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS public."customer_returns" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "case_no" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "order_id" uuid NOT NULL,
  "source" text NOT NULL,
  "reason" text NOT NULL,
  "notes" text,
  "photo_urls" text[] DEFAULT '{}'::text[] NOT NULL,
  "status" text DEFAULT 'open'::text NOT NULL,
  "opened_by_name" text,
  "outcome" text,
  "ask_back" boolean DEFAULT false NOT NULL,
  "replacement_timing" text,
  "amount" numeric DEFAULT 0 NOT NULL,
  "courier_claim" boolean DEFAULT false NOT NULL,
  "decision_note" text,
  "decided_at" timestamp with time zone,
  "decided_by_name" text,
  "arrived_at" timestamp with time zone,
  "arrived_by_name" text,
  "checked_at" timestamp with time zone,
  "checked_by_name" text,
  "restocked_at" timestamp with time zone,
  "outcome_done_at" timestamp with time zone,
  "outcome_done_by_name" text,
  "outcome_done_note" text,
  "closed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "shipping_payer" text,
  "replacement_order_id" uuid,
  "refund_expense_id" uuid,
  "refund_method" text,
  "refund_reference" text,
  "credit_given" numeric DEFAULT 0 NOT NULL,
  "waiting_customer_at" timestamp with time zone,
  "waiting_customer_by_name" text,
  "ask_again_at" timestamp with time zone,
  "partial" boolean DEFAULT false NOT NULL,
  "box_names" text,
  "hold_until" date,
  "hold_note" text,
  "hold_by_name" text,
  "hold_set_at" timestamp with time zone,
  "hold_reminded_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."customer_sms_messages" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_id" uuid,
  "order_id" uuid,
  "phone_e164" text NOT NULL,
  "recipient_name" text,
  "direction" text NOT NULL,
  "category" text DEFAULT 'manual'::text NOT NULL,
  "campaign_name" text,
  "body" text NOT NULL,
  "segment_count" integer DEFAULT 1 NOT NULL,
  "status" text DEFAULT 'queued'::text NOT NULL,
  "provider" text DEFAULT 'smsgate'::text NOT NULL,
  "provider_message_id" text,
  "provider_event_id" text,
  "sim_number" integer,
  "error_message" text,
  "sent_by_id" uuid,
  "sent_by_name" text,
  "is_read" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "delivered_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."customers" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "psid" text,
  "full_name" text,
  "suki_tier" text DEFAULT 'Newbie'::text,
  "total_lifetime_spend" numeric DEFAULT 0,
  "created_at" timestamp with time zone DEFAULT now(),
  "preferred_honorific" text,
  "mobile_number" text,
  "location_city" text,
  "location_barangay" text,
  "birthday_month" integer,
  "birthday_day" integer,
  "preferred_payment" text,
  "legacy_spend" numeric DEFAULT 0,
  "ai_summary_notes" text,
  "stove_type" text,
  "family_size" text,
  "specialty_cuisine" text,
  "pain_points" jsonb,
  "total_unanswered_inquiries" integer DEFAULT 0,
  "testimonials" text,
  "email" text,
  "address_line" text,
  "store_credit" numeric DEFAULT 0,
  "facebook_profile_link" text,
  "region" text,
  "province" text,
  "city" text,
  "barangay" text,
  "postal_code" text,
  "street_address" text,
  "secondary_address" jsonb,
  "secondary_name" text,
  "secondary_phone" text,
  "assigned_agent_id" uuid,
  "assigned_agent_name" text,
  "assigned_source" text,
  "assigned_at" timestamp with time zone,
  "assigned_by_name" text,
  "sms_opted_out" boolean DEFAULT false NOT NULL,
  "sms_opted_out_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."documents" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "content" text,
  "metadata" jsonb,
  "embedding" vector(3072)
);

CREATE TABLE IF NOT EXISTS public."expenses" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "expense_date" timestamp with time zone,
  "amount" numeric,
  "category" text,
  "description" text,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public."food_spots" (
  "id" uuid DEFAULT uuid_generate_v4() NOT NULL,
  "barangay_id" integer,
  "category_id" integer,
  "name" character varying(255) NOT NULL,
  "slug" character varying(255) NOT NULL,
  "description" text,
  "exact_address" character varying(500),
  "latitude" numeric(10,8),
  "longitude" numeric(11,8),
  "cover_image_url" text DEFAULT 'https://via.placeholder.com/800x600.png?text=No+Photo+Available'::text,
  "google_maps_url" text,
  "operating_hours" jsonb,
  "is_verified" boolean DEFAULT false,
  "created_at" timestamp with time zone DEFAULT timezone('utc'::text, now()),
  "updated_at" timestamp with time zone DEFAULT timezone('utc'::text, now())
);

CREATE TABLE IF NOT EXISTS public."gold_standard_knowledge" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "question" text,
  "answer" text,
  "content" text,
  "metadata" jsonb,
  "is_verified" boolean DEFAULT false,
  "embedding" vector(3072)
);

CREATE TABLE IF NOT EXISTS public."groupbuy_batches" (
  "id" text NOT NULL,
  "title" text NOT NULL,
  "cutoff_time" timestamp with time zone NOT NULL,
  "delivery_date" text NOT NULL,
  "is_open" boolean DEFAULT true,
  "announcement" text
);

CREATE TABLE IF NOT EXISTS public."groupbuy_leaders" (
  "id" text NOT NULL,
  "name" text NOT NULL,
  "hub_name" text NOT NULL,
  "barangay" text NOT NULL,
  "mobile_number" text NOT NULL,
  "address" text NOT NULL,
  "active" boolean DEFAULT true
);

CREATE TABLE IF NOT EXISTS public."groupbuy_orders" (
  "id" text NOT NULL,
  "batch_id" text,
  "customer_name" text NOT NULL,
  "mobile_number" text NOT NULL,
  "fulfillment_type" text NOT NULL,
  "leader_id" text,
  "delivery_address" text NOT NULL,
  "barangay" text NOT NULL,
  "payment_method" text NOT NULL,
  "payment_status" text DEFAULT 'pending'::text NOT NULL,
  "payment_reference" text,
  "order_status" text DEFAULT 'submitted'::text NOT NULL,
  "items" jsonb NOT NULL,
  "subtotal" numeric NOT NULL,
  "delivery_fee" numeric DEFAULT 0,
  "total_amount" numeric NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public."groupbuy_products" (
  "id" text NOT NULL,
  "name" text NOT NULL,
  "local_name" text NOT NULL,
  "category" text NOT NULL,
  "price_per_kg" numeric NOT NULL,
  "wholesale_cost_per_kg" numeric NOT NULL,
  "wholesale_unit" text NOT NULL,
  "wholesale_unit_kg" numeric NOT NULL,
  "image" text NOT NULL,
  "description" text,
  "unit_step_kg" numeric DEFAULT 0.5,
  "target_group_kg" numeric NOT NULL,
  "current_group_kg" numeric DEFAULT 0,
  "bulk_discount_price_per_kg" numeric
);

CREATE TABLE IF NOT EXISTS public."inbound_packages" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "ph_tracking_no" text NOT NULL,
  "courier" text DEFAULT 'J&T Express'::text NOT NULL,
  "status" text DEFAULT 'in_transit'::text NOT NULL,
  "warehouse_id" uuid,
  "outer_photo_path" text,
  "delivered_at" timestamp with time zone,
  "unboxed_by_id" uuid,
  "unboxed_by_name" text,
  "unboxed_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "handoff_status" text DEFAULT 'none'::text NOT NULL,
  "transferred_to_3c_at" timestamp with time zone,
  "transferred_to_3c_by_name" text,
  "stock_transfer_id" uuid,
  "platform" text DEFAULT 'Pinduoduo'::text NOT NULL
);

CREATE TABLE IF NOT EXISTS public."inbound_parcel_items" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "parcel_id" uuid NOT NULL,
  "po_item_id" uuid,
  "product_id" uuid NOT NULL,
  "expected_qty" integer DEFAULT 0 NOT NULL,
  "received_qty" integer DEFAULT 0 NOT NULL,
  "damaged_qty" integer DEFAULT 0 NOT NULL,
  "wrong_item_qty" integer DEFAULT 0 NOT NULL,
  "condition" text DEFAULT 'pending'::text NOT NULL,
  "is_split_waiting" boolean DEFAULT false NOT NULL,
  "movement_id" uuid,
  "unbox_photo_paths" text[] DEFAULT '{}'::text[] NOT NULL,
  "notes" text,
  "verified_by_id" uuid,
  "verified_by_name" text,
  "verified_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."inbound_parcels" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "china_tracking_no" text,
  "platform" text DEFAULT 'Pinduoduo'::text NOT NULL,
  "platform_order_no" text,
  "po_id" uuid,
  "supplier_id" uuid,
  "package_id" uuid,
  "status" text DEFAULT 'expected'::text NOT NULL,
  "label_photo_path" text,
  "scanned_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "is_extra_unlinked" boolean DEFAULT false NOT NULL,
  "extra_notes" text
);

CREATE TABLE IF NOT EXISTS public."inventory_guardian_memory" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "product_id" uuid NOT NULL,
  "action_type" text NOT NULL,
  "physical_count" integer,
  "system_stock_before" integer,
  "system_stock_after" integer,
  "discrepancy" integer,
  "active_orders_count" integer,
  "actor_name" text,
  "actor_id" uuid,
  "notes" text,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public."inventory_movements" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "product_id" uuid,
  "quantity_change" integer NOT NULL,
  "movement_type" text NOT NULL,
  "timestamp" timestamp with time zone DEFAULT now(),
  "reason" text,
  "supplier_name" text,
  "unit_cost" numeric,
  "po_item_id" uuid,
  "warehouse_id" uuid,
  "performed_by_id" uuid,
  "performed_by_name" text,
  "corrects_movement_id" uuid
);

CREATE TABLE IF NOT EXISTS public."irregular_count_reviews" (
  "flag_id" text NOT NULL,
  "flag_kind" text NOT NULL,
  "product_id" uuid,
  "flagged_at" timestamp with time zone NOT NULL,
  "outcome" text NOT NULL,
  "reviewed_by_id" uuid,
  "reviewed_by_name" text,
  "reviewed_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."messenger_ad_referrals" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_psid" text NOT NULL,
  "event_kind" text NOT NULL,
  "source" text,
  "referral_type" text,
  "ref" text,
  "ad_id" text,
  "ad_title" text,
  "photo_url" text,
  "video_url" text,
  "post_id" text,
  "ads_product_id" text,
  "raw" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "campaign_name" text,
  "post_caption" text,
  "clicked_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."messenger_ai_action_rules" (
  "action_type" text NOT NULL,
  "label" text NOT NULL,
  "phase" integer DEFAULT 1 NOT NULL,
  "mode" text DEFAULT 'stage_confirm'::text NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "show_sales_popup" boolean DEFAULT false NOT NULL,
  "min_confidence" numeric(4,3) DEFAULT 0.72 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by_name" text,
  "last_auto_scan_at" timestamp with time zone,
  "auto_scan_enabled" boolean DEFAULT false NOT NULL,
  "show_in_sales_tasks" boolean DEFAULT false NOT NULL,
  "sales_visible_since" timestamp with time zone,
  "guard_auto_close" boolean DEFAULT false NOT NULL
);

CREATE TABLE IF NOT EXISTS public."messenger_ai_actions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "psid" text NOT NULL,
  "customer_id" uuid,
  "customer_name" text,
  "order_id" uuid,
  "source_log_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
  "chat_excerpt" text NOT NULL,
  "attachment_url" text,
  "action_type" text NOT NULL,
  "execution_mode" text DEFAULT 'stage_confirm'::text NOT NULL,
  "confidence" numeric(4,3) DEFAULT 0.5 NOT NULL,
  "ambiguous_order" boolean DEFAULT false NOT NULL,
  "ai_reasoning" text NOT NULL,
  "summary_taglish" text NOT NULL,
  "draft_reply" text,
  "before_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "proposed_payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "final_payload" jsonb,
  "open_orders_snapshot" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "status" text DEFAULT 'pending_confirm'::text NOT NULL,
  "assignee_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
  "assignee_name" text,
  "verdict" text,
  "error_category" text,
  "diff_fields" text[],
  "staff_note" text,
  "applied_summary" text,
  "reviewed_by_id" uuid,
  "reviewed_by_name" text,
  "reviewed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "not_mine_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
  "guard_verdict" text,
  "guard_notes" text[] DEFAULT '{}'::text[] NOT NULL,
  "guard_checked_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."messenger_ai_feedback_lessons" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "action_id" uuid,
  "action_type" text NOT NULL,
  "verdict" text NOT NULL,
  "error_category" text,
  "chat_excerpt" text NOT NULL,
  "what_ai_did" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "what_was_right" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "lesson_text" text NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "created_by_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."messenger_chat_phones" (
  "customer_psid" text NOT NULL,
  "norm_phone" text NOT NULL,
  "first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."messenger_link_suggestions" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_id" uuid NOT NULL,
  "psid" text NOT NULL,
  "score" integer NOT NULL,
  "tier" text NOT NULL,
  "signals" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "reviewed_by" uuid,
  "reviewed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."messenger_product_aliases" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "phrase_normalized" text NOT NULL,
  "product_id" uuid NOT NULL,
  "product_name" text NOT NULL,
  "source" text DEFAULT 'staff_correction'::text NOT NULL,
  "hit_count" integer DEFAULT 1 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."messenger_shop_orders" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "order_code" text NOT NULL,
  "idempotency_key" text,
  "psid" text,
  "customer_id" uuid,
  "assigned_agent_id" uuid,
  "assigned_agent_name" text,
  "source_channel" text DEFAULT 'messenger_link'::text NOT NULL,
  "link_sent_by_id" uuid,
  "link_sent_by_name" text,
  "status" text DEFAULT 'pending_confirmation'::text NOT NULL,
  "items_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "payment_type" text NOT NULL,
  "include_insurance" boolean DEFAULT true NOT NULL,
  "subtotal" numeric(12,2) DEFAULT 0 NOT NULL,
  "insurance_fee" numeric(12,2) DEFAULT 0 NOT NULL,
  "estimated_total" numeric(12,2) DEFAULT 0 NOT NULL,
  "receiver_name" text NOT NULL,
  "receiver_phone" text NOT NULL,
  "delivery_address" text NOT NULL,
  "customer_note" text,
  "used_saved_details" boolean DEFAULT false NOT NULL,
  "verification_checks_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "messenger_confirm_status" text DEFAULT 'pending'::text NOT NULL,
  "messenger_confirm_sent_at" timestamp with time zone,
  "messenger_confirm_mid" text,
  "messenger_confirm_error" text,
  "customer_confirmed_at" timestamp with time zone,
  "customer_confirmed_via" text,
  "customer_reply_excerpt" text,
  "converted_order_id" uuid,
  "conversion_mode" text,
  "reviewed_by_id" uuid,
  "reviewed_by_name" text,
  "reviewed_at" timestamp with time zone,
  "cancel_reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."meta_agent_aliases" (
  "meta_name_lower" text NOT NULL,
  "meta_name_display" text NOT NULL,
  "agent_id" uuid NOT NULL,
  "agent_name" text NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."notifications" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "created_at" timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  "sales_person_name" text NOT NULL,
  "title" text NOT NULL,
  "message" text NOT NULL,
  "is_read" boolean DEFAULT false NOT NULL,
  "link" text,
  "source" text
);

CREATE TABLE IF NOT EXISTS public."office_cash_counts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "counted_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expected_balance" numeric(12,2) NOT NULL,
  "actual_balance" numeric(12,2) NOT NULL,
  "variance" numeric(12,2) NOT NULL,
  "notes" text,
  "counted_by" uuid,
  "counted_by_name" text NOT NULL,
  "owner_acknowledged_by" uuid,
  "owner_acknowledged_by_name" text,
  "owner_acknowledged_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."office_cash_ledger" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "entry_date" timestamp with time zone DEFAULT now() NOT NULL,
  "entry_type" text NOT NULL,
  "direction" text NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "category" text,
  "description" text,
  "proof_url" text,
  "payment_id" uuid,
  "order_id" uuid,
  "turnover_id" uuid,
  "expense_id" uuid,
  "owner_expense_status" text,
  "status" text DEFAULT 'confirmed'::text NOT NULL,
  "recorded_by" uuid,
  "recorded_by_name" text NOT NULL,
  "verified_by" uuid,
  "verified_by_name" text,
  "verified_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."office_cash_turnovers" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "destination" text NOT NULL,
  "proof_url" text,
  "notes" text,
  "covered_payment_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
  "status" text DEFAULT 'pending_owner'::text NOT NULL,
  "submitted_by" uuid,
  "submitted_by_name" text NOT NULL,
  "submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
  "confirmed_by" uuid,
  "confirmed_by_name" text,
  "confirmed_at" timestamp with time zone,
  "rejection_reason" text
);

CREATE TABLE IF NOT EXISTS public."order_borrows" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "product_id" uuid NOT NULL,
  "product_name" text NOT NULL,
  "qty" integer NOT NULL,
  "from_order_id" uuid NOT NULL,
  "to_order_id" uuid NOT NULL,
  "from_status" text,
  "note" text,
  "created_by_id" uuid,
  "created_by_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."order_change_alerts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid NOT NULL,
  "changes" jsonb NOT NULL,
  "status_at_change" text,
  "was_printed" boolean DEFAULT false NOT NULL,
  "changed_by" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "handled_at" timestamp with time zone,
  "handled_by" text,
  "handled_how" text
);

CREATE TABLE IF NOT EXISTS public."order_issue_messages" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "issue_id" uuid NOT NULL,
  "message" text NOT NULL,
  "sender_name" text,
  "sender_role" text,
  "created_at" timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  "requires_attention" boolean DEFAULT false,
  "mentions" text[] DEFAULT '{}'::text[]
);

CREATE TABLE IF NOT EXISTS public."order_issues" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid,
  "product_id" uuid,
  "status" text DEFAULT 'open'::text,
  "reported_by_name" text,
  "created_at" timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  "updated_at" timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  "out_of_stock_qty" integer,
  "issue_type" text DEFAULT 'order'::text NOT NULL,
  "po_id" uuid
);

CREATE TABLE IF NOT EXISTS public."order_items" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid,
  "product_name" text,
  "quantity" integer,
  "unit_price" numeric,
  "product_id" uuid,
  "cost_price_at_sale" numeric,
  "selling_price_at_sale" numeric,
  "discount" numeric,
  "is_packed" boolean DEFAULT false NOT NULL,
  "price_type" text,
  "price_override_reason" text,
  "price_override_by" text
);

CREATE TABLE IF NOT EXISTS public."order_logs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid NOT NULL,
  "status" text NOT NULL,
  "user_name" text,
  "created_at" timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  "snapshot_data" jsonb
);

CREATE TABLE IF NOT EXISTS public."order_pick_skips" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid NOT NULL,
  "reason" text NOT NULL,
  "note" text,
  "created_by_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "ask_again_at" timestamp with time zone,
  "resolved_at" timestamp with time zone,
  "resolved_by_name" text,
  "resolution" text,
  "converted_from" text
);

CREATE TABLE IF NOT EXISTS public."order_priority_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "note" text,
  "hold_until" date,
  "created_by_id" uuid,
  "created_by_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "send_date" date,
  "reason_code" text,
  "product_id" uuid
);

CREATE TABLE IF NOT EXISTS public."order_ship_holds" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid NOT NULL,
  "group_id" uuid,
  "kind" text NOT NULL,
  "ship_via" text DEFAULT 'courier'::text NOT NULL,
  "note" text,
  "check_on" date NOT NULL,
  "ask_again_at" timestamp with time zone,
  "created_by_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by_name" text,
  "updated_at" timestamp with time zone,
  "released_at" timestamp with time zone,
  "released_by_name" text,
  "release_reason" text,
  "converted_from" text
);

CREATE TABLE IF NOT EXISTS public."orders" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_id" uuid,
  "status" text,
  "total_amount" numeric,
  "payment_method" text,
  "shipping_fee" numeric,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "installment_months" integer,
  "order_date" timestamp with time zone,
  "subtotal" numeric,
  "total_discount" numeric,
  "balance_due" numeric,
  "sales_person_id" text,
  "platform_fees" numeric,
  "amount_paid" numeric,
  "monthly_payment" numeric DEFAULT 0,
  "sales_person_name" text,
  "completed_at" timestamp with time zone,
  "is_printed" boolean DEFAULT false,
  "next_due_date" timestamp with time zone,
  "insurance_fee" numeric DEFAULT 0,
  "tracking_number" text,
  "package_length" numeric(10,2),
  "package_width" numeric(10,2),
  "package_height" numeric(10,2),
  "package_weight" numeric(10,2),
  "shipping_verified" boolean DEFAULT false,
  "not_for_shipping_reason" text,
  "shipping_payment_type" text,
  "shipping_amount" numeric,
  "shipping_name" text,
  "shipping_phone" text,
  "shipping_address" jsonb,
  "delivery_instructions" text,
  "spx_sync_data" jsonb,
  "boxes_config" jsonb,
  "packed_at" timestamp with time zone,
  "shipped_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."out_of_stock_items" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "report_id" uuid,
  "product_id" uuid,
  "reported_qty" numeric NOT NULL,
  "notes" text,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public."out_of_stock_reports" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "snapshot_time" timestamp with time zone NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "verified_at" timestamp with time zone,
  "notes" text
);

CREATE TABLE IF NOT EXISTS public."owner_alerts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "alert_type" text DEFAULT 'price_not_found'::text NOT NULL,
  "customer_psid" text,
  "original_query" text,
  "status" text DEFAULT 'pending'::text,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public."owner_uploads" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "kind" text NOT NULL,
  "uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
  "uploaded_by_name" text,
  "matched" integer,
  "file_name" text
);

CREATE TABLE IF NOT EXISTS public."pancake_ad_post_cache" (
  "cache_key" text NOT NULL,
  "kind" text NOT NULL,
  "external_id" text NOT NULL,
  "title" text,
  "campaign_name" text,
  "caption" text,
  "image_url" text,
  "permalink_url" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."pancake_post_comments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "pancake_conversation_id" text NOT NULL,
  "pancake_message_id" text NOT NULL,
  "post_id" text NOT NULL,
  "customer_psid" text NOT NULL,
  "customer_name" text,
  "comment_text" text NOT NULL,
  "attachment_url" text,
  "commented_at" timestamp with time zone NOT NULL,
  "is_hidden" boolean DEFAULT false NOT NULL,
  "can_reply_privately" boolean DEFAULT true NOT NULL,
  "post_caption" text,
  "post_image_url" text,
  "post_permalink_url" text,
  "ad_id" text,
  "ad_campaign_name" text,
  "ai_intent" text,
  "ai_confidence" numeric(4,3),
  "ai_reasoning" text,
  "ai_should_escalate" boolean DEFAULT false NOT NULL,
  "ai_should_send_pm" boolean DEFAULT false NOT NULL,
  "ai_public_reply_draft" text,
  "ai_pm_reply_draft" text,
  "ai_generated_at" timestamp with time zone,
  "public_reply_text" text,
  "public_reply_sent_at" timestamp with time zone,
  "public_reply_mid" text,
  "public_reply_sent_by" text,
  "pm_reply_text" text,
  "pm_reply_sent_at" timestamp with time zone,
  "pm_reply_mid" text,
  "pm_reply_sent_by" text,
  "pm_channel" text,
  "status" text DEFAULT 'new'::text NOT NULL,
  "delivery_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."payment_discrepancies" (
  "payment_id" uuid NOT NULL,
  "order_id" uuid NOT NULL,
  "order_short_id" text NOT NULL,
  "sales_person" text DEFAULT ''::text NOT NULL,
  "sales_person_id" uuid,
  "customer_name" text DEFAULT ''::text NOT NULL,
  "recorded_ref" text DEFAULT ''::text NOT NULL,
  "actual_ref" text DEFAULT ''::text NOT NULL,
  "recorded_amount" numeric NOT NULL,
  "gcash_amount" numeric NOT NULL,
  "difference" numeric DEFAULT 0 NOT NULL,
  "payment_date" timestamp with time zone,
  "match_type" text,
  "proof_url" text,
  "notes" text,
  "payment_method" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."payment_discrepancies_removed" (
  "payment_id" uuid NOT NULL,
  "order_id" uuid NOT NULL,
  "order_short_id" text NOT NULL,
  "sales_person" text NOT NULL,
  "sales_person_id" uuid,
  "customer_name" text NOT NULL,
  "recorded_ref" text NOT NULL,
  "actual_ref" text NOT NULL,
  "recorded_amount" numeric NOT NULL,
  "gcash_amount" numeric NOT NULL,
  "difference" numeric NOT NULL,
  "payment_date" timestamp with time zone,
  "match_type" text,
  "proof_url" text,
  "notes" text,
  "payment_method" text,
  "created_at" timestamp with time zone NOT NULL,
  "removed_at" timestamp with time zone DEFAULT now(),
  "removed_reason" text
);

CREATE TABLE IF NOT EXISTS public."payments" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid,
  "amount" numeric,
  "payment_date" timestamp with time zone,
  "payment_method" text,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "proof_url" text,
  "status" text DEFAULT 'Pending'::text,
  "reference_number" text,
  "ocr_amount" numeric,
  "transfer_id" uuid,
  "transfer_amount" numeric,
  "ocr_payment_date" date,
  "ocr_payment_time" text,
  "receiver_check_status" text,
  "receiver_matched_account" text,
  "receiver_detected_value" text,
  "cashier_status" text,
  "cashier_confirmed_by" uuid,
  "cashier_confirmed_by_name" text,
  "cashier_confirmed_at" timestamp with time zone,
  "cash_turnover_id" uuid,
  "fee_type" text,
  "fee_amount" numeric(12,2) DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS public."pdd_box_scan_log" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "package_id" uuid,
  "scanned_code" text,
  "matched_code" text,
  "outcome" text,
  "source" text,
  "staff_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."pdd_dispute_claims" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "order_issue_id" uuid,
  "po_id" uuid,
  "po_item_id" uuid,
  "parcel_id" uuid,
  "parcel_item_id" uuid,
  "package_id" uuid,
  "product_id" uuid,
  "platform_order_no" text,
  "china_tracking_no" text,
  "ph_tracking_no" text,
  "claim_type" text NOT NULL,
  "fault_party" text DEFAULT 'unknown'::text NOT NULL,
  "expected_qty" integer DEFAULT 0 NOT NULL,
  "received_qty" integer DEFAULT 0 NOT NULL,
  "shortage_qty" integer GENERATED ALWAYS AS (GREATEST(0, (expected_qty - received_qty))) STORED,
  "affected_qty" integer DEFAULT 0 NOT NULL,
  "estimated_loss_php" numeric(12,2) DEFAULT 0 NOT NULL,
  "refunded_amount_php" numeric(12,2) DEFAULT 0 NOT NULL,
  "proof_photo_paths" text[] DEFAULT '{}'::text[] NOT NULL,
  "delivered_at" timestamp with time zone,
  "dispute_deadline_at" timestamp with time zone DEFAULT (now() + '7 days'::interval) NOT NULL,
  "status" text DEFAULT 'open'::text NOT NULL,
  "dispute_notes" text,
  "created_by_name" text,
  "resolved_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "platform" text DEFAULT 'Pinduoduo'::text NOT NULL
);

CREATE TABLE IF NOT EXISTS public."pdd_product_links" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "pdd_goods_id" text NOT NULL,
  "pdd_sku_id" text DEFAULT ''::text NOT NULL,
  "pdd_goods_name" text,
  "pdd_spec" text,
  "pdd_thumb_url" text,
  "product_id" uuid NOT NULL,
  "last_unit_price_cny" numeric(12,2),
  "last_unit_price_php" numeric(12,2),
  "last_fx_rate" numeric(10,4),
  "source" text DEFAULT 'auto_from_po'::text NOT NULL,
  "created_by_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "platform" text DEFAULT 'Pinduoduo'::text NOT NULL
);

CREATE TABLE IF NOT EXISTS public."pdd_sync_price_reviews" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "platform_order_no" text NOT NULL,
  "pdd_goods_id" text,
  "pdd_sku_id" text DEFAULT ''::text NOT NULL,
  "pdd_goods_name" text,
  "pdd_spec" text,
  "pdd_thumb_url" text,
  "qty" integer DEFAULT 1 NOT NULL,
  "unit_price_cny" numeric(12,2),
  "total_amount_cny" numeric(12,2),
  "fx_rate" numeric(10,4) DEFAULT 8.20 NOT NULL,
  "unit_price_php" numeric(12,2),
  "po_id" uuid,
  "po_item_id" uuid,
  "product_id" uuid,
  "current_crm_price_php" numeric(12,2),
  "kind" text NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "resolved_by_name" text,
  "resolved_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "china_tracking_nos" text[] DEFAULT '{}'::text[] NOT NULL,
  "ph_tracking_nos" text[] DEFAULT '{}'::text[] NOT NULL,
  "status_text" text,
  "platform" text DEFAULT 'Pinduoduo'::text NOT NULL,
  "order_placed_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."pdd_sync_settings" (
  "key" text NOT NULL,
  "value_num" numeric(10,4) DEFAULT 8.20 NOT NULL,
  "updated_by_name" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."pending_faqs" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "suggested_question" text,
  "suggested_answer" text,
  "status" text DEFAULT 'pending'::text,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public."procurement_issue_messages" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "issue_id" uuid,
  "sender_role" text NOT NULL,
  "sender_name" text,
  "message" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public."procurement_issues" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "product_id" uuid,
  "status" text DEFAULT 'open'::text,
  "created_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public."procurement_receipt_scans" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "supplier_id" uuid,
  "supplier_name" text NOT NULL,
  "status" text DEFAULT 'draft'::text NOT NULL,
  "image_url" text,
  "raw_lines" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "engine" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."procurement_request_sources" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "purchase_order_item_id" uuid NOT NULL,
  "order_id" uuid NOT NULL,
  "quantity" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."product_image_embeddings" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "product_id" uuid NOT NULL,
  "image_url" text NOT NULL,
  "embedding" vector(768) NOT NULL,
  "model" text DEFAULT 'gemini-embedding-2'::text NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."product_warehouse_stock" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "product_id" uuid NOT NULL,
  "warehouse_id" uuid NOT NULL,
  "stock_level" integer DEFAULT 0 NOT NULL,
  "shelf_location" text,
  "reorder_threshold" integer DEFAULT 5 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."products" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "category" text,
  "price" text,
  "description" text,
  "link" text,
  "search_vector" tsvector GENERATED ALWAYS AS (to_tsvector('english'::regconfig, ((((((COALESCE(name, ''::text) || ' '::text) || COALESCE(category, ''::text)) || ' '::text) || COALESCE(price, ''::text)) || ' '::text) || COALESCE(description, ''::text)))) STORED,
  "sku" text,
  "stock_level" integer DEFAULT 0,
  "is_induction_ready" boolean DEFAULT false,
  "images" text[] DEFAULT '{}'::text[],
  "selling_price" numeric(10,2) DEFAULT 0,
  "initial_unit_cost" numeric(10,2) DEFAULT 0,
  "supplier_id" uuid,
  "supplier_pricing" jsonb DEFAULT '[]'::jsonb,
  "shelf_location" text,
  "parent_id" uuid,
  "variant_name" text,
  "installment_price" numeric(10,2) DEFAULT NULL::numeric,
  "assembly_recipe" jsonb DEFAULT '[]'::jsonb,
  "acknowledged_oos" boolean DEFAULT false,
  "is_on_sale" boolean DEFAULT false,
  "sale_price" numeric,
  "ads_price" numeric,
  "live_price" numeric,
  "shelf_stock" integer,
  "is_featured" boolean DEFAULT false NOT NULL,
  "specs" jsonb,
  "specs_updated_at" timestamp with time zone,
  "specs_updated_by" text
);

CREATE TABLE IF NOT EXISTS public."provinces" (
  "id" integer DEFAULT nextval('provinces_id_seq'::regclass) NOT NULL,
  "region_id" integer,
  "name" character varying(255) NOT NULL,
  "slug" character varying(255) NOT NULL
);

CREATE TABLE IF NOT EXISTS public."purchase_order_items" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "po_id" uuid,
  "product_id" uuid,
  "supplier_id" uuid,
  "expected_qty" numeric NOT NULL,
  "received_qty" numeric DEFAULT 0 NOT NULL,
  "unit_cost" numeric,
  "status" text DEFAULT 'pending_receipt'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "requested_by_name" text,
  "manual_qty" integer DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS public."purchase_order_tracking_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "po_id" uuid NOT NULL,
  "stage" text NOT NULL,
  "note" text,
  "created_by_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."purchase_orders" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "status" text DEFAULT 'pending_receipt'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now(),
  "created_by" uuid,
  "notes" text,
  "tracking_route" text,
  "platform_order_no" text,
  "tracking_no" text,
  "tracking_stage" text,
  "tracking_stage_at" timestamp with time zone,
  "expected_arrival" date
);

CREATE TABLE IF NOT EXISTS public."purchase_receipt_lines" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "receipt_id" uuid NOT NULL,
  "photo_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "raw_text" text,
  "description" text,
  "code" text,
  "qty" numeric DEFAULT 1 NOT NULL,
  "unit_cost" numeric DEFAULT 0 NOT NULL,
  "status" text DEFAULT 'unmatched'::text NOT NULL,
  "product_id" uuid,
  "po_id" uuid,
  "matched_by" text,
  "resolved_by_name" text,
  "resolved_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public."purchase_receipt_photos" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "receipt_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "storage_path" text NOT NULL,
  "status" text DEFAULT 'reading'::text NOT NULL,
  "engine" text,
  "error" text
);

CREATE TABLE IF NOT EXISTS public."purchase_receipts" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by_id" uuid,
  "created_by_name" text,
  "supplier_id" uuid,
  "checked_at" timestamp with time zone,
  "checked_by_id" uuid,
  "checked_by_name" text,
  "check_note" text
);

CREATE TABLE IF NOT EXISTS public."receipt_line_aliases" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "supplier_key" text DEFAULT ''::text NOT NULL,
  "text_key" text NOT NULL,
  "product_id" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by_name" text
);

CREATE TABLE IF NOT EXISTS public."recount_requests" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "batch_id" uuid NOT NULL,
  "product_id" uuid NOT NULL,
  "message" text NOT NULL,
  "requested_by_name" text,
  "status" text DEFAULT 'open'::text NOT NULL,
  "counted_unit1" integer,
  "counted_unit2" integer,
  "done_by_name" text,
  "done_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "due_date" date,
  "system_before" integer,
  "done_notified_at" timestamp with time zone,
  "last_reminded_on" date
);

CREATE TABLE IF NOT EXISTS public."recurring_expenses" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "category" text,
  "amount" numeric,
  "frequency" text,
  "start_date" timestamp with time zone,
  "description" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "name" text,
  "day_of_month" integer
);

CREATE TABLE IF NOT EXISTS public."regions" (
  "id" integer DEFAULT nextval('regions_id_seq'::regclass) NOT NULL,
  "name" character varying(255) NOT NULL,
  "slug" character varying(255) NOT NULL
);

CREATE TABLE IF NOT EXISTS public."returns" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid,
  "order_item_id" uuid,
  "product_id" uuid,
  "product_name" text,
  "quantity" integer NOT NULL,
  "return_type" text NOT NULL,
  "reason_code" text,
  "notes" text,
  "processed_by" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."shelf_stock_errors" (
  "id" bigint DEFAULT nextval('shelf_stock_errors_id_seq'::regclass) NOT NULL,
  "order_id" uuid,
  "context" text,
  "message" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."shelf_stock_movements" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "product_id" uuid NOT NULL,
  "qty_change" integer NOT NULL,
  "balance_after" integer NOT NULL,
  "event_type" text NOT NULL,
  "order_id" uuid,
  "order_item_id" uuid,
  "source_ref" text,
  "reason" text,
  "performed_by_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."shelf_stock_order_picks" (
  "order_id" uuid NOT NULL,
  "product_id" uuid NOT NULL,
  "picked_qty" integer DEFAULT 0 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."shelf_stock_settings" (
  "key" text NOT NULL,
  "value" text NOT NULL
);

CREATE TABLE IF NOT EXISTS public."sms_settings" (
  "id" integer DEFAULT 1 NOT NULL,
  "live_sending_enabled" boolean DEFAULT false NOT NULL,
  "default_sim_number" integer DEFAULT 1 NOT NULL,
  "daily_send_limit" integer DEFAULT 200 NOT NULL,
  "pacing_ms" integer DEFAULT 2500 NOT NULL,
  "promo_cooldown_days" integer DEFAULT 7 NOT NULL,
  "installment_cooldown_days" integer DEFAULT 3 NOT NULL,
  "quiet_hours_start" integer DEFAULT 21 NOT NULL,
  "quiet_hours_end" integer DEFAULT 8 NOT NULL,
  "ignore_non_mobile_inbound" boolean DEFAULT true NOT NULL,
  "sales_can_send_promo" boolean DEFAULT true NOT NULL,
  "store_contact_phone" text DEFAULT ''::text NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_by" text
);

CREATE TABLE IF NOT EXISTS public."staff_task_messages" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "task_id" uuid NOT NULL,
  "author_id" uuid,
  "author_name" text NOT NULL,
  "from_owner" boolean NOT NULL,
  "body" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "photo_url" text
);

CREATE TABLE IF NOT EXISTS public."staff_tasks" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "message" text NOT NULL,
  "order_id" uuid,
  "assignee_ids" uuid[] NOT NULL,
  "assignee_name" text NOT NULL,
  "assigned_by_id" uuid,
  "assigned_by_name" text NOT NULL,
  "due_at" timestamp with time zone,
  "status" text DEFAULT 'open'::text NOT NULL,
  "seen_at" timestamp with time zone,
  "seen_by_name" text,
  "done_at" timestamp with time zone,
  "done_by_name" text,
  "done_note" text,
  "done_photo_url" text,
  "cancelled_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "progress" text,
  "progress_note" text,
  "progress_at" timestamp with time zone,
  "progress_by_name" text,
  "last_message_at" timestamp with time zone,
  "last_message_from_owner" boolean,
  "staff_read_at" timestamp with time zone,
  "owner_read_at" timestamp with time zone,
  "group_id" uuid,
  "kind" text,
  "needs_answer" boolean,
  "team" text,
  "sender_ids" uuid[],
  "sender_nudged_at" timestamp with time zone,
  "ok_to_ship_at" timestamp with time zone,
  "ok_to_ship_by" text,
  "source_notification_id" uuid
);

CREATE TABLE IF NOT EXISTS public."stock_transfer_items" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "transfer_id" uuid NOT NULL,
  "product_id" uuid NOT NULL,
  "quantity" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."stock_transfers" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "transfer_number" text NOT NULL,
  "from_warehouse_id" uuid NOT NULL,
  "to_warehouse_id" uuid NOT NULL,
  "status" text DEFAULT 'completed'::text NOT NULL,
  "notes" text,
  "created_by" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."store_credit_entries" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "customer_id" uuid NOT NULL,
  "amount" numeric(12,2) NOT NULL,
  "balance_after" numeric(12,2),
  "reason" text NOT NULL,
  "order_id" uuid,
  "payment_id" uuid,
  "created_by_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."supplier_flag_answers" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "flag_id" uuid NOT NULL,
  "order_id" uuid NOT NULL,
  "answer" text NOT NULL,
  "amount" numeric,
  "note" text,
  "by_name" text,
  "ask_again_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."supplier_return_events" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "return_id" uuid NOT NULL,
  "event" text NOT NULL,
  "qty" integer,
  "amount" numeric,
  "note" text,
  "actor_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."supplier_returns" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "return_no" bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  "product_id" uuid NOT NULL,
  "qty" integer NOT NULL,
  "reason" text NOT NULL,
  "found_at" text DEFAULT 'shelf'::text NOT NULL,
  "notes" text,
  "status" text DEFAULT 'to_return'::text NOT NULL,
  "supplier_id" uuid,
  "unit_cost" numeric,
  "refund_amount" numeric DEFAULT 0 NOT NULL,
  "replaced_qty" integer DEFAULT 0 NOT NULL,
  "outcome" text,
  "reported_by_name" text,
  "handed_back_at" timestamp with time zone,
  "handed_back_by_name" text,
  "closed_at" timestamp with time zone,
  "closed_by_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "part_description" text,
  "affects_stock" boolean DEFAULT true NOT NULL
);

CREATE TABLE IF NOT EXISTS public."supplier_stock_flags" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "product_id" uuid NOT NULL,
  "status" text NOT NULL,
  "note" text,
  "alt_product_id" uuid,
  "new_price" numeric,
  "check_again_on" date,
  "set_by_name" text,
  "set_at" timestamp with time zone DEFAULT now() NOT NULL,
  "cleared_at" timestamp with time zone,
  "cleared_by_name" text,
  "clear_reason" text,
  "alt_product_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL
);

CREATE TABLE IF NOT EXISTS public."suppliers" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "name" text,
  "contact_person" text,
  "phone" text,
  "email" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "phone_number" text,
  "facebook_profile_link" text,
  "website" text,
  "replacement_days" integer DEFAULT 7 NOT NULL
);

CREATE TABLE IF NOT EXISTS public."thread_participants" (
  "issue_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "display_name" text NOT NULL,
  "is_member" boolean DEFAULT false NOT NULL,
  "last_read_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public."warehouses" (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "code" text NOT NULL,
  "name" text NOT NULL,
  "is_fulfillment_hub" boolean DEFAULT false NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

-- 4. Primary Key & Unique Constraints (142)
ALTER TABLE ONLY public."agent_daily_logs" ADD CONSTRAINT "agent_daily_logs_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."audit_logs" ADD CONSTRAINT "audit_logs_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."barangays" ADD CONSTRAINT "barangays_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."bus_ship_requests" ADD CONSTRAINT "bus_ship_requests_pkey" PRIMARY KEY (order_id);
ALTER TABLE ONLY public."bus_shipment_orders" ADD CONSTRAINT "bus_shipment_orders_pkey" PRIMARY KEY (shipment_id, order_id);
ALTER TABLE ONLY public."bus_shipments" ADD CONSTRAINT "bus_shipments_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."categories" ADD CONSTRAINT "categories_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."chat_followups" ADD CONSTRAINT "chat_followups_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."chat_handover_watch" ADD CONSTRAINT "chat_handover_watch_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."chat_match_dismissals" ADD CONSTRAINT "chat_match_dismissals_pkey" PRIMARY KEY (psid, customer_id);
ALTER TABLE ONLY public."chatbot_past_answers" ADD CONSTRAINT "chatbot_past_answers_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."chatbot_replies" ADD CONSTRAINT "chatbot_replies_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."chatbot_sessions" ADD CONSTRAINT "chatbot_sessions_pkey" PRIMARY KEY (psid);
ALTER TABLE ONLY public."chatbot_settings" ADD CONSTRAINT "chatbot_settings_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."chatbot_topic_rules" ADD CONSTRAINT "chatbot_topic_rules_pkey" PRIMARY KEY (topic);
ALTER TABLE ONLY public."cities" ADD CONSTRAINT "cities_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."conversation_logs" ADD CONSTRAINT "conversation_logs_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."customer_assignment_logs" ADD CONSTRAINT "customer_assignment_logs_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."customer_carryovers" ADD CONSTRAINT "customer_carryovers_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."customer_email_logs" ADD CONSTRAINT "customer_email_logs_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."customer_merges" ADD CONSTRAINT "customer_merges_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."customer_profiles" ADD CONSTRAINT "customer_profiles_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."customer_return_events" ADD CONSTRAINT "customer_return_events_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."customer_return_items" ADD CONSTRAINT "customer_return_items_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."customer_returns" ADD CONSTRAINT "customer_returns_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."customer_sms_messages" ADD CONSTRAINT "customer_sms_messages_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."customers" ADD CONSTRAINT "customers_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."documents" ADD CONSTRAINT "documents_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."expenses" ADD CONSTRAINT "expenses_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."food_spots" ADD CONSTRAINT "food_spots_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."gold_standard_knowledge" ADD CONSTRAINT "gold_standard_faq_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."groupbuy_batches" ADD CONSTRAINT "groupbuy_batches_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."groupbuy_leaders" ADD CONSTRAINT "groupbuy_leaders_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."groupbuy_orders" ADD CONSTRAINT "groupbuy_orders_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."groupbuy_products" ADD CONSTRAINT "groupbuy_products_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."inbound_packages" ADD CONSTRAINT "inbound_packages_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."inbound_parcel_items" ADD CONSTRAINT "inbound_parcel_items_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."inbound_parcels" ADD CONSTRAINT "inbound_parcels_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."inventory_guardian_memory" ADD CONSTRAINT "inventory_guardian_memory_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."inventory_movements" ADD CONSTRAINT "inventory_movements_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."irregular_count_reviews" ADD CONSTRAINT "irregular_count_reviews_pkey" PRIMARY KEY (flag_id);
ALTER TABLE ONLY public."messenger_ad_referrals" ADD CONSTRAINT "messenger_ad_referrals_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."messenger_ai_action_rules" ADD CONSTRAINT "messenger_ai_action_rules_pkey" PRIMARY KEY (action_type);
ALTER TABLE ONLY public."messenger_ai_actions" ADD CONSTRAINT "messenger_ai_actions_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."messenger_ai_feedback_lessons" ADD CONSTRAINT "messenger_ai_feedback_lessons_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."messenger_chat_phones" ADD CONSTRAINT "messenger_chat_phones_pkey" PRIMARY KEY (customer_psid, norm_phone);
ALTER TABLE ONLY public."messenger_link_suggestions" ADD CONSTRAINT "messenger_link_suggestions_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."messenger_product_aliases" ADD CONSTRAINT "messenger_product_aliases_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."messenger_shop_orders" ADD CONSTRAINT "messenger_shop_orders_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."meta_agent_aliases" ADD CONSTRAINT "meta_agent_aliases_pkey" PRIMARY KEY (meta_name_lower);
ALTER TABLE ONLY public."notifications" ADD CONSTRAINT "notifications_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."office_cash_counts" ADD CONSTRAINT "office_cash_counts_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."office_cash_ledger" ADD CONSTRAINT "office_cash_ledger_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."office_cash_turnovers" ADD CONSTRAINT "office_cash_turnovers_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."order_borrows" ADD CONSTRAINT "order_borrows_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."order_change_alerts" ADD CONSTRAINT "order_change_alerts_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."order_issue_messages" ADD CONSTRAINT "order_issue_messages_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."order_issues" ADD CONSTRAINT "order_issues_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."order_items" ADD CONSTRAINT "order_items_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."order_logs" ADD CONSTRAINT "order_logs_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."order_pick_skips" ADD CONSTRAINT "order_pick_skips_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."order_priority_events" ADD CONSTRAINT "order_priority_events_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."order_ship_holds" ADD CONSTRAINT "order_ship_holds_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."orders" ADD CONSTRAINT "orders_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."out_of_stock_items" ADD CONSTRAINT "out_of_stock_items_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."out_of_stock_reports" ADD CONSTRAINT "out_of_stock_reports_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."owner_alerts" ADD CONSTRAINT "owner_alerts_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."owner_uploads" ADD CONSTRAINT "owner_uploads_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."pancake_ad_post_cache" ADD CONSTRAINT "pancake_ad_post_cache_pkey" PRIMARY KEY (cache_key);
ALTER TABLE ONLY public."pancake_post_comments" ADD CONSTRAINT "pancake_post_comments_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."payment_discrepancies" ADD CONSTRAINT "payment_discrepancies_pkey" PRIMARY KEY (payment_id);
ALTER TABLE ONLY public."payments" ADD CONSTRAINT "payments_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."pdd_box_scan_log" ADD CONSTRAINT "pdd_box_scan_log_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."pdd_dispute_claims" ADD CONSTRAINT "pdd_dispute_claims_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."pdd_product_links" ADD CONSTRAINT "pdd_product_links_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."pdd_sync_price_reviews" ADD CONSTRAINT "pdd_sync_price_reviews_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."pdd_sync_settings" ADD CONSTRAINT "pdd_sync_settings_pkey" PRIMARY KEY (key);
ALTER TABLE ONLY public."pending_faqs" ADD CONSTRAINT "pending_faqs_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."procurement_issue_messages" ADD CONSTRAINT "procurement_issue_messages_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."procurement_issues" ADD CONSTRAINT "procurement_issues_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."procurement_receipt_scans" ADD CONSTRAINT "procurement_receipt_scans_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."procurement_request_sources" ADD CONSTRAINT "procurement_request_sources_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."product_image_embeddings" ADD CONSTRAINT "product_image_embeddings_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."product_warehouse_stock" ADD CONSTRAINT "product_warehouse_stock_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."products" ADD CONSTRAINT "products_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."provinces" ADD CONSTRAINT "provinces_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."purchase_order_items" ADD CONSTRAINT "purchase_order_items_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."purchase_order_tracking_events" ADD CONSTRAINT "purchase_order_tracking_events_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."purchase_orders" ADD CONSTRAINT "purchase_orders_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."purchase_receipt_lines" ADD CONSTRAINT "purchase_receipt_lines_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."purchase_receipt_photos" ADD CONSTRAINT "purchase_receipt_photos_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."purchase_receipts" ADD CONSTRAINT "purchase_receipts_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."receipt_line_aliases" ADD CONSTRAINT "receipt_line_aliases_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."recount_requests" ADD CONSTRAINT "recount_requests_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."recurring_expenses" ADD CONSTRAINT "recurring_expenses_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."regions" ADD CONSTRAINT "regions_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."returns" ADD CONSTRAINT "returns_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."shelf_stock_errors" ADD CONSTRAINT "shelf_stock_errors_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."shelf_stock_movements" ADD CONSTRAINT "shelf_stock_movements_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."shelf_stock_order_picks" ADD CONSTRAINT "shelf_stock_order_picks_pkey" PRIMARY KEY (order_id, product_id);
ALTER TABLE ONLY public."shelf_stock_settings" ADD CONSTRAINT "shelf_stock_settings_pkey" PRIMARY KEY (key);
ALTER TABLE ONLY public."sms_settings" ADD CONSTRAINT "sms_settings_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."staff_task_messages" ADD CONSTRAINT "staff_task_messages_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."staff_tasks" ADD CONSTRAINT "staff_tasks_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."stock_transfers" ADD CONSTRAINT "stock_transfers_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."store_credit_entries" ADD CONSTRAINT "store_credit_entries_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."supplier_flag_answers" ADD CONSTRAINT "supplier_flag_answers_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."supplier_return_events" ADD CONSTRAINT "supplier_return_events_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."supplier_returns" ADD CONSTRAINT "supplier_returns_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."supplier_stock_flags" ADD CONSTRAINT "supplier_stock_flags_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."suppliers" ADD CONSTRAINT "suppliers_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."thread_participants" ADD CONSTRAINT "thread_participants_pkey" PRIMARY KEY (issue_id, user_id);
ALTER TABLE ONLY public."warehouses" ADD CONSTRAINT "warehouses_pkey" PRIMARY KEY (id);
ALTER TABLE ONLY public."agent_daily_logs" ADD CONSTRAINT "agent_daily_logs_image_hash_key" UNIQUE (image_hash);
ALTER TABLE ONLY public."barangays" ADD CONSTRAINT "barangays_city_id_slug_key" UNIQUE (city_id, slug);
ALTER TABLE ONLY public."categories" ADD CONSTRAINT "categories_name_key" UNIQUE (name);
ALTER TABLE ONLY public."categories" ADD CONSTRAINT "categories_slug_key" UNIQUE (slug);
ALTER TABLE ONLY public."chat_followups" ADD CONSTRAINT "chat_followups_customer_psid_customer_last_at_stage_key" UNIQUE (customer_psid, customer_last_at, stage);
ALTER TABLE ONLY public."chatbot_past_answers" ADD CONSTRAINT "chatbot_past_answers_pair_hash_key" UNIQUE (pair_hash);
ALTER TABLE ONLY public."cities" ADD CONSTRAINT "cities_province_id_slug_key" UNIQUE (province_id, slug);
ALTER TABLE ONLY public."customer_profiles" ADD CONSTRAINT "customer_profiles_customer_id_key" UNIQUE (customer_id);
ALTER TABLE ONLY public."customer_returns" ADD CONSTRAINT "customer_returns_case_no_key" UNIQUE (case_no);
ALTER TABLE ONLY public."customers" ADD CONSTRAINT "customers_mobile_number_key" UNIQUE (mobile_number);
ALTER TABLE ONLY public."customers" ADD CONSTRAINT "customers_psid_key" UNIQUE (psid);
ALTER TABLE ONLY public."food_spots" ADD CONSTRAINT "food_spots_slug_key" UNIQUE (slug);
ALTER TABLE ONLY public."inbound_packages" ADD CONSTRAINT "inbound_packages_ph_tracking_no_key" UNIQUE (ph_tracking_no);
ALTER TABLE ONLY public."messenger_link_suggestions" ADD CONSTRAINT "messenger_link_suggestions_customer_id_psid_key" UNIQUE (customer_id, psid);
ALTER TABLE ONLY public."messenger_product_aliases" ADD CONSTRAINT "messenger_product_aliases_phrase_normalized_key" UNIQUE (phrase_normalized);
ALTER TABLE ONLY public."messenger_shop_orders" ADD CONSTRAINT "messenger_shop_orders_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE ONLY public."messenger_shop_orders" ADD CONSTRAINT "messenger_shop_orders_order_code_key" UNIQUE (order_code);
ALTER TABLE ONLY public."pancake_post_comments" ADD CONSTRAINT "pancake_post_comments_pancake_message_id_key" UNIQUE (pancake_message_id);
ALTER TABLE ONLY public."pdd_product_links" ADD CONSTRAINT "pdd_product_links_platform_goods_sku_key" UNIQUE (platform, pdd_goods_id, pdd_sku_id);
ALTER TABLE ONLY public."pdd_sync_price_reviews" ADD CONSTRAINT "pdd_sync_price_reviews_platform_order_sku_kind_key" UNIQUE (platform, platform_order_no, pdd_sku_id, kind);
ALTER TABLE ONLY public."product_image_embeddings" ADD CONSTRAINT "product_image_embeddings_product_url_key" UNIQUE (product_id, image_url);
ALTER TABLE ONLY public."product_warehouse_stock" ADD CONSTRAINT "product_warehouse_stock_unique" UNIQUE (product_id, warehouse_id);
ALTER TABLE ONLY public."provinces" ADD CONSTRAINT "provinces_region_id_slug_key" UNIQUE (region_id, slug);
ALTER TABLE ONLY public."receipt_line_aliases" ADD CONSTRAINT "receipt_line_aliases_supplier_key_text_key_key" UNIQUE (supplier_key, text_key);
ALTER TABLE ONLY public."regions" ADD CONSTRAINT "regions_slug_key" UNIQUE (slug);
ALTER TABLE ONLY public."stock_transfers" ADD CONSTRAINT "stock_transfers_transfer_number_key" UNIQUE (transfer_number);
ALTER TABLE ONLY public."supplier_returns" ADD CONSTRAINT "supplier_returns_return_no_key" UNIQUE (return_no);
ALTER TABLE ONLY public."warehouses" ADD CONSTRAINT "warehouses_code_key" UNIQUE (code);

-- 5. Check Constraints (109)
ALTER TABLE ONLY public."agent_daily_logs" ADD CONSTRAINT "agent_daily_logs_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'flagged'::text]));
ALTER TABLE ONLY public."agent_daily_logs" ADD CONSTRAINT "agent_daily_logs_task_type_check" CHECK (task_type = ANY (ARRAY['delete_inactive'::text, 'add_product'::text, 'train_intent'::text, 'other'::text]));
ALTER TABLE ONLY public."bus_shipments" ADD CONSTRAINT "bus_shipments_fee_check" CHECK (fee >= 0::numeric);
ALTER TABLE ONLY public."chat_followups" ADD CONSTRAINT "chat_followups_stage_check" CHECK (stage = ANY (ARRAY[1, 2, 3]));
ALTER TABLE ONLY public."chat_followups" ADD CONSTRAINT "chat_followups_status_check" CHECK (status = ANY (ARRAY['open'::text, 'sending'::text, 'sent'::text, 'not_needed'::text, 'ordered'::text, 'replied'::text, 'expired'::text, 'skipped'::text]));
ALTER TABLE ONLY public."chat_handover_watch" ADD CONSTRAINT "chat_handover_watch_source_check" CHECK (source = ANY (ARRAY['meta_ai'::text, 'crm_chatbot'::text]));
ALTER TABLE ONLY public."chat_handover_watch" ADD CONSTRAINT "chat_handover_watch_status_check" CHECK (status = ANY (ARRAY['watching'::text, 'replied_no_order'::text, 'ordered'::text, 'dismissed'::text]));
ALTER TABLE ONLY public."chatbot_replies" ADD CONSTRAINT "chatbot_replies_status_check" CHECK (status = ANY (ARRAY['draft'::text, 'copied'::text, 'sent_manual'::text, 'auto_sent'::text, 'escalated'::text, 'dismissed'::text]));
ALTER TABLE ONLY public."chatbot_replies" ADD CONSTRAINT "chatbot_replies_verdict_check" CHECK (verdict = ANY (ARRAY['good'::text, 'edited'::text, 'wrong'::text]));
ALTER TABLE ONLY public."chatbot_settings" ADD CONSTRAINT "chatbot_settings_id_check" CHECK (id = 1);
ALTER TABLE ONLY public."chatbot_settings" ADD CONSTRAINT "chatbot_settings_probing_style_check" CHECK (probing_style = ANY (ARRAY['smart_hybrid'::text, 'probe_first'::text, 'direct_recommend'::text]));
ALTER TABLE ONLY public."chatbot_topic_rules" ADD CONSTRAINT "chatbot_topic_rules_mode_check" CHECK (mode = ANY (ARRAY['draft_only'::text, 'auto_send'::text]));
ALTER TABLE ONLY public."conversation_logs" ADD CONSTRAINT "conversation_logs_sender_type_check" CHECK (sender_type = ANY (ARRAY['customer'::text, 'bot'::text, 'admin'::text, 'agent'::text]));
ALTER TABLE ONLY public."customer_carryovers" ADD CONSTRAINT "customer_carryovers_qty_check" CHECK (qty > 0);
ALTER TABLE ONLY public."customer_carryovers" ADD CONSTRAINT "customer_carryovers_status_check" CHECK (status = ANY (ARRAY['open'::text, 'added'::text, 'cancelled'::text]));
ALTER TABLE ONLY public."customer_profiles" ADD CONSTRAINT "customer_profiles_next_action_type_check" CHECK (next_action_type = ANY (ARRAY['recommend'::text, 'payment_followup'::text, 'restock_alert'::text, 'check_in'::text, 'wait'::text]));
ALTER TABLE ONLY public."customer_profiles" ADD CONSTRAINT "customer_profiles_persona_type_check" CHECK (persona_type = ANY (ARRAY['nanay_home'::text, 'small_negosyo'::text, 'ofw_sender'::text, 'reseller'::text, 'gift_buyer'::text, 'browser_lead'::text, 'other'::text]));
ALTER TABLE ONLY public."customer_profiles" ADD CONSTRAINT "customer_profiles_staff_verdict_check" CHECK (staff_verdict = ANY (ARRAY['accurate'::text, 'needs_fix'::text]));
ALTER TABLE ONLY public."customer_return_items" ADD CONSTRAINT "customer_return_items_check" CHECK (good_qty >= 0 AND damaged_qty >= 0 AND (good_qty + damaged_qty) <= qty);
ALTER TABLE ONLY public."customer_return_items" ADD CONSTRAINT "customer_return_items_damaged_action_check" CHECK (damaged_action = ANY (ARRAY['throw_away'::text, 'second_hand'::text, 'never_came_back'::text]));
ALTER TABLE ONLY public."customer_return_items" ADD CONSTRAINT "customer_return_items_qty_check" CHECK (qty > 0);
ALTER TABLE ONLY public."customer_return_items" ADD CONSTRAINT "customer_return_items_swapped_from_shelf_qty_check" CHECK (swapped_from_shelf_qty >= 0);
ALTER TABLE ONLY public."customer_returns" ADD CONSTRAINT "customer_returns_outcome_check" CHECK (outcome = ANY (ARRAY['reship'::text, 'replacement'::text, 'full_refund'::text, 'partial_refund'::text, 'store_credit'::text, 'cancel_order'::text, 'no_action'::text]));
ALTER TABLE ONLY public."customer_returns" ADD CONSTRAINT "customer_returns_replacement_timing_check" CHECK (replacement_timing = ANY (ARRAY['now'::text, 'after_arrival'::text]));
ALTER TABLE ONLY public."customer_returns" ADD CONSTRAINT "customer_returns_shipping_payer_check" CHECK (shipping_payer = ANY (ARRAY['us'::text, 'customer'::text]));
ALTER TABLE ONLY public."customer_returns" ADD CONSTRAINT "customer_returns_source_check" CHECK (source = ANY (ARRAY['rts'::text, 'damage_report'::text, 'shipped_back'::text]));
ALTER TABLE ONLY public."customer_returns" ADD CONSTRAINT "customer_returns_status_check" CHECK (status = ANY (ARRAY['open'::text, 'closed'::text]));
ALTER TABLE ONLY public."customer_sms_messages" ADD CONSTRAINT "customer_sms_messages_category_check" CHECK (category = ANY (ARRAY['installment'::text, 'layaway'::text, 'promo'::text, 'reply'::text, 'manual'::text]));
ALTER TABLE ONLY public."customer_sms_messages" ADD CONSTRAINT "customer_sms_messages_direction_check" CHECK (direction = ANY (ARRAY['outbound'::text, 'inbound'::text]));
ALTER TABLE ONLY public."customer_sms_messages" ADD CONSTRAINT "customer_sms_messages_status_check" CHECK (status = ANY (ARRAY['queued'::text, 'sent'::text, 'delivered'::text, 'failed'::text, 'simulated'::text, 'received'::text]));
ALTER TABLE ONLY public."inbound_packages" ADD CONSTRAINT "inbound_packages_handoff_status_check" CHECK (handoff_status = ANY (ARRAY['none'::text, 'ready_for_3c'::text, 'transferred_to_3c'::text]));
ALTER TABLE ONLY public."inbound_packages" ADD CONSTRAINT "inbound_packages_platform_check" CHECK (platform = ANY (ARRAY['Pinduoduo'::text, 'Shopee'::text]));
ALTER TABLE ONLY public."inbound_packages" ADD CONSTRAINT "inbound_packages_status_check" CHECK (status = ANY (ARRAY['in_transit'::text, 'delivered'::text, 'unboxing'::text, 'completed'::text, 'discrepancy'::text]));
ALTER TABLE ONLY public."inbound_parcel_items" ADD CONSTRAINT "inbound_parcel_items_condition_check" CHECK (condition = ANY (ARRAY['pending'::text, 'exact_match'::text, 'short'::text, 'over'::text, 'damaged'::text, 'wrong_item'::text, 'split_waiting'::text]));
ALTER TABLE ONLY public."inbound_parcel_items" ADD CONSTRAINT "inbound_parcel_items_damaged_qty_check" CHECK (damaged_qty >= 0);
ALTER TABLE ONLY public."inbound_parcel_items" ADD CONSTRAINT "inbound_parcel_items_expected_qty_check" CHECK (expected_qty >= 0);
ALTER TABLE ONLY public."inbound_parcel_items" ADD CONSTRAINT "inbound_parcel_items_received_qty_check" CHECK (received_qty >= 0);
ALTER TABLE ONLY public."inbound_parcel_items" ADD CONSTRAINT "inbound_parcel_items_wrong_item_qty_check" CHECK (wrong_item_qty >= 0);
ALTER TABLE ONLY public."inbound_parcels" ADD CONSTRAINT "inbound_parcels_status_check" CHECK (status = ANY (ARRAY['expected'::text, 'in_bag'::text, 'unboxed'::text, 'partial_split'::text, 'missing_from_bag'::text, 'discrepancy'::text]));
ALTER TABLE ONLY public."irregular_count_reviews" ADD CONSTRAINT "irregular_count_reviews_flag_kind_check" CHECK (flag_kind = ANY (ARRAY['rapid'::text, 'conflict'::text, 'single'::text]));
ALTER TABLE ONLY public."irregular_count_reviews" ADD CONSTRAINT "irregular_count_reviews_outcome_check" CHECK (outcome = ANY (ARRAY['reviewed'::text, 'recount'::text]));
ALTER TABLE ONLY public."messenger_ai_action_rules" ADD CONSTRAINT "messenger_ai_action_rules_mode_check" CHECK (mode = ANY (ARRAY['stage_confirm'::text, 'auto_apply'::text]));
ALTER TABLE ONLY public."messenger_ai_actions" ADD CONSTRAINT "messenger_ai_actions_execution_mode_check" CHECK (execution_mode = ANY (ARRAY['stage_confirm'::text, 'auto_apply'::text]));
ALTER TABLE ONLY public."messenger_ai_actions" ADD CONSTRAINT "messenger_ai_actions_guard_verdict_check" CHECK (guard_verdict = ANY (ARRAY['ok'::text, 'check'::text, 'not_an_action'::text]));
ALTER TABLE ONLY public."messenger_ai_actions" ADD CONSTRAINT "messenger_ai_actions_status_check" CHECK (status = ANY (ARRAY['pending_confirm'::text, 'auto_applied_pending_check'::text, 'confirmed'::text, 'edited_and_applied'::text, 'rejected'::text, 'undone'::text, 'auto_superseded'::text]));
ALTER TABLE ONLY public."messenger_ai_actions" ADD CONSTRAINT "messenger_ai_actions_verdict_check" CHECK (verdict = ANY (ARRAY['correct'::text, 'edited'::text, 'rejected'::text]));
ALTER TABLE ONLY public."messenger_ai_feedback_lessons" ADD CONSTRAINT "messenger_ai_feedback_lessons_verdict_check" CHECK (verdict = ANY (ARRAY['edited'::text, 'rejected'::text]));
ALTER TABLE ONLY public."messenger_link_suggestions" ADD CONSTRAINT "messenger_link_suggestions_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'linked'::text, 'dismissed'::text]));
ALTER TABLE ONLY public."messenger_link_suggestions" ADD CONSTRAINT "messenger_link_suggestions_tier_check" CHECK (tier = ANY (ARRAY['review'::text, 'conflict_merge'::text, 'conflict_multi_buyer'::text, 'conflict_multi_psid'::text]));
ALTER TABLE ONLY public."messenger_product_aliases" ADD CONSTRAINT "messenger_product_aliases_source_check" CHECK (source = ANY (ARRAY['staff_correction'::text, 'confirmed_ai'::text, 'manual'::text]));
ALTER TABLE ONLY public."messenger_shop_orders" ADD CONSTRAINT "messenger_shop_orders_conversion_mode_check" CHECK (conversion_mode IS NULL OR (conversion_mode = ANY (ARRAY['new_order'::text, 'added_to_existing'::text])));
ALTER TABLE ONLY public."messenger_shop_orders" ADD CONSTRAINT "messenger_shop_orders_customer_confirmed_via_check" CHECK (customer_confirmed_via IS NULL OR (customer_confirmed_via = ANY (ARRAY['chatbot'::text, 'staff'::text, 'direct_reply'::text])));
ALTER TABLE ONLY public."messenger_shop_orders" ADD CONSTRAINT "messenger_shop_orders_messenger_confirm_status_check" CHECK (messenger_confirm_status = ANY (ARRAY['pending'::text, 'sent'::text, 'blocked_24h'::text, 'no_psid'::text, 'failed'::text]));
ALTER TABLE ONLY public."messenger_shop_orders" ADD CONSTRAINT "messenger_shop_orders_payment_type_check" CHECK (payment_type = ANY (ARRAY['COD'::text, 'Lay-away'::text, 'Installment'::text, 'Full Payment'::text]));
ALTER TABLE ONLY public."messenger_shop_orders" ADD CONSTRAINT "messenger_shop_orders_source_channel_check" CHECK (source_channel = ANY (ARRAY['sales_link'::text, 'chatbot_link'::text, 'direct_shop'::text, 'messenger_link'::text]));
ALTER TABLE ONLY public."messenger_shop_orders" ADD CONSTRAINT "messenger_shop_orders_status_check" CHECK (status = ANY (ARRAY['pending_confirmation'::text, 'customer_confirmed'::text, 'needs_attention'::text, 'converted'::text, 'cancelled'::text]));
ALTER TABLE ONLY public."office_cash_ledger" ADD CONSTRAINT "office_cash_ledger_amount_check" CHECK (amount > 0::numeric);
ALTER TABLE ONLY public."office_cash_ledger" ADD CONSTRAINT "office_cash_ledger_direction_check" CHECK (direction = ANY (ARRAY['in'::text, 'out'::text]));
ALTER TABLE ONLY public."office_cash_ledger" ADD CONSTRAINT "office_cash_ledger_entry_type_check" CHECK (entry_type = ANY (ARRAY['opening_balance'::text, 'walkin_cash_in'::text, 'cash_topup'::text, 'cash_expense'::text, 'owner_turnover'::text, 'count_adjustment'::text]));
ALTER TABLE ONLY public."office_cash_ledger" ADD CONSTRAINT "office_cash_ledger_owner_expense_status_check" CHECK (owner_expense_status IS NULL OR (owner_expense_status = ANY (ARRAY['pending'::text, 'posted'::text, 'cash_box_only'::text])));
ALTER TABLE ONLY public."office_cash_ledger" ADD CONSTRAINT "office_cash_ledger_status_check" CHECK (status = ANY (ARRAY['confirmed'::text, 'voided'::text]));
ALTER TABLE ONLY public."office_cash_turnovers" ADD CONSTRAINT "office_cash_turnovers_amount_check" CHECK (amount > 0::numeric);
ALTER TABLE ONLY public."office_cash_turnovers" ADD CONSTRAINT "office_cash_turnovers_status_check" CHECK (status = ANY (ARRAY['pending_owner'::text, 'confirmed'::text, 'rejected'::text]));
ALTER TABLE ONLY public."order_borrows" ADD CONSTRAINT "order_borrows_qty_check" CHECK (qty > 0);
ALTER TABLE ONLY public."order_change_alerts" ADD CONSTRAINT "order_change_alerts_handled_how_check" CHECK (handled_how = ANY (ARRAY['reprinted'::text, 'seen'::text, 'closed'::text]));
ALTER TABLE ONLY public."order_pick_skips" ADD CONSTRAINT "order_pick_skips_reason_check" CHECK (reason = ANY (ARRAY['later'::text, 'other'::text]));
ALTER TABLE ONLY public."order_priority_events" ADD CONSTRAINT "order_priority_events_kind_check" CHECK (kind = ANY (ARRAY['followup'::text, 'hold'::text, 'hold_cleared'::text, 'send_today'::text, 'send_today_blocked'::text, 'send_today_cancelled'::text, 'os_decision'::text, 'urgent'::text, 'urgent_cleared'::text, 'paid_notice'::text, 'reserve'::text, 'reserve_cleared'::text]));
ALTER TABLE ONLY public."order_ship_holds" ADD CONSTRAINT "order_ship_holds_kind_check" CHECK (kind = ANY (ARRAY['with_orders'::text, 'payment'::text, 'adding'::text, 'date'::text, 'other'::text]));
ALTER TABLE ONLY public."order_ship_holds" ADD CONSTRAINT "order_ship_holds_ship_via_check" CHECK (ship_via = ANY (ARRAY['courier'::text, 'bus'::text]));
ALTER TABLE ONLY public."orders" ADD CONSTRAINT "orders_status_check" CHECK (status = ANY (ARRAY['Pending Payment'::text, 'Processing'::text, 'Picked'::text, 'Picked (with issue)'::text, 'Photo'::text, 'Packed'::text, 'For Shipping'::text, 'For Pick-up'::text, 'Shipped'::text, 'Completed'::text, 'Payment Received (COD)'::text, 'Returned'::text, 'Cancelled'::text, 'On-Hold'::text, 'Waiting for Stock'::text]));
ALTER TABLE ONLY public."out_of_stock_items" ADD CONSTRAINT "out_of_stock_items_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text]));
ALTER TABLE ONLY public."out_of_stock_reports" ADD CONSTRAINT "out_of_stock_reports_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'verified'::text]));
ALTER TABLE ONLY public."owner_alerts" ADD CONSTRAINT "owner_alerts_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'sent'::text, 'failed'::text]));
ALTER TABLE ONLY public."owner_uploads" ADD CONSTRAINT "owner_uploads_kind_check" CHECK (kind = ANY (ARRAY['gcash_statement'::text, 'spx_remittance'::text]));
ALTER TABLE ONLY public."pancake_ad_post_cache" ADD CONSTRAINT "pancake_ad_post_cache_kind_check" CHECK (kind = ANY (ARRAY['ad'::text, 'post'::text]));
ALTER TABLE ONLY public."pancake_post_comments" ADD CONSTRAINT "pancake_post_comments_status_check" CHECK (status = ANY (ARRAY['new'::text, 'drafted'::text, 'replied_public'::text, 'replied_pm'::text, 'replied_both'::text, 'dismissed'::text, 'escalated'::text]));
ALTER TABLE ONLY public."payments" ADD CONSTRAINT "payments_fee_amount_check" CHECK (fee_amount >= 0::numeric);
ALTER TABLE ONLY public."payments" ADD CONSTRAINT "payments_fee_type_check" CHECK (fee_type = ANY (ARRAY['shipping_fee'::text, 'late_penalty'::text, 'tip'::text]));
ALTER TABLE ONLY public."pdd_dispute_claims" ADD CONSTRAINT "pdd_dispute_claims_claim_type_check" CHECK (claim_type = ANY (ARRAY['shortage'::text, 'wrong_item'::text, 'damaged'::text, 'missing_from_bag'::text, 'never_arrived'::text]));
ALTER TABLE ONLY public."pdd_dispute_claims" ADD CONSTRAINT "pdd_dispute_claims_fault_party_check" CHECK (fault_party = ANY (ARRAY['merchant'::text, 'consolidator_ph'::text, 'unknown'::text]));
ALTER TABLE ONLY public."pdd_dispute_claims" ADD CONSTRAINT "pdd_dispute_claims_platform_check" CHECK (platform = ANY (ARRAY['Pinduoduo'::text, 'Shopee'::text]));
ALTER TABLE ONLY public."pdd_dispute_claims" ADD CONSTRAINT "pdd_dispute_claims_status_check" CHECK (status = ANY (ARRAY['open'::text, 'submitted_pdd'::text, 'escalated'::text, 'refunded'::text, 'rejected'::text, 'closed'::text]));
ALTER TABLE ONLY public."pdd_product_links" ADD CONSTRAINT "pdd_product_links_platform_check" CHECK (platform = ANY (ARRAY['Pinduoduo'::text, 'Shopee'::text]));
ALTER TABLE ONLY public."pdd_product_links" ADD CONSTRAINT "pdd_product_links_source_check" CHECK (source = ANY (ARRAY['auto_from_po'::text, 'manual_match'::text]));
ALTER TABLE ONLY public."pdd_sync_price_reviews" ADD CONSTRAINT "pdd_sync_price_reviews_kind_check" CHECK (kind = ANY (ARRAY['price_diff'::text, 'unmatched_product'::text, 'missing_order'::text]));
ALTER TABLE ONLY public."pdd_sync_price_reviews" ADD CONSTRAINT "pdd_sync_price_reviews_platform_check" CHECK (platform = ANY (ARRAY['Pinduoduo'::text, 'Shopee'::text]));
ALTER TABLE ONLY public."pdd_sync_price_reviews" ADD CONSTRAINT "pdd_sync_price_reviews_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'applied'::text, 'matched'::text, 'dismissed'::text]));
ALTER TABLE ONLY public."pending_faqs" ADD CONSTRAINT "pending_faqs_status_check" CHECK (status = ANY (ARRAY['pending'::text, 'verified'::text, 'dismissed'::text]));
ALTER TABLE ONLY public."purchase_order_items" ADD CONSTRAINT "purchase_order_items_status_check" CHECK (status = ANY (ARRAY['pending_receipt'::text, 'received'::text]));
ALTER TABLE ONLY public."purchase_orders" ADD CONSTRAINT "purchase_orders_status_check" CHECK (status = ANY (ARRAY['pending_receipt'::text, 'partially_received'::text, 'received'::text]));
ALTER TABLE ONLY public."recount_requests" ADD CONSTRAINT "recount_requests_status_check" CHECK (status = ANY (ARRAY['open'::text, 'done'::text, 'cancelled'::text]));
ALTER TABLE ONLY public."returns" ADD CONSTRAINT "returns_return_type_check" CHECK (return_type = ANY (ARRAY['restock'::text, 'exchange'::text, 'writeoff'::text]));
ALTER TABLE ONLY public."shelf_stock_movements" ADD CONSTRAINT "shelf_stock_movements_event_type_check" CHECK (event_type = ANY (ARRAY['start'::text, 'receive'::text, 'return'::text, 'pick'::text, 'put_back'::text, 'count'::text, 'correction'::text, 'borrow'::text, 'other'::text]));
ALTER TABLE ONLY public."sms_settings" ADD CONSTRAINT "sms_settings_daily_send_limit_check" CHECK (daily_send_limit >= 1 AND daily_send_limit <= 2000);
ALTER TABLE ONLY public."sms_settings" ADD CONSTRAINT "sms_settings_default_sim_number_check" CHECK (default_sim_number = ANY (ARRAY[1, 2]));
ALTER TABLE ONLY public."sms_settings" ADD CONSTRAINT "sms_settings_id_check" CHECK (id = 1);
ALTER TABLE ONLY public."sms_settings" ADD CONSTRAINT "sms_settings_installment_cooldown_days_check" CHECK (installment_cooldown_days >= 0 AND installment_cooldown_days <= 30);
ALTER TABLE ONLY public."sms_settings" ADD CONSTRAINT "sms_settings_pacing_ms_check" CHECK (pacing_ms >= 0 AND pacing_ms <= 15000);
ALTER TABLE ONLY public."sms_settings" ADD CONSTRAINT "sms_settings_promo_cooldown_days_check" CHECK (promo_cooldown_days >= 0 AND promo_cooldown_days <= 90);
ALTER TABLE ONLY public."sms_settings" ADD CONSTRAINT "sms_settings_quiet_hours_end_check" CHECK (quiet_hours_end >= 0 AND quiet_hours_end <= 23);
ALTER TABLE ONLY public."sms_settings" ADD CONSTRAINT "sms_settings_quiet_hours_start_check" CHECK (quiet_hours_start >= 0 AND quiet_hours_start <= 23);
ALTER TABLE ONLY public."staff_tasks" ADD CONSTRAINT "staff_tasks_progress_check" CHECK (progress = ANY (ARRAY['working'::text, 'problem'::text, 'waiting'::text]));
ALTER TABLE ONLY public."staff_tasks" ADD CONSTRAINT "staff_tasks_status_check" CHECK (status = ANY (ARRAY['open'::text, 'done'::text, 'cancelled'::text]));
ALTER TABLE ONLY public."supplier_flag_answers" ADD CONSTRAINT "supplier_flag_answers_answer_check" CHECK (answer = ANY (ARRAY['asked'::text, 'waiting_customer'::text, 'wait'::text, 'agreed_on_order'::text, 'editing'::text, 'keep_credit'::text, 'refund'::text, 'credit_added'::text, 'handled'::text, 'gone'::text]));
ALTER TABLE ONLY public."supplier_returns" ADD CONSTRAINT "supplier_returns_found_at_check" CHECK (found_at = ANY (ARRAY['picker'::text, 'shelf'::text, 'unpacking'::text, 'customer_return'::text, 'other'::text]));
ALTER TABLE ONLY public."supplier_returns" ADD CONSTRAINT "supplier_returns_outcome_check" CHECK (outcome = ANY (ARRAY['replaced'::text, 'refunded'::text, 'partial_refund_kept'::text, 'voucher'::text, 'written_off'::text, 'cancelled'::text]));
ALTER TABLE ONLY public."supplier_returns" ADD CONSTRAINT "supplier_returns_qty_check" CHECK (qty > 0);
ALTER TABLE ONLY public."supplier_returns" ADD CONSTRAINT "supplier_returns_status_check" CHECK (status = ANY (ARRAY['to_return'::text, 'with_supplier'::text, 'closed'::text]));
ALTER TABLE ONLY public."supplier_stock_flags" ADD CONSTRAINT "supplier_stock_flags_status_check" CHECK (status = ANY (ARRAY['waiting_restock'::text, 'other_variant'::text, 'price_up'::text, 'stop_selling'::text]));

-- 6. Foreign Key Constraints (133)
ALTER TABLE ONLY public."agent_daily_logs" ADD CONSTRAINT "agent_daily_logs_user_id_fkey" FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."barangays" ADD CONSTRAINT "barangays_city_id_fkey" FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."bus_ship_requests" ADD CONSTRAINT "bus_ship_requests_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id);
ALTER TABLE ONLY public."bus_ship_requests" ADD CONSTRAINT "bus_ship_requests_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."bus_shipment_orders" ADD CONSTRAINT "bus_shipment_orders_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id);
ALTER TABLE ONLY public."bus_shipment_orders" ADD CONSTRAINT "bus_shipment_orders_shipment_id_fkey" FOREIGN KEY (shipment_id) REFERENCES bus_shipments(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."bus_shipments" ADD CONSTRAINT "bus_shipments_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id);
ALTER TABLE ONLY public."bus_shipments" ADD CONSTRAINT "bus_shipments_expense_id_fkey" FOREIGN KEY (expense_id) REFERENCES expenses(id);
ALTER TABLE ONLY public."chat_followups" ADD CONSTRAINT "chat_followups_recommended_product_id_fkey" FOREIGN KEY (recommended_product_id) REFERENCES products(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."chat_handover_watch" ADD CONSTRAINT "chat_handover_watch_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."chat_handover_watch" ADD CONSTRAINT "chat_handover_watch_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."chat_match_dismissals" ADD CONSTRAINT "chat_match_dismissals_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."chatbot_replies" ADD CONSTRAINT "chatbot_replies_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."chatbot_sessions" ADD CONSTRAINT "chatbot_sessions_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."cities" ADD CONSTRAINT "cities_province_id_fkey" FOREIGN KEY (province_id) REFERENCES provinces(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."conversation_logs" ADD CONSTRAINT "fk_conversation_logs_customer" FOREIGN KEY (customer_psid) REFERENCES customers(psid) ON DELETE CASCADE;
ALTER TABLE ONLY public."customer_assignment_logs" ADD CONSTRAINT "customer_assignment_logs_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."customer_carryovers" ADD CONSTRAINT "customer_carryovers_added_to_order_id_fkey" FOREIGN KEY (added_to_order_id) REFERENCES orders(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."customer_carryovers" ADD CONSTRAINT "customer_carryovers_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."customer_carryovers" ADD CONSTRAINT "customer_carryovers_from_order_id_fkey" FOREIGN KEY (from_order_id) REFERENCES orders(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."customer_carryovers" ADD CONSTRAINT "customer_carryovers_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id);
ALTER TABLE ONLY public."customer_email_logs" ADD CONSTRAINT "customer_email_logs_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."customer_profiles" ADD CONSTRAINT "customer_profiles_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."customer_return_events" ADD CONSTRAINT "customer_return_events_return_id_fkey" FOREIGN KEY (return_id) REFERENCES customer_returns(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."customer_return_items" ADD CONSTRAINT "customer_return_items_parent_product_id_fkey" FOREIGN KEY (parent_product_id) REFERENCES products(id);
ALTER TABLE ONLY public."customer_return_items" ADD CONSTRAINT "customer_return_items_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id);
ALTER TABLE ONLY public."customer_return_items" ADD CONSTRAINT "customer_return_items_return_id_fkey" FOREIGN KEY (return_id) REFERENCES customer_returns(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."customer_returns" ADD CONSTRAINT "customer_returns_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id);
ALTER TABLE ONLY public."customer_returns" ADD CONSTRAINT "customer_returns_refund_expense_id_fkey" FOREIGN KEY (refund_expense_id) REFERENCES expenses(id);
ALTER TABLE ONLY public."customer_returns" ADD CONSTRAINT "customer_returns_replacement_order_id_fkey" FOREIGN KEY (replacement_order_id) REFERENCES orders(id);
ALTER TABLE ONLY public."customer_sms_messages" ADD CONSTRAINT "customer_sms_messages_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."customer_sms_messages" ADD CONSTRAINT "customer_sms_messages_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."food_spots" ADD CONSTRAINT "food_spots_barangay_id_fkey" FOREIGN KEY (barangay_id) REFERENCES barangays(id) ON DELETE RESTRICT;
ALTER TABLE ONLY public."food_spots" ADD CONSTRAINT "food_spots_category_id_fkey" FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."groupbuy_orders" ADD CONSTRAINT "groupbuy_orders_batch_id_fkey" FOREIGN KEY (batch_id) REFERENCES groupbuy_batches(id);
ALTER TABLE ONLY public."groupbuy_orders" ADD CONSTRAINT "groupbuy_orders_leader_id_fkey" FOREIGN KEY (leader_id) REFERENCES groupbuy_leaders(id);
ALTER TABLE ONLY public."inbound_packages" ADD CONSTRAINT "inbound_packages_stock_transfer_id_fkey" FOREIGN KEY (stock_transfer_id) REFERENCES stock_transfers(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."inbound_packages" ADD CONSTRAINT "inbound_packages_warehouse_id_fkey" FOREIGN KEY (warehouse_id) REFERENCES warehouses(id);
ALTER TABLE ONLY public."inbound_parcel_items" ADD CONSTRAINT "inbound_parcel_items_movement_id_fkey" FOREIGN KEY (movement_id) REFERENCES inventory_movements(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."inbound_parcel_items" ADD CONSTRAINT "inbound_parcel_items_parcel_id_fkey" FOREIGN KEY (parcel_id) REFERENCES inbound_parcels(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."inbound_parcel_items" ADD CONSTRAINT "inbound_parcel_items_po_item_id_fkey" FOREIGN KEY (po_item_id) REFERENCES purchase_order_items(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."inbound_parcel_items" ADD CONSTRAINT "inbound_parcel_items_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id);
ALTER TABLE ONLY public."inbound_parcels" ADD CONSTRAINT "inbound_parcels_package_id_fkey" FOREIGN KEY (package_id) REFERENCES inbound_packages(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."inbound_parcels" ADD CONSTRAINT "inbound_parcels_po_id_fkey" FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."inbound_parcels" ADD CONSTRAINT "inbound_parcels_supplier_id_fkey" FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."inventory_guardian_memory" ADD CONSTRAINT "inventory_guardian_memory_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."inventory_movements" ADD CONSTRAINT "inventory_movements_corrects_movement_id_fkey" FOREIGN KEY (corrects_movement_id) REFERENCES inventory_movements(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."inventory_movements" ADD CONSTRAINT "inventory_movements_po_item_id_fkey" FOREIGN KEY (po_item_id) REFERENCES purchase_order_items(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."inventory_movements" ADD CONSTRAINT "inventory_movements_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."inventory_movements" ADD CONSTRAINT "inventory_movements_warehouse_id_fkey" FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."messenger_ai_actions" ADD CONSTRAINT "messenger_ai_actions_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."messenger_ai_actions" ADD CONSTRAINT "messenger_ai_actions_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."messenger_ai_feedback_lessons" ADD CONSTRAINT "messenger_ai_feedback_lessons_action_id_fkey" FOREIGN KEY (action_id) REFERENCES messenger_ai_actions(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."messenger_link_suggestions" ADD CONSTRAINT "messenger_link_suggestions_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."messenger_product_aliases" ADD CONSTRAINT "messenger_product_aliases_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."messenger_shop_orders" ADD CONSTRAINT "messenger_shop_orders_converted_order_id_fkey" FOREIGN KEY (converted_order_id) REFERENCES orders(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."messenger_shop_orders" ADD CONSTRAINT "messenger_shop_orders_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."office_cash_ledger" ADD CONSTRAINT "office_cash_ledger_payment_id_fkey" FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."office_cash_ledger" ADD CONSTRAINT "office_cash_ledger_turnover_id_fkey" FOREIGN KEY (turnover_id) REFERENCES office_cash_turnovers(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."order_borrows" ADD CONSTRAINT "order_borrows_from_order_id_fkey" FOREIGN KEY (from_order_id) REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."order_borrows" ADD CONSTRAINT "order_borrows_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id);
ALTER TABLE ONLY public."order_borrows" ADD CONSTRAINT "order_borrows_to_order_id_fkey" FOREIGN KEY (to_order_id) REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."order_change_alerts" ADD CONSTRAINT "order_change_alerts_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."order_issue_messages" ADD CONSTRAINT "order_issue_messages_issue_id_fkey" FOREIGN KEY (issue_id) REFERENCES order_issues(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."order_issues" ADD CONSTRAINT "order_issues_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."order_issues" ADD CONSTRAINT "order_issues_po_id_fkey" FOREIGN KEY (po_id) REFERENCES purchase_orders(id);
ALTER TABLE ONLY public."order_issues" ADD CONSTRAINT "order_issues_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."order_items" ADD CONSTRAINT "order_items_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id);
ALTER TABLE ONLY public."order_logs" ADD CONSTRAINT "order_logs_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."order_pick_skips" ADD CONSTRAINT "order_pick_skips_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."order_priority_events" ADD CONSTRAINT "order_priority_events_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."order_priority_events" ADD CONSTRAINT "order_priority_events_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id);
ALTER TABLE ONLY public."order_ship_holds" ADD CONSTRAINT "order_ship_holds_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."orders" ADD CONSTRAINT "orders_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."out_of_stock_items" ADD CONSTRAINT "out_of_stock_items_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."out_of_stock_items" ADD CONSTRAINT "out_of_stock_items_report_id_fkey" FOREIGN KEY (report_id) REFERENCES out_of_stock_reports(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."payments" ADD CONSTRAINT "payments_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id);
ALTER TABLE ONLY public."pdd_box_scan_log" ADD CONSTRAINT "pdd_box_scan_log_package_id_fkey" FOREIGN KEY (package_id) REFERENCES inbound_packages(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."pdd_dispute_claims" ADD CONSTRAINT "pdd_dispute_claims_order_issue_id_fkey" FOREIGN KEY (order_issue_id) REFERENCES order_issues(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."pdd_dispute_claims" ADD CONSTRAINT "pdd_dispute_claims_package_id_fkey" FOREIGN KEY (package_id) REFERENCES inbound_packages(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."pdd_dispute_claims" ADD CONSTRAINT "pdd_dispute_claims_parcel_id_fkey" FOREIGN KEY (parcel_id) REFERENCES inbound_parcels(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."pdd_dispute_claims" ADD CONSTRAINT "pdd_dispute_claims_parcel_item_id_fkey" FOREIGN KEY (parcel_item_id) REFERENCES inbound_parcel_items(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."pdd_dispute_claims" ADD CONSTRAINT "pdd_dispute_claims_po_id_fkey" FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."pdd_dispute_claims" ADD CONSTRAINT "pdd_dispute_claims_po_item_id_fkey" FOREIGN KEY (po_item_id) REFERENCES purchase_order_items(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."pdd_dispute_claims" ADD CONSTRAINT "pdd_dispute_claims_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."pdd_product_links" ADD CONSTRAINT "pdd_product_links_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."pdd_sync_price_reviews" ADD CONSTRAINT "pdd_sync_price_reviews_po_id_fkey" FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."pdd_sync_price_reviews" ADD CONSTRAINT "pdd_sync_price_reviews_po_item_id_fkey" FOREIGN KEY (po_item_id) REFERENCES purchase_order_items(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."pdd_sync_price_reviews" ADD CONSTRAINT "pdd_sync_price_reviews_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."procurement_issue_messages" ADD CONSTRAINT "procurement_issue_messages_issue_id_fkey" FOREIGN KEY (issue_id) REFERENCES procurement_issues(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."procurement_issues" ADD CONSTRAINT "procurement_issues_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."procurement_receipt_scans" ADD CONSTRAINT "procurement_receipt_scans_supplier_id_fkey" FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."procurement_request_sources" ADD CONSTRAINT "procurement_request_sources_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."procurement_request_sources" ADD CONSTRAINT "procurement_request_sources_purchase_order_item_id_fkey" FOREIGN KEY (purchase_order_item_id) REFERENCES purchase_order_items(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."product_image_embeddings" ADD CONSTRAINT "product_image_embeddings_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."product_warehouse_stock" ADD CONSTRAINT "product_warehouse_stock_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."product_warehouse_stock" ADD CONSTRAINT "product_warehouse_stock_warehouse_id_fkey" FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE RESTRICT;
ALTER TABLE ONLY public."products" ADD CONSTRAINT "products_parent_id_fkey" FOREIGN KEY (parent_id) REFERENCES products(id);
ALTER TABLE ONLY public."provinces" ADD CONSTRAINT "provinces_region_id_fkey" FOREIGN KEY (region_id) REFERENCES regions(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."purchase_order_items" ADD CONSTRAINT "purchase_order_items_po_id_fkey" FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."purchase_order_items" ADD CONSTRAINT "purchase_order_items_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."purchase_order_items" ADD CONSTRAINT "purchase_order_items_supplier_id_fkey" FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."purchase_order_tracking_events" ADD CONSTRAINT "purchase_order_tracking_events_po_id_fkey" FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."purchase_receipt_lines" ADD CONSTRAINT "purchase_receipt_lines_photo_id_fkey" FOREIGN KEY (photo_id) REFERENCES purchase_receipt_photos(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."purchase_receipt_lines" ADD CONSTRAINT "purchase_receipt_lines_po_id_fkey" FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."purchase_receipt_lines" ADD CONSTRAINT "purchase_receipt_lines_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."purchase_receipt_lines" ADD CONSTRAINT "purchase_receipt_lines_receipt_id_fkey" FOREIGN KEY (receipt_id) REFERENCES purchase_receipts(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."purchase_receipt_photos" ADD CONSTRAINT "purchase_receipt_photos_receipt_id_fkey" FOREIGN KEY (receipt_id) REFERENCES purchase_receipts(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."purchase_receipts" ADD CONSTRAINT "purchase_receipts_supplier_id_fkey" FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."receipt_line_aliases" ADD CONSTRAINT "receipt_line_aliases_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."recount_requests" ADD CONSTRAINT "recount_requests_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id);
ALTER TABLE ONLY public."returns" ADD CONSTRAINT "returns_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id);
ALTER TABLE ONLY public."returns" ADD CONSTRAINT "returns_order_item_id_fkey" FOREIGN KEY (order_item_id) REFERENCES order_items(id);
ALTER TABLE ONLY public."returns" ADD CONSTRAINT "returns_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id);
ALTER TABLE ONLY public."shelf_stock_movements" ADD CONSTRAINT "shelf_stock_movements_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."staff_task_messages" ADD CONSTRAINT "staff_task_messages_task_id_fkey" FOREIGN KEY (task_id) REFERENCES staff_tasks(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."staff_tasks" ADD CONSTRAINT "staff_tasks_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_transfer_id_fkey" FOREIGN KEY (transfer_id) REFERENCES stock_transfers(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."stock_transfers" ADD CONSTRAINT "stock_transfers_from_warehouse_id_fkey" FOREIGN KEY (from_warehouse_id) REFERENCES warehouses(id);
ALTER TABLE ONLY public."stock_transfers" ADD CONSTRAINT "stock_transfers_to_warehouse_id_fkey" FOREIGN KEY (to_warehouse_id) REFERENCES warehouses(id);
ALTER TABLE ONLY public."store_credit_entries" ADD CONSTRAINT "store_credit_entries_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."store_credit_entries" ADD CONSTRAINT "store_credit_entries_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."store_credit_entries" ADD CONSTRAINT "store_credit_entries_payment_id_fkey" FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."supplier_flag_answers" ADD CONSTRAINT "supplier_flag_answers_flag_id_fkey" FOREIGN KEY (flag_id) REFERENCES supplier_stock_flags(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."supplier_flag_answers" ADD CONSTRAINT "supplier_flag_answers_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."supplier_return_events" ADD CONSTRAINT "supplier_return_events_return_id_fkey" FOREIGN KEY (return_id) REFERENCES supplier_returns(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."supplier_returns" ADD CONSTRAINT "supplier_returns_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id);
ALTER TABLE ONLY public."supplier_returns" ADD CONSTRAINT "supplier_returns_supplier_id_fkey" FOREIGN KEY (supplier_id) REFERENCES suppliers(id);
ALTER TABLE ONLY public."supplier_stock_flags" ADD CONSTRAINT "supplier_stock_flags_alt_product_id_fkey" FOREIGN KEY (alt_product_id) REFERENCES products(id) ON DELETE SET NULL;
ALTER TABLE ONLY public."supplier_stock_flags" ADD CONSTRAINT "supplier_stock_flags_product_id_fkey" FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE;
ALTER TABLE ONLY public."thread_participants" ADD CONSTRAINT "thread_participants_issue_id_fkey" FOREIGN KEY (issue_id) REFERENCES order_issues(id) ON DELETE CASCADE;

-- 7. Indexes (146)
CREATE INDEX IF NOT EXISTS agent_daily_logs_status_idx ON public.agent_daily_logs USING btree (status);
CREATE INDEX IF NOT EXISTS agent_daily_logs_user_date_idx ON public.agent_daily_logs USING btree (user_id, log_date DESC);
CREATE INDEX IF NOT EXISTS bus_ship_requests_customer_idx ON public.bus_ship_requests USING btree (customer_id);
CREATE INDEX IF NOT EXISTS bus_shipment_orders_order_idx ON public.bus_shipment_orders USING btree (order_id);
CREATE INDEX IF NOT EXISTS bus_shipments_open_idx ON public.bus_shipments USING btree (settled_at) WHERE (settled_at IS NULL);
CREATE INDEX IF NOT EXISTS bus_shipments_route_idx ON public.bus_shipments USING btree (bus_company, destination);
CREATE INDEX IF NOT EXISTS chat_followups_open_idx ON public.chat_followups USING btree (status, due_at);
CREATE INDEX IF NOT EXISTS idx_chat_followups_sent_attribution ON public.chat_followups USING btree (status, stage, sent_at DESC) WHERE (status = 'sent'::text);
CREATE UNIQUE INDEX IF NOT EXISTS chat_handover_watch_psid_transfer_uidx ON public.chat_handover_watch USING btree (psid, transfer_at);
CREATE INDEX IF NOT EXISTS chat_handover_watch_status_idx ON public.chat_handover_watch USING btree (status, transfer_at DESC);
CREATE INDEX IF NOT EXISTS chatbot_past_answers_answer_hash_idx ON public.chatbot_past_answers USING btree (answer_hash);
CREATE INDEX IF NOT EXISTS chatbot_past_answers_answered_at_idx ON public.chatbot_past_answers USING btree (answered_at);
CREATE INDEX IF NOT EXISTS idx_chatbot_replies_psid_created ON public.chatbot_replies USING btree (psid, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chatbot_replies_status_created ON public.chatbot_replies USING btree (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chatbot_replies_topic_verdict ON public.chatbot_replies USING btree (topic, verdict);
CREATE INDEX IF NOT EXISTS conversation_logs_ai_unanalyzed_idx ON public.conversation_logs USING btree (customer_psid, created_at DESC) WHERE ((sender_type = 'customer'::text) AND (ai_analyzed_at IS NULL));
CREATE INDEX IF NOT EXISTS conversation_logs_created_at_idx ON public.conversation_logs USING btree (created_at);
CREATE UNIQUE INDEX IF NOT EXISTS conversation_logs_fb_mid_uniq ON public.conversation_logs USING btree (((metadata ->> 'fb_mid'::text))) WHERE ((metadata ? 'fb_mid'::text) AND ((metadata ->> 'fb_mid'::text) IS NOT NULL));
CREATE INDEX IF NOT EXISTS conversation_logs_psid_created_idx ON public.conversation_logs USING btree (customer_psid, created_at);
CREATE INDEX IF NOT EXISTS idx_conv_logs_chatbot_unprocessed ON public.conversation_logs USING btree (customer_psid, created_at) WHERE (chatbot_processed_at IS NULL);
CREATE INDEX IF NOT EXISTS idx_conversation_logs_customer_psid ON public.conversation_logs USING btree (customer_psid);
CREATE INDEX IF NOT EXISTS idx_customer_assignment_logs_cust_created ON public.customer_assignment_logs USING btree (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS customer_carryovers_open_idx ON public.customer_carryovers USING btree (customer_id) WHERE (status = 'open'::text);
CREATE INDEX IF NOT EXISTS idx_customer_email_logs_created_at ON public.customer_email_logs USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_logs_direction ON public.customer_email_logs USING btree (direction);
CREATE INDEX IF NOT EXISTS idx_email_logs_recipient ON public.customer_email_logs USING btree (recipient_email);
CREATE INDEX IF NOT EXISTS customer_merges_psid_idx ON public.customer_merges USING btree (psid, created_at DESC);
CREATE INDEX IF NOT EXISTS customer_merges_target_idx ON public.customer_merges USING btree (target_customer_id);
CREATE INDEX IF NOT EXISTS customer_profiles_needs_refresh_idx ON public.customer_profiles USING btree (needs_refresh_at) WHERE (needs_refresh = true);
CREATE INDEX IF NOT EXISTS customer_profiles_next_action_idx ON public.customer_profiles USING btree (next_action_type, generated_at DESC);
CREATE INDEX IF NOT EXISTS customer_profiles_persona_idx ON public.customer_profiles USING btree (persona_type);
CREATE INDEX IF NOT EXISTS customer_return_events_return_idx ON public.customer_return_events USING btree (return_id, created_at);
CREATE INDEX IF NOT EXISTS idx_customer_return_events_created_at ON public.customer_return_events USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS customer_return_items_return_idx ON public.customer_return_items USING btree (return_id);
CREATE INDEX IF NOT EXISTS customer_returns_order_idx ON public.customer_returns USING btree (order_id);
CREATE INDEX IF NOT EXISTS customer_returns_replacement_idx ON public.customer_returns USING btree (replacement_order_id);
CREATE INDEX IF NOT EXISTS customer_returns_status_idx ON public.customer_returns USING btree (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_customer_returns_hold_until ON public.customer_returns USING btree (hold_until) WHERE ((status = 'open'::text) AND (hold_until IS NOT NULL));
CREATE INDEX IF NOT EXISTS idx_customer_sms_customer_created ON public.customer_sms_messages USING btree (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_customer_sms_outbound_daily ON public.customer_sms_messages USING btree (created_at DESC) WHERE ((direction = 'outbound'::text) AND (status = ANY (ARRAY['queued'::text, 'sent'::text, 'delivered'::text])));
CREATE INDEX IF NOT EXISTS idx_customer_sms_phone_created ON public.customer_sms_messages USING btree (phone_e164, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_customer_sms_provider_msg ON public.customer_sms_messages USING btree (provider_message_id) WHERE (provider_message_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_customer_sms_unread_inbound ON public.customer_sms_messages USING btree (created_at DESC) WHERE ((direction = 'inbound'::text) AND (is_read = false));
CREATE UNIQUE INDEX IF NOT EXISTS uidx_customer_sms_provider_event ON public.customer_sms_messages USING btree (provider_event_id) WHERE (provider_event_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_customers_assigned_agent_id ON public.customers USING btree (assigned_agent_id) WHERE (assigned_agent_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_customers_psid ON public.customers USING btree (psid);
CREATE INDEX IF NOT EXISTS idx_food_spots_barangay ON public.food_spots USING btree (barangay_id);
CREATE INDEX IF NOT EXISTS idx_food_spots_category ON public.food_spots USING btree (category_id);
CREATE INDEX IF NOT EXISTS idx_inbound_parcel_items_product_id ON public.inbound_parcel_items USING btree (product_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_inbound_parcel_items_parcel_po_item ON public.inbound_parcel_items USING btree (parcel_id, po_item_id) WHERE (po_item_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_inbound_parcels_china_tracking ON public.inbound_parcels USING btree (lower(TRIM(BOTH FROM china_tracking_no))) WHERE (china_tracking_no IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_inbound_parcels_package_id ON public.inbound_parcels USING btree (package_id);
CREATE INDEX IF NOT EXISTS idx_inbound_parcels_platform_order ON public.inbound_parcels USING btree (lower(TRIM(BOTH FROM platform_order_no))) WHERE (platform_order_no IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_inbound_parcels_po_id ON public.inbound_parcels USING btree (po_id);
CREATE UNIQUE INDEX IF NOT EXISTS inbound_parcels_po_china_no_uniq ON public.inbound_parcels USING btree (po_id, lower(TRIM(BOTH FROM china_tracking_no))) WHERE (china_tracking_no IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_inv_guardian_mem_created ON public.inventory_guardian_memory USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inv_guardian_mem_prod ON public.inventory_guardian_memory USING btree (product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_corrects ON public.inventory_movements USING btree (corrects_movement_id);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_performed_by ON public.inventory_movements USING btree (performed_by_id, "timestamp" DESC);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_po_item ON public.inventory_movements USING btree (po_item_id);
CREATE INDEX IF NOT EXISTS irregular_count_reviews_flagged_at ON public.irregular_count_reviews USING btree (flagged_at);
CREATE INDEX IF NOT EXISTS messenger_ad_referrals_psid_idx ON public.messenger_ad_referrals USING btree (customer_psid, created_at DESC);
CREATE INDEX IF NOT EXISTS messenger_ai_actions_accuracy_idx ON public.messenger_ai_actions USING btree (action_type, verdict);
CREATE INDEX IF NOT EXISTS messenger_ai_actions_assignee_idx ON public.messenger_ai_actions USING gin (assignee_ids);
CREATE INDEX IF NOT EXISTS messenger_ai_actions_psid_idx ON public.messenger_ai_actions USING btree (psid, created_at DESC);
CREATE INDEX IF NOT EXISTS messenger_ai_actions_status_idx ON public.messenger_ai_actions USING btree (status, created_at DESC);
CREATE INDEX IF NOT EXISTS messenger_ai_lessons_active_idx ON public.messenger_ai_feedback_lessons USING btree (active, action_type, created_at DESC);
CREATE INDEX IF NOT EXISTS messenger_chat_phones_phone_idx ON public.messenger_chat_phones USING btree (norm_phone, customer_psid);
CREATE INDEX IF NOT EXISTS messenger_link_suggestions_status_idx ON public.messenger_link_suggestions USING btree (status, score DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messenger_shop_orders_customer ON public.messenger_shop_orders USING btree (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messenger_shop_orders_psid_status ON public.messenger_shop_orders USING btree (psid, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messenger_shop_orders_status_created ON public.messenger_shop_orders USING btree (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient_created ON public.notifications USING btree (sales_person_name, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient_unread ON public.notifications USING btree (sales_person_name, created_at DESC) WHERE (is_read = false);
CREATE INDEX IF NOT EXISTS idx_office_cash_counts_counted_at ON public.office_cash_counts USING btree (counted_at DESC);
CREATE INDEX IF NOT EXISTS idx_office_cash_ledger_entry_date ON public.office_cash_ledger USING btree (entry_date DESC, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ux_office_cash_ledger_turnover ON public.office_cash_ledger USING btree (turnover_id) WHERE ((entry_type = 'owner_turnover'::text) AND (status = 'confirmed'::text));
CREATE UNIQUE INDEX IF NOT EXISTS ux_office_cash_ledger_walkin_payment ON public.office_cash_ledger USING btree (payment_id) WHERE ((entry_type = 'walkin_cash_in'::text) AND (status = 'confirmed'::text));
CREATE INDEX IF NOT EXISTS idx_office_cash_turnovers_status ON public.office_cash_turnovers USING btree (status, submitted_at DESC);
CREATE INDEX IF NOT EXISTS order_borrows_from_idx ON public.order_borrows USING btree (from_order_id, created_at);
CREATE INDEX IF NOT EXISTS order_borrows_to_idx ON public.order_borrows USING btree (to_order_id, created_at);
CREATE INDEX IF NOT EXISTS order_change_alerts_open_idx ON public.order_change_alerts USING btree (created_at DESC) WHERE (handled_at IS NULL);
CREATE INDEX IF NOT EXISTS order_change_alerts_order_idx ON public.order_change_alerts USING btree (order_id, created_at);
CREATE INDEX IF NOT EXISTS idx_order_issues_created_at ON public.order_issues USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_logs_created_at ON public.order_logs USING btree (created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS order_pick_skips_one_open ON public.order_pick_skips USING btree (order_id) WHERE (resolved_at IS NULL);
CREATE INDEX IF NOT EXISTS order_priority_events_kind_idx ON public.order_priority_events USING btree (kind, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS order_priority_events_one_paid_notice ON public.order_priority_events USING btree (order_id) WHERE (kind = 'paid_notice'::text);
CREATE INDEX IF NOT EXISTS order_priority_events_order_idx ON public.order_priority_events USING btree (order_id, created_at);
CREATE INDEX IF NOT EXISTS order_ship_holds_group ON public.order_ship_holds USING btree (group_id) WHERE (released_at IS NULL);
CREATE UNIQUE INDEX IF NOT EXISTS order_ship_holds_one_active ON public.order_ship_holds USING btree (order_id) WHERE (released_at IS NULL);
CREATE INDEX IF NOT EXISTS owner_uploads_kind_at ON public.owner_uploads USING btree (kind, uploaded_at DESC);
CREATE INDEX IF NOT EXISTS pancake_post_comments_post_idx ON public.pancake_post_comments USING btree (post_id, commented_at DESC);
CREATE INDEX IF NOT EXISTS pancake_post_comments_psid_idx ON public.pancake_post_comments USING btree (customer_psid, commented_at DESC);
CREATE INDEX IF NOT EXISTS pancake_post_comments_status_idx ON public.pancake_post_comments USING btree (status, commented_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_cashier_status ON public.payments USING btree (cashier_status) WHERE (cashier_status IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_payments_receiver_check_status ON public.payments USING btree (receiver_check_status) WHERE (receiver_check_status IS NOT NULL);
CREATE INDEX IF NOT EXISTS payments_reference_number_idx ON public.payments USING btree (reference_number) WHERE (reference_number IS NOT NULL);
CREATE INDEX IF NOT EXISTS payments_transfer_id_idx ON public.payments USING btree (transfer_id) WHERE (transfer_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS pdd_box_scan_log_package_idx ON public.pdd_box_scan_log USING btree (package_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pdd_dispute_claims_deadline ON public.pdd_dispute_claims USING btree (dispute_deadline_at);
CREATE INDEX IF NOT EXISTS idx_pdd_dispute_claims_package ON public.pdd_dispute_claims USING btree (package_id);
CREATE INDEX IF NOT EXISTS idx_pdd_dispute_claims_parcel_item ON public.pdd_dispute_claims USING btree (parcel_item_id);
CREATE INDEX IF NOT EXISTS idx_pdd_dispute_claims_status ON public.pdd_dispute_claims USING btree (status);
CREATE INDEX IF NOT EXISTS idx_pdd_product_links_product_id ON public.pdd_product_links USING btree (product_id);
CREATE INDEX IF NOT EXISTS idx_pdd_sync_price_reviews_platform_status ON public.pdd_sync_price_reviews USING btree (platform, status, kind, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pdd_sync_price_reviews_status_kind ON public.pdd_sync_price_reviews USING btree (status, kind, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_procurement_receipt_scans_status ON public.procurement_receipt_scans USING btree (status);
CREATE INDEX IF NOT EXISTS idx_procurement_receipt_scans_supplier ON public.procurement_receipt_scans USING btree (supplier_id);
CREATE INDEX IF NOT EXISTS idx_procurement_request_sources_item ON public.procurement_request_sources USING btree (purchase_order_item_id);
CREATE INDEX IF NOT EXISTS idx_procurement_request_sources_order ON public.procurement_request_sources USING btree (order_id);
CREATE INDEX IF NOT EXISTS idx_product_image_embeddings_hnsw ON public.product_image_embeddings USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS idx_product_image_embeddings_product_id ON public.product_image_embeddings USING btree (product_id);
CREATE INDEX IF NOT EXISTS idx_pws_product ON public.product_warehouse_stock USING btree (product_id);
CREATE INDEX IF NOT EXISTS idx_pws_warehouse ON public.product_warehouse_stock USING btree (warehouse_id);
CREATE INDEX IF NOT EXISTS products_search_idx ON public.products USING gin (search_vector);
CREATE INDEX IF NOT EXISTS products_trgm_desc_idx ON public.products USING gin (description gin_trgm_ops);
CREATE INDEX IF NOT EXISTS products_trgm_name_idx ON public.products USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS purchase_order_tracking_events_po_idx ON public.purchase_order_tracking_events USING btree (po_id, created_at);
CREATE INDEX IF NOT EXISTS purchase_orders_tracking_route_idx ON public.purchase_orders USING btree (tracking_route) WHERE (tracking_route IS NOT NULL);
CREATE INDEX IF NOT EXISTS purchase_receipt_lines_receipt_idx ON public.purchase_receipt_lines USING btree (receipt_id);
CREATE INDEX IF NOT EXISTS purchase_receipt_lines_status_idx ON public.purchase_receipt_lines USING btree (status);
CREATE INDEX IF NOT EXISTS purchase_receipts_created_at_idx ON public.purchase_receipts USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS recount_requests_open_idx ON public.recount_requests USING btree (status, created_at);
CREATE INDEX IF NOT EXISTS shelf_stock_movements_product_idx ON public.shelf_stock_movements USING btree (product_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS shelf_stock_movements_source_ref_key ON public.shelf_stock_movements USING btree (source_ref) WHERE (source_ref IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_staff_task_messages_created_at ON public.staff_task_messages USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS staff_task_messages_task_idx ON public.staff_task_messages USING btree (task_id, created_at);
CREATE INDEX IF NOT EXISTS staff_tasks_assignee_idx ON public.staff_tasks USING gin (assignee_ids);
CREATE INDEX IF NOT EXISTS staff_tasks_group_idx ON public.staff_tasks USING btree (group_id) WHERE (group_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS staff_tasks_kind_open_idx ON public.staff_tasks USING btree (kind, status) WHERE (kind = 'note'::text);
CREATE UNIQUE INDEX IF NOT EXISTS staff_tasks_open_owner_action_idx ON public.staff_tasks USING btree (order_id, kind) WHERE ((order_id IS NOT NULL) AND (status = 'open'::text) AND (kind = ANY (ARRAY['owner_cancel_request'::text, 'owner_refund'::text, 'owner_action'::text])));
CREATE UNIQUE INDEX IF NOT EXISTS staff_tasks_open_put_back_idx ON public.staff_tasks USING btree (order_id) WHERE ((kind = 'put_back'::text) AND (status = 'open'::text));
CREATE UNIQUE INDEX IF NOT EXISTS staff_tasks_open_source_notif_idx ON public.staff_tasks USING btree (source_notification_id, assigned_by_id) WHERE ((source_notification_id IS NOT NULL) AND (status = 'open'::text));
CREATE INDEX IF NOT EXISTS staff_tasks_order_idx ON public.staff_tasks USING btree (order_id) WHERE (order_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS staff_tasks_sender_idx ON public.staff_tasks USING gin (sender_ids) WHERE (sender_ids IS NOT NULL);
CREATE INDEX IF NOT EXISTS staff_tasks_status_idx ON public.staff_tasks USING btree (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sti_transfer ON public.stock_transfer_items USING btree (transfer_id);
CREATE INDEX IF NOT EXISTS idx_stock_transfers_created_at ON public.stock_transfers USING btree (created_at DESC);
CREATE INDEX IF NOT EXISTS supplier_flag_answers_flag_order_idx ON public.supplier_flag_answers USING btree (flag_id, order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS supplier_flag_answers_order_idx ON public.supplier_flag_answers USING btree (order_id);
CREATE INDEX IF NOT EXISTS supplier_return_events_return_idx ON public.supplier_return_events USING btree (return_id, created_at);
CREATE INDEX IF NOT EXISTS supplier_returns_product_idx ON public.supplier_returns USING btree (product_id);
CREATE INDEX IF NOT EXISTS supplier_returns_status_idx ON public.supplier_returns USING btree (status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS supplier_stock_flags_one_active ON public.supplier_stock_flags USING btree (product_id) WHERE (cleared_at IS NULL);
CREATE INDEX IF NOT EXISTS thread_participants_user_idx ON public.thread_participants USING btree (user_id);

-- 8. Functions (73)
CREATE OR REPLACE FUNCTION public.add_unlinked_product_to_package(p_package_id uuid, p_china_tracking_no text DEFAULT NULL::text, p_product_id uuid DEFAULT NULL::uuid, p_qty integer DEFAULT 1, p_warehouse_id uuid DEFAULT NULL::uuid, p_label_photo_path text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_staff_id uuid DEFAULT NULL::uuid, p_staff_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pkg public.inbound_packages%ROWTYPE;
  v_code text := NULLIF(trim(coalesce(p_china_tracking_no, '')), '');
  v_parcel public.inbound_parcels%ROWTYPE;
  v_item public.inbound_parcel_items%ROWTYPE;
  v_item_id uuid;
  v_target_qty integer;
  v_note text;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF p_product_id IS NULL THEN
    RAISE EXCEPTION 'Product is required';
  END IF;
  IF p_qty IS NULL OR p_qty <= 0 OR p_qty > 10000 THEN
    RAISE EXCEPTION 'Quantity must be between 1 and 10000';
  END IF;
  IF v_code IS NOT NULL AND (
    v_code !~ '^[A-Za-z0-9-]{6,32}$' OR length(regexp_replace(v_code, '[^0-9]', '', 'g')) < 4
  ) THEN
    RAISE EXCEPTION 'Invalid tracking barcode "%". Please scan or enter a valid tracking number.', v_code;
  END IF;

  SELECT * INTO v_pkg FROM public.inbound_packages WHERE id = p_package_id;
  IF v_pkg.id IS NULL THEN
    RAISE EXCEPTION 'Package not found';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.products p
    WHERE p.id = p_product_id
      AND COALESCE(p.name, '') NOT LIKE '[DELETED]%'
  ) THEN
    RAISE EXCEPTION 'Product not found or deleted';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.products c
    WHERE c.parent_id = p_product_id
      AND COALESCE(c.name, '') NOT LIKE '[DELETED]%'
  ) THEN
    RAISE EXCEPTION 'Product has variants — please select a specific variant';
  END IF;

  v_note := COALESCE(
    NULLIF(trim(coalesce(p_notes, '')), ''),
    'Direct product entry during unbox (no matched PO)'
  );

  IF v_code IS NOT NULL THEN
    SELECT * INTO v_parcel
    FROM public.inbound_parcels
    WHERE package_id = p_package_id
      AND lower(trim(coalesce(china_tracking_no, ''))) = lower(v_code)
    ORDER BY created_at ASC
    LIMIT 1;
  END IF;

  IF v_parcel.id IS NOT NULL THEN
    UPDATE public.inbound_parcels
    SET scanned_at = COALESCE(scanned_at, now()),
        label_photo_path = COALESCE(p_label_photo_path, label_photo_path),
        extra_notes = COALESCE(NULLIF(trim(coalesce(p_notes, '')), ''), extra_notes),
        updated_at = now()
    WHERE id = v_parcel.id
    RETURNING * INTO v_parcel;
  ELSE
    INSERT INTO public.inbound_parcels (
      china_tracking_no,
      platform,
      package_id,
      status,
      label_photo_path,
      scanned_at,
      is_extra_unlinked,
      extra_notes
    )
    VALUES (
      v_code,
      'Pinduoduo',
      p_package_id,
      'in_bag',
      p_label_photo_path,
      now(),
      true,
      v_note
    )
    RETURNING * INTO v_parcel;
  END IF;

  SELECT * INTO v_item
  FROM public.inbound_parcel_items
  WHERE parcel_id = v_parcel.id
    AND product_id = p_product_id
    AND po_item_id IS NULL
  LIMIT 1;

  IF v_item.id IS NOT NULL THEN
    v_item_id := v_item.id;
    v_target_qty := v_item.received_qty + p_qty;
    UPDATE public.inbound_parcel_items
    SET expected_qty = expected_qty + p_qty,
        updated_at = now()
    WHERE id = v_item_id;
  ELSE
    INSERT INTO public.inbound_parcel_items (
      parcel_id,
      po_item_id,
      product_id,
      expected_qty,
      received_qty,
      condition
    )
    VALUES (
      v_parcel.id,
      NULL,
      p_product_id,
      p_qty,
      0,
      'pending'
    )
    RETURNING id INTO v_item_id;
    v_target_qty := p_qty;
  END IF;

  PERFORM public.reconcile_parcel_item(
    v_item_id,
    v_target_qty,
    0,
    0,
    false,
    CASE WHEN p_label_photo_path IS NOT NULL THEN ARRAY[p_label_photo_path] ELSE NULL END,
    v_note,
    COALESCE(p_warehouse_id, v_pkg.warehouse_id),
    p_staff_id,
    p_staff_name
  );

  RETURN jsonb_build_object(
    'parcel_id', v_parcel.id,
    'parcel_item_id', v_item_id,
    'product_id', p_product_id,
    'received_qty', v_target_qty,
    'china_tracking_no', v_parcel.china_tracking_no
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.adjust_customer_store_credit(p_customer_id uuid, p_delta numeric, p_reason text, p_order_id uuid DEFAULT NULL::uuid, p_payment_id uuid DEFAULT NULL::uuid, p_created_by_name text DEFAULT NULL::text)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_delta numeric := ROUND(COALESCE(p_delta, 0), 2);
  v_before numeric := 0;
  v_after numeric := 0;
  v_applied numeric := 0;
  v_name text := NULLIF(TRIM(p_created_by_name), '');
  v_login_name text;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF NOT (public.jwt_staff_roles() && ARRAY['owner', 'admin', 'sales', 'inventory']) THEN
      RAISE EXCEPTION 'Not authorized to change store credit';
    END IF;
    SELECT NULLIF(TRIM(CONCAT_WS(' ', raw_user_meta_data->>'first_name', raw_user_meta_data->>'last_name')), '')
    INTO v_login_name
    FROM auth.users
    WHERE id = auth.uid();
    v_name := COALESCE(v_login_name, v_name);
  END IF;

  IF p_customer_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT ROUND(COALESCE(store_credit, 0), 2)
  INTO v_before
  FROM public.customers
  WHERE id = p_customer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer % not found', p_customer_id;
  END IF;

  IF ABS(v_delta) < 0.005 THEN
    RETURN v_before;
  END IF;

  -- Never below zero: a deduction larger than the balance takes only what is there.
  -- Callers that must take the full amount compare the returned balance.
  v_after := ROUND(GREATEST(0, v_before + v_delta), 2);
  v_applied := ROUND(v_after - v_before, 2);

  UPDATE public.customers
  SET store_credit = v_after
  WHERE id = p_customer_id;

  IF ABS(v_applied) >= 0.005 THEN
    INSERT INTO public.store_credit_entries (
      customer_id, amount, balance_after, reason, order_id, payment_id, created_by_name
    ) VALUES (
      p_customer_id, v_applied, v_after,
      COALESCE(NULLIF(TRIM(p_reason), ''), 'manual'),
      p_order_id, p_payment_id, v_name
    );
  END IF;

  RETURN v_after;
END;
$function$;

CREATE OR REPLACE FUNCTION public.bind_parcel_to_package(p_package_id uuid, p_tracking_or_order text DEFAULT NULL::text, p_po_id uuid DEFAULT NULL::uuid, p_label_photo_path text DEFAULT NULL::text, p_staff_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pkg public.inbound_packages%ROWTYPE;
  v_code text := NULLIF(trim(coalesce(p_tracking_or_order, '')), '');
  v_is_china_box boolean := v_code IS NOT NULL AND v_code !~ '^[0-9]{6}-[0-9]{12,18}$';
  v_parcel public.inbound_parcels%ROWTYPE;
  v_po public.purchase_orders%ROWTYPE;
  v_supplier_id uuid;
  v_item_count integer := 0;
  v_other_bag text;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT * INTO v_pkg FROM public.inbound_packages WHERE id = p_package_id;
  IF v_pkg.id IS NULL THEN
    RAISE EXCEPTION 'Package not found';
  END IF;

  IF p_po_id IS NOT NULL THEN
    IF v_is_china_box THEN
      -- Check if this exact China box on this PO is already locked in another opened bag
      SELECT pkg.ph_tracking_no INTO v_other_bag
      FROM public.inbound_parcels ip
      JOIN public.inbound_packages pkg ON pkg.id = ip.package_id
      WHERE ip.po_id = p_po_id
        AND lower(trim(coalesce(ip.china_tracking_no, ''))) = lower(v_code)
        AND public.pdd_parcel_bag_priority(ip.package_id, p_package_id) = 3
      LIMIT 1;

      IF v_other_bag IS NOT NULL THEN
        RAISE EXCEPTION 'This box is already in bag % (opened). Open that bag to count it, or use Receive Product.', v_other_bag;
      END IF;

      SELECT ip.* INTO v_parcel
      FROM public.inbound_parcels ip
      WHERE ip.po_id = p_po_id
        AND (
          lower(trim(coalesce(ip.china_tracking_no, ''))) = lower(v_code)
          OR ip.china_tracking_no IS NULL
        )
        AND public.pdd_parcel_bag_priority(ip.package_id, p_package_id) < 3
      ORDER BY
        (lower(trim(coalesce(ip.china_tracking_no, ''))) = lower(v_code)) DESC,
        public.pdd_parcel_bag_priority(ip.package_id, p_package_id),
        ip.created_at ASC
      LIMIT 1;
    ELSE
      SELECT ip.* INTO v_parcel
      FROM public.inbound_parcels ip
      WHERE ip.po_id = p_po_id
        AND public.pdd_parcel_bag_priority(ip.package_id, p_package_id) < 3
      ORDER BY public.pdd_parcel_bag_priority(ip.package_id, p_package_id), ip.created_at ASC
      LIMIT 1;
    END IF;

    IF v_parcel.id IS NULL THEN
      SELECT * INTO v_po FROM public.purchase_orders WHERE id = p_po_id;
      IF v_po.id IS NULL THEN
        RAISE EXCEPTION 'Purchase order not found';
      END IF;
      SELECT poi.supplier_id INTO v_supplier_id
      FROM public.purchase_order_items poi
      WHERE poi.po_id = p_po_id AND poi.supplier_id IS NOT NULL
      ORDER BY poi.created_at ASC
      LIMIT 1;

      INSERT INTO public.inbound_parcels (
        china_tracking_no, platform, platform_order_no, po_id, supplier_id,
        package_id, status, label_photo_path, scanned_at
      )
      VALUES (
        CASE WHEN v_is_china_box THEN v_code ELSE COALESCE(v_code, NULLIF(trim(v_po.tracking_no), '')) END,
        CASE WHEN v_po.tracking_route = 'local' THEN 'Shopee' ELSE 'Pinduoduo' END,
        NULLIF(trim(v_po.platform_order_no), ''),
        p_po_id,
        v_supplier_id,
        p_package_id,
        'in_bag',
        p_label_photo_path,
        now()
      )
      RETURNING * INTO v_parcel;
    END IF;
  ELSIF v_code IS NOT NULL THEN
    SELECT ip.* INTO v_parcel
    FROM public.inbound_parcels ip
    WHERE lower(trim(ip.china_tracking_no)) = lower(v_code)
       OR lower(trim(ip.platform_order_no)) = lower(v_code)
    ORDER BY public.pdd_parcel_bag_priority(ip.package_id, p_package_id), ip.created_at DESC
    LIMIT 1;

    IF v_parcel.id IS NOT NULL AND public.pdd_parcel_bag_priority(v_parcel.package_id, p_package_id) = 3 THEN
      SELECT ph_tracking_no INTO v_other_bag FROM public.inbound_packages WHERE id = v_parcel.package_id;
      RAISE EXCEPTION 'This box is already in bag % (opened). Open that bag to count it, or use Receive Product.', v_other_bag;
    END IF;
  END IF;

  IF v_parcel.id IS NULL THEN
    RAISE EXCEPTION 'No matching parcel or PO found for "%"', COALESCE(v_code, p_po_id::text, '');
  END IF;

  UPDATE public.inbound_parcels
  SET package_id = p_package_id,
      china_tracking_no = CASE
        WHEN china_tracking_no IS NULL AND v_code IS NOT NULL AND v_code !~ '^[0-9]{6}-[0-9]{12,18}$'
          THEN v_code
        ELSE china_tracking_no
      END,
      label_photo_path = COALESCE(p_label_photo_path, label_photo_path),
      status = CASE WHEN status = 'expected' THEN 'in_bag' ELSE status END,
      scanned_at = COALESCE(scanned_at, now()),
      updated_at = now()
  WHERE id = v_parcel.id
  RETURNING * INTO v_parcel;

  IF v_parcel.po_id IS NOT NULL THEN
    PERFORM public.pdd_add_open_po_lines_to_parcel(v_parcel.id);

    INSERT INTO public.purchase_order_tracking_events (po_id, stage, note, created_by_name)
    VALUES (
      v_parcel.po_id,
      'note',
      'Linked to PH bag ' || v_pkg.ph_tracking_no,
      COALESCE(p_staff_name, 'Inventory Staff')
    );
  END IF;

  SELECT count(*)::int INTO v_item_count
  FROM public.inbound_parcel_items
  WHERE parcel_id = v_parcel.id;

  RETURN jsonb_build_object(
    'parcel_id', v_parcel.id,
    'po_id', v_parcel.po_id,
    'item_count', v_item_count
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.change_shelf_stock(p_product_id uuid, p_qty integer, p_event text, p_source_ref text DEFAULT NULL::text, p_order_id uuid DEFAULT NULL::uuid, p_order_item_id uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text, p_actor text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_balance integer;
begin
  if p_source_ref is not null
     and exists (select 1 from shelf_stock_movements where source_ref = p_source_ref) then
    select shelf_stock into v_balance from products where id = p_product_id;
    return v_balance;
  end if;

  begin
    update products set shelf_stock = coalesce(shelf_stock, 0) + p_qty
      where id = p_product_id
      returning shelf_stock into v_balance;
    if not found then
      raise exception 'Product % not found', p_product_id;
    end if;

    insert into shelf_stock_movements
      (product_id, qty_change, balance_after, event_type, order_id, order_item_id, source_ref, reason, performed_by_name)
    values
      (p_product_id, p_qty, v_balance, p_event, p_order_id, p_order_item_id, p_source_ref, p_reason, p_actor);
  exception when unique_violation then
    -- The same event arrived twice at the same moment: keep the first.
    select shelf_stock into v_balance from products where id = p_product_id;
  end;

  return v_balance;
end;
$function$;

CREATE OR REPLACE FUNCTION public.chat_followup_candidates(min_age interval DEFAULT '02:00:00'::interval, max_age interval DEFAULT '24:00:00'::interval)
 RETURNS TABLE(customer_psid text, customer_name text, last_customer_at timestamp with time zone, last_page_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with c as (
    select l.customer_psid, max(l.created_at) as last_customer_at, max(l.customer_name) as customer_name
    from conversation_logs l
    where l.sender_type = 'customer'
      and l.created_at > now() - max_age
      and l.message_text !~* '^\s*\[system\]'
      and l.message_text !~* '^\s*(your ai agent|you took over)'
    group by l.customer_psid
  ), p as (
    select l.customer_psid, max(l.created_at) as last_page_at
    from conversation_logs l
    join c on c.customer_psid = l.customer_psid
    where l.sender_type <> 'customer'
      and l.created_at > c.last_customer_at
      and coalesce(l.metadata->>'source', '') <> 'crm_followup'
      and l.message_text !~* '^\s*(your ai agent|you took over|this chat was assigned|lead stage|you are responding|messenger automatically|\[system\])'
      and l.message_text !~* 'replied to your automated welcome message'
      and l.message_text !~* '^hi [^!,]{0,80}[!,]\s*(please let us know|we wanted to follow up|meron po ba kayong additional)'
      and l.message_text !~* 'click "get updates"'
    group by l.customer_psid
  )
  select c.customer_psid, c.customer_name, c.last_customer_at, p.last_page_at
  from c join p on p.customer_psid = c.customer_psid
  where c.last_customer_at < now() - min_age;
$function$;

CREATE OR REPLACE FUNCTION public.claim_messenger_ai_autoscan(min_interval_seconds integer DEFAULT 90)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_scan_enabled BOOLEAN;
  v_last_scan TIMESTAMPTZ;
  v_interval INT := GREATEST(30, COALESCE(min_interval_seconds, 90));
BEGIN
  -- Serialize concurrent polls across serverless instances.
  PERFORM pg_advisory_xact_lock(728194620);

  SELECT EXISTS (
    SELECT 1
    FROM public.messenger_ai_action_rules
    WHERE enabled = TRUE
      AND (auto_scan_enabled = TRUE OR show_sales_popup = TRUE)
  ) INTO v_scan_enabled;

  IF NOT COALESCE(v_scan_enabled, FALSE) THEN
    RETURN FALSE;
  END IF;

  SELECT MAX(last_auto_scan_at)
  FROM public.messenger_ai_action_rules
  INTO v_last_scan;

  IF v_last_scan IS NOT NULL AND v_last_scan > NOW() - make_interval(secs => v_interval) THEN
    RETURN FALSE;
  END IF;

  UPDATE public.messenger_ai_action_rules
  SET last_auto_scan_at = NOW()
  WHERE action_type IS NOT NULL;

  RETURN TRUE;
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_package_unbox(p_package_id uuid, p_staff_name text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pkg public.inbound_packages%ROWTYPE;
  v_missing_parcel record;
  v_missing_item record;
  v_missing_count integer := 0;
  v_has_discrepancy boolean := false;
  v_claim_ids uuid[] := '{}';
  v_claim_id uuid;
  v_issue_id uuid;
  v_unit_cost numeric := 0;
  v_delivered timestamptz;
  v_deadline timestamptz;
  v_pkg_status text;
  v_u2_id uuid;
  v_good_pieces integer := 0;
  v_handoff_status text := 'none';
  v_pending_item record;
  v_rec jsonb;
  v_short_lines integer := 0;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT * INTO v_pkg FROM public.inbound_packages WHERE id = p_package_id FOR UPDATE;
  IF v_pkg.id IS NULL THEN
    RAISE EXCEPTION 'Package not found';
  END IF;

  v_delivered := COALESCE(v_pkg.delivered_at, now());
  v_deadline := v_delivered + interval '7 days';

  PERFORM public.pdd_sync_pending_bag_lines(p_package_id);

  FOR v_pending_item IN
    SELECT ipi.id
    FROM public.inbound_parcel_items ipi
    JOIN public.inbound_parcels ip ON ip.id = ipi.parcel_id
    WHERE ip.package_id = p_package_id
      AND ipi.condition = 'pending'
      AND NOT ipi.is_split_waiting
      AND ipi.expected_qty > 0
      AND EXISTS (
        SELECT 1 FROM public.inbound_parcel_items o
        WHERE o.parcel_id = ip.id
          AND (o.condition <> 'pending' OR o.received_qty > 0 OR o.damaged_qty > 0 OR o.wrong_item_qty > 0 OR o.is_split_waiting)
      )
  LOOP
    v_rec := public.reconcile_parcel_item(
      v_pending_item.id, 0, 0, 0, false, NULL,
      'Not counted when the bag was completed: none found',
      NULL, NULL, COALESCE(p_staff_name, 'Inventory Staff')
    );
    v_short_lines := v_short_lines + 1;
    IF v_rec->>'claim_id' IS NOT NULL THEN
      v_claim_ids := array_append(v_claim_ids, (v_rec->>'claim_id')::uuid);
    END IF;
  END LOOP;

  FOR v_missing_parcel IN
    SELECT ip.*
    FROM public.inbound_parcels ip
    WHERE ip.package_id = p_package_id
      AND ip.status <> 'missing_from_bag'
      AND EXISTS (SELECT 1 FROM public.inbound_parcel_items ipi WHERE ipi.parcel_id = ip.id)
      AND NOT EXISTS (
        SELECT 1 FROM public.inbound_parcel_items ipi
        WHERE ipi.parcel_id = ip.id
          AND (ipi.condition <> 'pending' OR ipi.received_qty > 0 OR ipi.damaged_qty > 0 OR ipi.wrong_item_qty > 0 OR ipi.is_split_waiting)
      )
  LOOP
    v_missing_count := v_missing_count + 1;

    UPDATE public.inbound_parcels
    SET status = 'missing_from_bag',
        updated_at = now()
    WHERE id = v_missing_parcel.id;

    FOR v_missing_item IN
      SELECT ipi.*, poi.unit_cost
      FROM public.inbound_parcel_items ipi
      LEFT JOIN public.purchase_order_items poi ON poi.id = ipi.po_item_id
      WHERE ipi.parcel_id = v_missing_parcel.id
    LOOP
      v_unit_cost := COALESCE(v_missing_item.unit_cost, 0);
      v_issue_id := NULL;

      IF v_missing_parcel.po_id IS NOT NULL THEN
        INSERT INTO public.order_issues (issue_type, po_id, product_id, status, reported_by_name)
        VALUES ('purchase_discrepancy', v_missing_parcel.po_id, v_missing_item.product_id, 'open', COALESCE(p_staff_name, 'Inventory Staff'))
        RETURNING id INTO v_issue_id;

        INSERT INTO public.order_issue_messages (issue_id, sender_role, sender_name, message, requires_attention)
        VALUES (
          v_issue_id,
          'inventory',
          COALESCE(p_staff_name, 'Inventory Staff'),
          format('Missing from PH bag %s: expected %s pcs never found in bag.', v_pkg.ph_tracking_no, v_missing_item.expected_qty),
          true
        );
      END IF;

      INSERT INTO public.pdd_dispute_claims (
        order_issue_id, po_id, po_item_id, parcel_id, parcel_item_id, package_id, product_id,
        platform, platform_order_no, china_tracking_no, ph_tracking_no,
        claim_type, fault_party, expected_qty, received_qty, affected_qty,
        estimated_loss_php, proof_photo_paths, delivered_at, dispute_deadline_at,
        status, dispute_notes, created_by_name
      )
      VALUES (
        v_issue_id, v_missing_parcel.po_id, v_missing_item.po_item_id, v_missing_parcel.id, v_missing_item.id, p_package_id, v_missing_item.product_id,
        COALESCE(NULLIF(trim(v_missing_parcel.platform), ''), NULLIF(trim(v_pkg.platform), ''), 'Pinduoduo'),
        v_missing_parcel.platform_order_no, v_missing_parcel.china_tracking_no, v_pkg.ph_tracking_no,
        'missing_from_bag', 'consolidator_ph', v_missing_item.expected_qty, 0, v_missing_item.expected_qty,
        ROUND(v_unit_cost * v_missing_item.expected_qty, 2),
        CASE WHEN v_pkg.outer_photo_path IS NOT NULL THEN ARRAY[v_pkg.outer_photo_path] ELSE '{}'::text[] END,
        v_delivered, v_deadline,
        'open', COALESCE(NULLIF(trim(p_notes), ''), 'Parcel expected in PH bag but missing on unbox'),
        COALESCE(p_staff_name, 'Inventory Staff')
      )
      RETURNING id INTO v_claim_id;

      v_claim_ids := array_append(v_claim_ids, v_claim_id);
    END LOOP;

    IF v_missing_parcel.po_id IS NOT NULL THEN
      INSERT INTO public.purchase_order_tracking_events (po_id, stage, note, created_by_name)
      VALUES (
        v_missing_parcel.po_id,
        'note',
        'Flagged missing from PH bag ' || v_pkg.ph_tracking_no,
        COALESCE(p_staff_name, 'Inventory Staff')
      );
    END IF;
  END LOOP;

  SELECT EXISTS (
    SELECT 1 FROM public.inbound_parcels
    WHERE package_id = p_package_id
      AND status IN ('discrepancy', 'missing_from_bag', 'partial_split')
  ) INTO v_has_discrepancy;

  v_pkg_status := CASE WHEN v_missing_count > 0 OR v_has_discrepancy THEN 'discrepancy' ELSE 'completed' END;

  SELECT id INTO v_u2_id FROM public.warehouses WHERE code = 'UNIT2' LIMIT 1;
  SELECT COALESCE(SUM(ipi.received_qty), 0)::int INTO v_good_pieces
  FROM public.inbound_parcel_items ipi
  JOIN public.inbound_parcels ip ON ip.id = ipi.parcel_id
  WHERE ip.package_id = p_package_id;

  IF v_pkg.handoff_status = 'transferred_to_3c' THEN
    v_handoff_status := 'transferred_to_3c';
  ELSIF v_u2_id IS NOT NULL AND v_pkg.warehouse_id = v_u2_id AND v_good_pieces > 0 THEN
    v_handoff_status := 'ready_for_3c';
  ELSE
    v_handoff_status := 'none';
  END IF;

  UPDATE public.inbound_packages
  SET status = v_pkg_status,
      handoff_status = v_handoff_status,
      completed_at = now(),
      notes = COALESCE(NULLIF(trim(p_notes), ''), notes),
      updated_at = now()
  WHERE id = p_package_id;

  RETURN jsonb_build_object(
    'package_id', p_package_id,
    'status', v_pkg_status,
    'handoff_status', v_handoff_status,
    'missing_parcels_count', v_missing_count,
    'short_lines_count', v_short_lines,
    'created_claim_ids', to_jsonb(v_claim_ids)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.customer_name_match(a text, b text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
  a_words text[] := STRING_TO_ARRAY(COALESCE(a, ''), ' ');
  b_words text[] := STRING_TO_ARRAY(COALESCE(b, ''), ' ');
  a_first text := COALESCE(a_words[1], '');
  a_last text := CASE WHEN CARDINALITY(a_words) >= 2 THEN a_words[CARDINALITY(a_words)] ELSE '' END;
  b_first text := COALESCE(b_words[1], '');
  b_last text := CASE WHEN CARDINALITY(b_words) >= 2 THEN b_words[CARDINALITY(b_words)] ELSE '' END;
BEGIN
  IF COALESCE(a, '') = '' OR COALESCE(b, '') = '' THEN RETURN NULL; END IF;
  IF a = b THEN RETURN 'exact'; END IF;
  IF a_last <> '' AND b_last <> '' AND a_first = b_first AND a_last = b_last THEN RETURN 'similar'; END IF;
  IF LENGTH(a_last) >= 4 AND LENGTH(a_first) >= 3 AND b LIKE '%' || a_last || '%' AND b LIKE a_first || '%' THEN RETURN 'similar'; END IF;
  RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.execute_stock_transfer(p_from_warehouse_id uuid, p_to_warehouse_id uuid, p_items jsonb, p_notes text DEFAULT NULL::text, p_created_by text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_transfer_id UUID;
    v_transfer_num TEXT;
    v_from_name TEXT;
    v_to_name TEXT;
    v_item JSONB;
    v_prod_id UUID;
    v_qty INTEGER;
    v_prod_name TEXT;
    v_unit_cost NUMERIC;
BEGIN
    SELECT name INTO v_from_name FROM public.warehouses WHERE id = p_from_warehouse_id;
    SELECT name INTO v_to_name FROM public.warehouses WHERE id = p_to_warehouse_id;
    
    v_transfer_num := 'TRF-' || to_char(now(), 'YYYYMMDD-HH24MISS');

    -- Create Transfer Header
    INSERT INTO public.stock_transfers (
        transfer_number,
        from_warehouse_id,
        to_warehouse_id,
        notes,
        created_by
    ) VALUES (
        v_transfer_num,
        p_from_warehouse_id,
        p_to_warehouse_id,
        p_notes,
        p_created_by
    ) RETURNING id INTO v_transfer_id;

    -- Process Each Item
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_prod_id := (v_item->>'productId')::UUID;
        v_qty := (v_item->>'quantity')::INTEGER;

        IF v_qty > 0 THEN
            -- 1. Deduct from source warehouse
            PERFORM public.increment_warehouse_stock(v_prod_id, p_from_warehouse_id, -v_qty);

            -- 2. Add to destination warehouse
            PERFORM public.increment_warehouse_stock(v_prod_id, p_to_warehouse_id, v_qty);

            -- 3. Record transfer item
            INSERT INTO public.stock_transfer_items (transfer_id, product_id, quantity)
            VALUES (v_transfer_id, v_prod_id, v_qty);

            -- 4. Get product details for movement logging
            SELECT name, initial_unit_cost INTO v_prod_name, v_unit_cost 
            FROM public.products WHERE id = v_prod_id;

            -- 5. Insert movement log (net change 0, documents transfer)
            INSERT INTO public.inventory_movements (
                product_id,
                quantity_change,
                movement_type,
                timestamp,
                reason,
                unit_cost
            ) VALUES (
                v_prod_id,
                0,
                'transfer',
                now(),
                'Internal Transfer (' || v_from_name || ' -> ' || v_to_name || '): ' || v_qty || ' pcs. Ref #' || v_transfer_num,
                COALESCE(v_unit_cost, 0)
            );
        END IF;
    END LOOP;

    RETURN v_transfer_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.extract_meta_assigned_agent(msg text)
 RETURNS TABLE(meta_name text, assign_source text)
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
  v_trimmed text;
  v_match text[];
BEGIN
  IF msg IS NULL THEN
    RETURN;
  END IF;
  v_trimmed := btrim(msg);

  v_match := regexp_match(v_trimmed, '^This chat was assigned to (.+?) through an automation\.?$', 'i');
  IF v_match IS NOT NULL AND btrim(v_match[1]) <> '' THEN
    meta_name := btrim(v_match[1]);
    assign_source := 'meta_auto';
    RETURN NEXT;
    RETURN;
  END IF;

  v_match := regexp_match(v_trimmed, '^.+? assigned this conversation to (.+?)\.?$', 'i');
  IF v_match IS NOT NULL AND btrim(v_match[1]) <> '' THEN
    meta_name := btrim(v_match[1]);
    assign_source := 'meta_manual';
    RETURN NEXT;
    RETURN;
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.extract_ph_phones(p_text text)
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT COALESCE(
    ARRAY(
      SELECT DISTINCT norm
      FROM (
        SELECT public.normalize_ph_phone(m[1]) AS norm
        FROM regexp_matches(
          REGEXP_REPLACE(COALESCE(p_text, ''), '([^0-9])', '\1\1', 'g'),
          '(?:^|[^0-9])((?:\+?63|0063|0)?[[:space:]\-\.\(]*9[0-9]{2}[[:space:]\-\.\)]*[0-9]{3}[[:space:]\-\.]*[0-9]{4})(?:[^0-9]|$)',
          'g'
        ) AS m
      ) sub
      WHERE norm <> ''
    ),
    '{}'::text[]
  );
$function$;

CREATE OR REPLACE FUNCTION public.find_matching_chats_for_customer(p_customer_id uuid, p_name text DEFAULT NULL::text, p_phone text DEFAULT NULL::text)
 RETURNS TABLE(psid text, chat_customer_id uuid, chat_customer_name text, mobile_number text, location_city text, last_message text, last_message_at timestamp with time zone, match_type text, phone_match boolean, name_match text, chat_order_count bigint, chat_store_credit numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_norm_name text := public.normalize_customer_name(p_name);
  v_norm_phone text := public.normalize_ph_phone(p_phone);
BEGIN
  IF v_norm_name = '' AND v_norm_phone = '' THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH phone_psids AS (
    SELECT mcp.customer_psid
    FROM public.messenger_chat_phones mcp
    WHERE v_norm_phone <> '' AND mcp.norm_phone = v_norm_phone
  ),
  scored AS (
    SELECT c.id AS cid, c.psid AS cpsid, c.full_name AS cname, c.mobile_number AS cmobile,
      COALESCE(c.location_city, c.city) AS cloc,
      COALESCE(c.store_credit, 0) AS ccredit,
      (
        (v_norm_phone <> '' AND public.normalize_ph_phone(c.mobile_number) = v_norm_phone)
        OR EXISTS (SELECT 1 FROM phone_psids pp WHERE pp.customer_psid = c.psid)
      ) AS is_phone,
      public.customer_name_match(v_norm_name, public.normalize_customer_name(c.full_name)) AS name_m
    FROM public.customers c
    WHERE c.psid IS NOT NULL AND TRIM(c.psid) <> ''
      AND (p_customer_id IS NULL OR c.id <> p_customer_id)
      AND NOT EXISTS (SELECT 1 FROM public.chat_match_dismissals d WHERE d.psid = c.psid AND d.customer_id = p_customer_id)
      AND (
        (v_norm_phone <> '' AND public.normalize_ph_phone(c.mobile_number) = v_norm_phone)
        OR EXISTS (SELECT 1 FROM phone_psids pp WHERE pp.customer_psid = c.psid)
        OR (c.full_name IS NOT NULL AND TRIM(c.full_name) <> '' AND c.full_name NOT LIKE 'Customer-%'
            AND public.customer_name_match(v_norm_name, public.normalize_customer_name(c.full_name)) IS NOT NULL)
      )
  )
  SELECT s.cpsid, s.cid, s.cname, s.cmobile, s.cloc,
    latest_log.message_text, latest_log.created_at,
    CASE WHEN s.is_phone OR s.name_m = 'exact' THEN 'exact' ELSE 'similar' END,
    s.is_phone, s.name_m,
    (SELECT COUNT(*) FROM public.orders o WHERE o.customer_id = s.cid),
    s.ccredit
  FROM scored s
  LEFT JOIN LATERAL (
    SELECT cl.message_text, cl.created_at FROM public.conversation_logs cl
    WHERE cl.customer_psid = s.cpsid ORDER BY cl.created_at DESC LIMIT 1
  ) latest_log ON true
  ORDER BY s.is_phone DESC,
    (s.is_phone AND s.name_m IS NOT NULL) DESC,
    CASE WHEN s.is_phone OR s.name_m = 'exact' THEN 0 ELSE 1 END,
    latest_log.created_at DESC NULLS LAST
  LIMIT 5;
END;
$function$;

CREATE OR REPLACE FUNCTION public.find_matching_customers_for_chat(p_psid text, p_name text DEFAULT NULL::text, p_phone text DEFAULT NULL::text)
 RETURNS TABLE(id uuid, psid text, full_name text, mobile_number text, address_line text, city text, province text, barangay text, suki_tier text, store_credit numeric, order_count bigint, total_spent numeric, match_type text, phone_match boolean, name_match text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_norm_name text := public.normalize_customer_name(p_name);
  v_norm_phone text := public.normalize_ph_phone(p_phone);
  v_chat_phones text[];
BEGIN
  IF v_norm_name LIKE 'customer-%' OR v_norm_name = 'customer test' THEN
    v_norm_name := '';
  END IF;

  SELECT COALESCE(ARRAY_AGG(DISTINCT mcp.norm_phone), '{}'::text[])
  INTO v_chat_phones
  FROM public.messenger_chat_phones mcp
  WHERE mcp.customer_psid = p_psid;

  IF v_norm_phone <> '' AND NOT (v_norm_phone = ANY(v_chat_phones)) THEN
    v_chat_phones := array_append(v_chat_phones, v_norm_phone);
  END IF;

  IF v_norm_name = '' AND CARDINALITY(v_chat_phones) = 0 THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH scored AS (
    SELECT c.id AS cid, c.psid AS cpsid, c.full_name AS cname, c.mobile_number AS cmobile,
      c.address_line AS caddr, c.city AS ccity, c.province AS cprov, c.barangay AS cbrgy,
      c.suki_tier AS ctier, c.store_credit AS ccredit,
      (CARDINALITY(v_chat_phones) > 0 AND public.normalize_ph_phone(c.mobile_number) = ANY(v_chat_phones)) AS is_phone,
      public.customer_name_match(v_norm_name, public.normalize_customer_name(c.full_name)) AS name_m
    FROM public.customers c
    WHERE c.psid IS NULL
      AND c.full_name IS NOT NULL AND TRIM(c.full_name) <> '' AND c.full_name NOT LIKE 'Customer-%'
      AND NOT EXISTS (SELECT 1 FROM public.chat_match_dismissals d WHERE d.psid = p_psid AND d.customer_id = c.id)
  )
  SELECT s.cid, s.cpsid, s.cname, s.cmobile, s.caddr, s.ccity, s.cprov, s.cbrgy, s.ctier, s.ccredit,
    COUNT(o.id),
    COALESCE(SUM(o.total_amount) FILTER (WHERE COALESCE(o.status, '') NOT IN ('Cancelled', 'Returned')), 0),
    CASE WHEN s.is_phone OR s.name_m = 'exact' THEN 'exact' ELSE 'similar' END,
    s.is_phone,
    s.name_m
  FROM scored s
  LEFT JOIN public.orders o ON o.customer_id = s.cid
  WHERE s.is_phone OR s.name_m IS NOT NULL
  GROUP BY s.cid, s.cpsid, s.cname, s.cmobile, s.caddr, s.ccity, s.cprov, s.cbrgy, s.ctier, s.ccredit, s.is_phone, s.name_m
  ORDER BY (s.is_phone AND s.name_m IS NOT NULL) DESC,
    CASE WHEN s.is_phone OR s.name_m = 'exact' THEN 0 ELSE 1 END,
    COUNT(o.id) DESC
  LIMIT 5;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_all_users()
 RETURNS TABLE(id uuid, email character varying, raw_user_meta_data jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and coalesce((auth.jwt() -> 'app_metadata')::text, '') !~* '"(owner|admin)"' then
    raise exception 'Access Denied';
  end if;
  return query select au.id, au.email, au.raw_user_meta_data from auth.users au;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_product_family_sales_90d()
 RETURNS TABLE(root_id uuid, order_lines bigint, total_qty bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH lines AS (
    SELECT
      CASE
        WHEN p.parent_id IS NULL THEN p.id
        WHEN pp.id IS NOT NULL AND pp.parent_id IS NULL THEN pp.id
        WHEN pp.id IS NOT NULL AND ppp.id IS NOT NULL AND ppp.parent_id IS NULL THEN ppp.id
        ELSE p.id
      END AS root_id,
      oi.quantity
    FROM public.order_items oi
    JOIN public.orders o ON o.id = oi.order_id
    JOIN public.products p ON p.id = oi.product_id
    LEFT JOIN public.products pp
      ON pp.id = p.parent_id
     AND pp.name NOT ILIKE '[DELETED]%' AND pp.name NOT ILIKE '[ARCHIVED]%'
    LEFT JOIN public.products ppp
      ON ppp.id = pp.parent_id
     AND ppp.name NOT ILIKE '[DELETED]%' AND ppp.name NOT ILIKE '[ARCHIVED]%'
    WHERE o.order_date >= CURRENT_DATE - 90
      AND o.status IS DISTINCT FROM 'Cancelled'
  )
  SELECT root_id, COUNT(*)::bigint, COALESCE(SUM(quantity), 0)::bigint
  FROM lines
  GROUP BY root_id;
$function$;

CREATE OR REPLACE FUNCTION public.get_unprofiled_order_customers(p_limit integer DEFAULT 5000)
 RETURNS TABLE(customer_id uuid, psid text, order_count bigint, total_spend numeric, last_order_at timestamp with time zone)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    c.id as customer_id,
    c.psid,
    count(o.id) as order_count,
    coalesce(sum(o.total_amount) filter (where coalesce(o.status, '') not in ('Cancelled', 'Returned')), 0) as total_spend,
    max(coalesce(o.order_date, o.created_at)) as last_order_at
  from public.orders o
  join public.customers c on c.id = o.customer_id
  left join public.customer_profiles cp on cp.customer_id = c.id
  where cp.id is null
  group by c.id, c.psid
  order by
    (c.psid is not null and trim(c.psid) <> '') desc,
    coalesce(sum(o.total_amount) filter (where coalesce(o.status, '') not in ('Cancelled', 'Returned')), 0) desc,
    max(coalesce(o.order_date, o.created_at)) desc
  limit greatest(1, least(coalesce(p_limit, 5000), 10000));
$function$;

CREATE OR REPLACE FUNCTION public.increment_stock(p_product_id uuid, qty numeric, new_unit_cost numeric DEFAULT NULL::numeric)
 RETURNS numeric
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_hub_id uuid;
    v_new_total numeric;
BEGIN
    -- 1. Identify Fulfillment Hub (Unit 1)
    SELECT id INTO v_hub_id FROM public.warehouses WHERE is_fulfillment_hub = true LIMIT 1;

    IF v_hub_id IS NOT NULL THEN
        -- 2. Update stock for Unit 1
        INSERT INTO public.product_warehouse_stock (product_id, warehouse_id, stock_level)
        VALUES (p_product_id, v_hub_id, qty::integer)
        ON CONFLICT (product_id, warehouse_id)
        DO UPDATE SET 
            stock_level = public.product_warehouse_stock.stock_level + qty::integer,
            updated_at = now();
    ELSE
        -- Fallback: update products directly if no hub defined
        UPDATE public.products
        SET stock_level = coalesce(stock_level, 0) + qty::integer
        WHERE id = p_product_id;
    END IF;

    -- 3. Update cost if provided
    IF new_unit_cost IS NOT NULL AND new_unit_cost > 0 THEN
        UPDATE public.products
        SET initial_unit_cost = new_unit_cost
        WHERE id = p_product_id;
    END IF;

    -- 4. Return new total stock
    SELECT stock_level INTO v_new_total FROM public.products WHERE id = p_product_id;
    RETURN coalesce(v_new_total, 0);
END;
$function$;

CREATE OR REPLACE FUNCTION public.increment_warehouse_stock(p_product_id uuid, p_warehouse_id uuid, p_qty integer, p_new_unit_cost numeric DEFAULT NULL::numeric)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_new_stock INTEGER;
BEGIN
    -- Ensure row exists
    INSERT INTO public.product_warehouse_stock (product_id, warehouse_id, stock_level)
    VALUES (p_product_id, p_warehouse_id, p_qty)
    ON CONFLICT (product_id, warehouse_id)
    DO UPDATE SET 
        stock_level = public.product_warehouse_stock.stock_level + p_qty,
        updated_at = now()
    RETURNING stock_level INTO v_new_stock;

    IF p_new_unit_cost IS NOT NULL AND p_new_unit_cost > 0 THEN
        UPDATE public.products 
        SET initial_unit_cost = p_new_unit_cost 
        WHERE id = p_product_id;
    END IF;

    RETURN v_new_stock;
END;
$function$;

CREATE OR REPLACE FUNCTION public.index_messenger_chat_phones_from_log()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_phones text[];
  v_phone text;
  v_ts timestamptz := COALESCE(NEW.created_at, now());
BEGIN
  IF NEW.customer_psid IS NULL OR NEW.message_text IS NULL THEN
    RETURN NEW;
  END IF;
  -- Quick pre-filter so non-numeric messages skip regex work
  IF NEW.message_text !~ '9[[:space:]\-\.\)]*[0-9]{2}' THEN
    RETURN NEW;
  END IF;

  v_phones := public.extract_ph_phones(NEW.message_text);
  IF CARDINALITY(v_phones) > 0 THEN
    FOREACH v_phone IN ARRAY v_phones LOOP
      INSERT INTO public.messenger_chat_phones (customer_psid, norm_phone, first_seen_at, last_seen_at)
      VALUES (NEW.customer_psid, v_phone, v_ts, v_ts)
      ON CONFLICT (customer_psid, norm_phone) DO UPDATE SET
        first_seen_at = LEAST(public.messenger_chat_phones.first_seen_at, EXCLUDED.first_seen_at),
        last_seen_at = GREATEST(public.messenger_chat_phones.last_seen_at, EXCLUDED.last_seen_at);
    END LOOP;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.is_inventory_or_management_jwt()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.jwt_staff_roles() && ARRAY[
    'owner',
    'admin',
    'inventory',
    'inventory staff',
    'inventory_staff',
    'inventory-staff',
    'staff'
  ];
$function$;

CREATE OR REPLACE FUNCTION public.is_management_jwt()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.jwt_staff_roles() && ARRAY['owner', 'admin'];
$function$;

CREATE OR REPLACE FUNCTION public.jwt_staff_roles()
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    ARRAY(
      SELECT lower(trim(r))
      FROM jsonb_array_elements_text(
        CASE
          WHEN jsonb_typeof(auth.jwt() -> 'app_metadata' -> 'roles') = 'array'
            THEN auth.jwt() -> 'app_metadata' -> 'roles'
          WHEN jsonb_typeof(auth.jwt() -> 'app_metadata' -> 'role') = 'string'
            THEN jsonb_build_array(auth.jwt() -> 'app_metadata' ->> 'role')
          ELSE '[]'::jsonb
        END
      ) AS r
      WHERE trim(r) <> ''
    ),
    ARRAY[]::text[]
  );
$function$;

CREATE OR REPLACE FUNCTION public.link_chat_psid_to_customer(p_psid text, p_customer_id uuid, p_merge_accounts boolean DEFAULT false, p_method text DEFAULT 'manual'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_target public.customers%ROWTYPE;
  v_target_before jsonb;
  v_chat public.customers%ROWTYPE;
  v_has_chat boolean := false;
  v_orders uuid[];
  v_entries uuid[];
  v_carry uuid[];
  v_emails uuid[];
  v_bus uuid[];
  v_bus_req uuid[];
  v_log_ids uuid[];
  v_chat_credit numeric := 0;
  v_chat_legacy numeric := 0;
  v_calc_spend numeric := 0;
  v_mobile text;
  v_take_address boolean := false;
  v_merged boolean := false;
BEGIN
  IF p_psid IS NULL OR TRIM(p_psid) = '' OR p_customer_id IS NULL THEN
    RAISE EXCEPTION 'Both p_psid and p_customer_id are required';
  END IF;

  IF auth.uid() IS NULL AND COALESCE(p_method, 'manual') = 'manual' THEN
    RAISE EXCEPTION 'AUTO_LINK_NEEDS_METHOD: automatic links must pass p_method';
  END IF;

  SELECT * INTO v_target FROM public.customers WHERE id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer account % not found', p_customer_id;
  END IF;

  v_target_before := to_jsonb(v_target);

  IF v_target.psid = p_psid THEN
    RETURN to_jsonb(v_target);
  END IF;

  IF v_target.psid IS NOT NULL AND TRIM(v_target.psid) <> '' THEN
    RAISE EXCEPTION 'TARGET_HAS_OTHER_CHAT: % is already connected to another Messenger chat. Disconnect it first.',
      COALESCE(v_target.full_name, 'This account')
      USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_chat FROM public.customers WHERE psid = p_psid FOR UPDATE;
  v_has_chat := FOUND;

  IF v_has_chat THEN
    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_orders FROM public.orders WHERE customer_id = v_chat.id;
    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_entries FROM public.store_credit_entries WHERE customer_id = v_chat.id;
    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_carry FROM public.customer_carryovers WHERE customer_id = v_chat.id;
    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_emails FROM public.customer_email_logs WHERE customer_id = v_chat.id;
    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_bus FROM public.bus_shipments WHERE customer_id = v_chat.id;
    SELECT COALESCE(ARRAY_AGG(order_id), '{}') INTO v_bus_req FROM public.bus_ship_requests WHERE customer_id = v_chat.id;
    v_chat_credit := COALESCE(v_chat.store_credit, 0);
    v_chat_legacy := COALESCE(v_chat.legacy_spend, 0);

    v_merged := CARDINALITY(v_orders) > 0 OR CARDINALITY(v_carry) > 0 OR CARDINALITY(v_bus) > 0
      OR CARDINALITY(v_bus_req) > 0 OR ABS(v_chat_credit) > 0.009;

    IF v_merged AND NOT p_merge_accounts THEN
      RAISE EXCEPTION 'ACCOUNT_MERGE_REQUIRED: This Messenger contact already has its own account'
        USING ERRCODE = 'P0001',
              DETAIL = jsonb_build_object(
                'name', v_chat.full_name,
                'orders', CARDINALITY(v_orders),
                'store_credit', v_chat_credit,
                'carryovers', CARDINALITY(v_carry),
                'bus_shipments', CARDINALITY(v_bus) + CARDINALITY(v_bus_req)
              )::text;
    END IF;

    UPDATE public.orders SET customer_id = p_customer_id WHERE id = ANY(v_orders);
    UPDATE public.store_credit_entries SET customer_id = p_customer_id WHERE id = ANY(v_entries);
    UPDATE public.customer_carryovers SET customer_id = p_customer_id WHERE id = ANY(v_carry);
    UPDATE public.customer_email_logs SET customer_id = p_customer_id WHERE id = ANY(v_emails);
    UPDATE public.bus_shipments SET customer_id = p_customer_id WHERE id = ANY(v_bus);
    UPDATE public.bus_ship_requests SET customer_id = p_customer_id WHERE order_id = ANY(v_bus_req);

    SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_log_ids FROM public.conversation_logs WHERE customer_psid = p_psid;
    UPDATE public.conversation_logs SET customer_psid = NULL WHERE id = ANY(v_log_ids);
    UPDATE public.customers SET psid = NULL, mobile_number = NULL, store_credit = 0 WHERE id = v_chat.id;
  END IF;

  v_mobile := NULLIF(TRIM(v_target.mobile_number), '');
  IF v_mobile IS NULL AND v_has_chat AND NULLIF(TRIM(v_chat.mobile_number), '') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.customers WHERE mobile_number = v_chat.mobile_number AND id <> p_customer_id) THEN
    v_mobile := v_chat.mobile_number;
  END IF;

  v_take_address := v_has_chat
    AND NULLIF(TRIM(v_target.address_line), '') IS NULL AND NULLIF(TRIM(v_target.city), '') IS NULL
    AND (NULLIF(TRIM(v_chat.address_line), '') IS NOT NULL OR NULLIF(TRIM(v_chat.city), '') IS NOT NULL);

  SELECT COALESCE(SUM(total_amount), 0) INTO v_calc_spend
  FROM public.orders
  WHERE customer_id = p_customer_id AND COALESCE(status, '') NOT IN ('Cancelled', 'Returned');

  UPDATE public.customers SET
    psid = p_psid,
    full_name = COALESCE(NULLIF(TRIM(v_target.full_name), ''), NULLIF(TRIM(v_chat.full_name), '')),
    mobile_number = v_mobile,
    email = COALESCE(NULLIF(TRIM(v_target.email), ''), NULLIF(TRIM(v_chat.email), '')),
    facebook_profile_link = COALESCE(NULLIF(TRIM(v_target.facebook_profile_link), ''), NULLIF(TRIM(v_chat.facebook_profile_link), '')),
    birthday_month = COALESCE(v_target.birthday_month, v_chat.birthday_month),
    birthday_day = CASE WHEN v_target.birthday_month IS NOT NULL THEN v_target.birthday_day ELSE v_chat.birthday_day END,
    stove_type = COALESCE(v_target.stove_type, v_chat.stove_type),
    family_size = COALESCE(v_target.family_size, v_chat.family_size),
    specialty_cuisine = COALESCE(v_target.specialty_cuisine, v_chat.specialty_cuisine),
    preferred_payment = COALESCE(v_target.preferred_payment, v_chat.preferred_payment),
    preferred_honorific = COALESCE(v_target.preferred_honorific, v_chat.preferred_honorific),
    location_city = COALESCE(v_target.location_city, v_chat.location_city),
    location_barangay = COALESCE(v_target.location_barangay, v_chat.location_barangay),
    pain_points = COALESCE(v_target.pain_points, v_chat.pain_points),
    ai_summary_notes = CASE
      WHEN v_target.ai_summary_notes IS NOT NULL AND v_chat.ai_summary_notes IS NOT NULL
           AND v_target.ai_summary_notes <> v_chat.ai_summary_notes
      THEN v_target.ai_summary_notes || E'\n' || v_chat.ai_summary_notes
      ELSE COALESCE(v_target.ai_summary_notes, v_chat.ai_summary_notes)
    END,
    address_line = CASE WHEN v_take_address THEN v_chat.address_line ELSE v_target.address_line END,
    region = CASE WHEN v_take_address THEN v_chat.region ELSE v_target.region END,
    province = CASE WHEN v_take_address THEN v_chat.province ELSE v_target.province END,
    city = CASE WHEN v_take_address THEN v_chat.city ELSE v_target.city END,
    barangay = CASE WHEN v_take_address THEN v_chat.barangay ELSE v_target.barangay END,
    postal_code = CASE WHEN v_take_address THEN v_chat.postal_code ELSE v_target.postal_code END,
    street_address = CASE WHEN v_take_address THEN v_chat.street_address ELSE v_target.street_address END,
    legacy_spend = CASE WHEN v_target.legacy_spend IS NULL AND v_chat_legacy = 0 THEN NULL
                        ELSE COALESCE(v_target.legacy_spend, 0) + v_chat_legacy END,
    total_lifetime_spend = GREATEST(COALESCE(v_target.total_lifetime_spend, 0), v_calc_spend),
    store_credit = COALESCE(v_target.store_credit, 0) + v_chat_credit,
    assigned_agent_id = COALESCE(v_target.assigned_agent_id, v_chat.assigned_agent_id),
    assigned_agent_name = CASE WHEN v_target.assigned_agent_id IS NOT NULL THEN v_target.assigned_agent_name ELSE v_chat.assigned_agent_name END,
    assigned_source = CASE WHEN v_target.assigned_agent_id IS NOT NULL THEN v_target.assigned_source ELSE v_chat.assigned_source END,
    assigned_at = CASE WHEN v_target.assigned_agent_id IS NOT NULL THEN v_target.assigned_at ELSE v_chat.assigned_at END,
    assigned_by_name = CASE WHEN v_target.assigned_agent_id IS NOT NULL THEN v_target.assigned_by_name ELSE v_chat.assigned_by_name END
  WHERE id = p_customer_id
  RETURNING * INTO v_target;

  IF v_has_chat THEN
    UPDATE public.conversation_logs
    SET customer_psid = p_psid,
        customer_name = COALESCE(v_target.full_name, customer_name)
    WHERE id = ANY(v_log_ids);

    IF ABS(v_chat_credit) > 0.009 THEN
      INSERT INTO public.store_credit_entries (customer_id, amount, balance_after, reason, created_by_name)
      VALUES (p_customer_id, 0, v_target.store_credit, 'account_merge',
              'Merged ' || COALESCE(v_chat.full_name, 'Messenger contact') || ' (₱' || v_chat_credit || ' credit)');
    END IF;

    BEGIN
      DELETE FROM public.customers WHERE id = v_chat.id;
    EXCEPTION WHEN foreign_key_violation THEN
      UPDATE public.customers SET full_name = NULL, address_line = NULL WHERE id = v_chat.id;
    END;
  END IF;

  INSERT INTO public.customer_merges (
    psid, target_customer_id, source_customer_id, method, merged_accounts,
    target_before, source_before, moved, linked_by
  ) VALUES (
    p_psid, p_customer_id, CASE WHEN v_has_chat THEN v_chat.id END, COALESCE(p_method, 'manual'), v_merged,
    v_target_before,
    CASE WHEN v_has_chat THEN to_jsonb(v_chat) END,
    jsonb_build_object(
      'orders', to_jsonb(COALESCE(v_orders, '{}')),
      'store_credit_entries', to_jsonb(COALESCE(v_entries, '{}')),
      'customer_carryovers', to_jsonb(COALESCE(v_carry, '{}')),
      'customer_email_logs', to_jsonb(COALESCE(v_emails, '{}')),
      'bus_shipments', to_jsonb(COALESCE(v_bus, '{}')),
      'bus_ship_requests', to_jsonb(COALESCE(v_bus_req, '{}')),
      'store_credit', v_chat_credit,
      'legacy_spend', v_chat_legacy
    ),
    auth.uid()
  );

  RETURN to_jsonb(v_target);
END;
$function$;

CREATE OR REPLACE FUNCTION public.log_extra_unlinked_parcel(p_package_id uuid, p_china_tracking_no text, p_label_photo_path text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_staff_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pkg public.inbound_packages%ROWTYPE;
  v_code text := trim(coalesce(p_china_tracking_no, ''));
  v_parcel public.inbound_parcels%ROWTYPE;
  v_note text;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF v_code !~ '^[A-Za-z0-9-]{6,32}$' OR length(regexp_replace(v_code, '[^0-9]', '', 'g')) < 4 THEN
    RAISE EXCEPTION 'Invalid tracking barcode "%". Please scan or enter a valid tracking number.', v_code;
  END IF;

  SELECT * INTO v_pkg FROM public.inbound_packages WHERE id = p_package_id;
  IF v_pkg.id IS NULL THEN
    RAISE EXCEPTION 'Package not found';
  END IF;

  v_note := COALESCE(
    NULLIF(trim(coalesce(p_notes, '')), ''),
    'Extra / unlinked inner box logged by ' || COALESCE(p_staff_name, 'Inventory Staff')
  );

  SELECT * INTO v_parcel
  FROM public.inbound_parcels
  WHERE package_id = p_package_id
    AND lower(trim(coalesce(china_tracking_no, ''))) = lower(v_code)
  LIMIT 1;

  IF v_parcel.id IS NOT NULL THEN
    UPDATE public.inbound_parcels
    SET is_extra_unlinked = true,
        extra_notes = v_note,
        label_photo_path = COALESCE(p_label_photo_path, label_photo_path),
        status = 'discrepancy',
        scanned_at = COALESCE(scanned_at, now()),
        updated_at = now()
    WHERE id = v_parcel.id
    RETURNING * INTO v_parcel;
  ELSE
    INSERT INTO public.inbound_parcels (
      china_tracking_no,
      platform,
      package_id,
      status,
      label_photo_path,
      scanned_at,
      is_extra_unlinked,
      extra_notes
    )
    VALUES (
      v_code,
      'Pinduoduo',
      p_package_id,
      'discrepancy',
      p_label_photo_path,
      now(),
      true,
      v_note
    )
    RETURNING * INTO v_parcel;
  END IF;

  RETURN jsonb_build_object(
    'parcel_id', v_parcel.id,
    'china_tracking_no', v_parcel.china_tracking_no,
    'is_extra_unlinked', v_parcel.is_extra_unlinked
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.lookup_or_start_package_unbox(p_tracking_no text, p_warehouse_id uuid DEFAULT NULL::uuid, p_staff_id uuid DEFAULT NULL::uuid, p_staff_name text DEFAULT NULL::text, p_include_confidential boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_code text := trim(coalesce(p_tracking_no, ''));
  v_wh_id uuid := p_warehouse_id;
  v_u1_id uuid;
  v_is_shopee boolean := false;
  v_pkg public.inbound_packages%ROWTYPE;
  v_is_new_unlinked boolean := false;
  v_matched_parcel_ids uuid[];
  v_po RECORD;
  v_po_parcel_id uuid;
  v_supplier_id uuid;
  v_hydrated_count integer := 0;
  v_parcels jsonb := '[]'::jsonb;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF v_code = '' THEN
    RAISE EXCEPTION 'Tracking number is required';
  END IF;
  IF v_code !~ '^[A-Za-z0-9-]{6,32}$' OR length(regexp_replace(v_code, '[^0-9]', '', 'g')) < 4 THEN
    RAISE EXCEPTION 'Invalid tracking barcode "%". Please scan the barcode under the tracking number.', v_code;
  END IF;

  SELECT id INTO v_u1_id FROM public.warehouses WHERE code = 'UNIT1' LIMIT 1;
  IF v_wh_id IS NULL THEN
    v_wh_id := v_u1_id;
  END IF;

  SELECT * INTO v_pkg
  FROM public.inbound_packages
  WHERE lower(trim(ph_tracking_no)) = lower(v_code)
  LIMIT 1;

  IF v_pkg.id IS NULL THEN
    SELECT array_agg(id) INTO v_matched_parcel_ids
    FROM public.inbound_parcels
    WHERE lower(trim(china_tracking_no)) = lower(v_code)
       OR lower(trim(platform_order_no)) = lower(v_code);

    IF v_matched_parcel_ids IS NOT NULL AND array_length(v_matched_parcel_ids, 1) > 0 THEN
      SELECT pkg.* INTO v_pkg
      FROM public.inbound_parcels ip
      JOIN public.inbound_packages pkg ON pkg.id = ip.package_id
      WHERE ip.id = ANY(v_matched_parcel_ids)
        AND ip.package_id IS NOT NULL
      LIMIT 1;

      IF v_pkg.id IS NULL THEN
        SELECT EXISTS (
          SELECT 1 FROM public.inbound_parcels
          WHERE id = ANY(v_matched_parcel_ids) AND platform = 'Shopee'
        ) INTO v_is_shopee;

        INSERT INTO public.inbound_packages (
          ph_tracking_no, courier, platform, status, warehouse_id, delivered_at,
          unboxed_by_id, unboxed_by_name, unboxed_at
        )
        VALUES (
          v_code,
          'Direct / Single Parcel',
          CASE WHEN v_is_shopee THEN 'Shopee' ELSE 'Pinduoduo' END,
          'unboxing',
          CASE WHEN v_is_shopee THEN COALESCE(v_u1_id, v_wh_id) ELSE v_wh_id END,
          now(),
          p_staff_id, p_staff_name, now()
        )
        ON CONFLICT (ph_tracking_no) DO UPDATE
          SET status = CASE WHEN inbound_packages.status IN ('in_transit', 'delivered') THEN 'unboxing' ELSE inbound_packages.status END,
              delivered_at = COALESCE(inbound_packages.delivered_at, now()),
              unboxed_at = COALESCE(inbound_packages.unboxed_at, now()),
              unboxed_by_id = COALESCE(inbound_packages.unboxed_by_id, p_staff_id),
              unboxed_by_name = COALESCE(inbound_packages.unboxed_by_name, p_staff_name),
              warehouse_id = CASE
                WHEN inbound_packages.platform = 'Shopee' THEN COALESCE(inbound_packages.warehouse_id, v_u1_id, v_wh_id)
                ELSE COALESCE(p_warehouse_id, inbound_packages.warehouse_id, v_wh_id)
              END,
              updated_at = now()
        RETURNING * INTO v_pkg;

        UPDATE public.inbound_parcels
        SET package_id = v_pkg.id,
            status = CASE WHEN status = 'expected' THEN 'in_bag' ELSE status END,
            scanned_at = COALESCE(scanned_at, now()),
            updated_at = now()
        WHERE id = ANY(v_matched_parcel_ids)
          AND package_id IS NULL;
      END IF;
    END IF;
  END IF;

  IF v_pkg.id IS NULL THEN
    v_is_shopee := upper(v_code) ~ '^(SPEPH|PH)'
      OR EXISTS (
        SELECT 1 FROM public.purchase_orders po
        WHERE po.tracking_route = 'local'
          AND po.status NOT IN ('received', 'cancelled', 'staff_draft', 'STAFF_DRAFT')
          AND (
            lower(trim(coalesce(po.tracking_no, ''))) = lower(v_code)
            OR lower(trim(coalesce(po.platform_order_no, ''))) = lower(v_code)
          )
      );

    INSERT INTO public.inbound_packages (
      ph_tracking_no,
      courier,
      platform,
      status,
      warehouse_id,
      delivered_at,
      unboxed_by_id,
      unboxed_by_name,
      unboxed_at
    )
    VALUES (
      v_code,
      CASE WHEN upper(v_code) ~ '^(SPEPH|PH)' THEN 'Shopee Xpress' ELSE 'J&T Express' END,
      CASE WHEN v_is_shopee THEN 'Shopee' ELSE 'Pinduoduo' END,
      'unboxing',
      CASE WHEN v_is_shopee THEN COALESCE(v_u1_id, v_wh_id) ELSE v_wh_id END,
      now(),
      p_staff_id,
      p_staff_name,
      now()
    )
    RETURNING * INTO v_pkg;
    v_is_new_unlinked := true;
  ELSIF v_pkg.status IN ('in_transit', 'delivered') THEN
    UPDATE public.inbound_packages
    SET status = 'unboxing',
        delivered_at = COALESCE(delivered_at, now()),
        unboxed_at = COALESCE(unboxed_at, now()),
        unboxed_by_id = COALESCE(unboxed_by_id, p_staff_id),
        unboxed_by_name = COALESCE(unboxed_by_name, p_staff_name),
        warehouse_id = CASE
          WHEN platform = 'Shopee' THEN COALESCE(warehouse_id, v_u1_id, v_wh_id)
          ELSE COALESCE(p_warehouse_id, warehouse_id, v_wh_id)
        END,
        updated_at = now()
    WHERE id = v_pkg.id
    RETURNING * INTO v_pkg;
  END IF;

  FOR v_po IN
    SELECT po.id, po.platform_order_no, po.tracking_route
    FROM public.purchase_orders po
    WHERE po.status NOT IN ('received', 'cancelled', 'staff_draft', 'STAFF_DRAFT')
      AND (
        lower(trim(coalesce(po.tracking_no, ''))) = lower(v_pkg.ph_tracking_no)
        OR (po.tracking_route = 'local' AND lower(trim(coalesce(po.platform_order_no, ''))) = lower(v_pkg.ph_tracking_no))
      )
      AND EXISTS (
        SELECT 1 FROM public.purchase_order_items poi
        WHERE poi.po_id = po.id
          AND poi.status = 'pending_receipt'
          AND poi.expected_qty > COALESCE(poi.received_qty, 0)
          AND poi.product_id IS NOT NULL
      )
  LOOP
    v_po_parcel_id := NULL;
    SELECT ip.id INTO v_po_parcel_id
    FROM public.inbound_parcels ip
    WHERE ip.po_id = v_po.id
    ORDER BY public.pdd_parcel_bag_priority(ip.package_id, v_pkg.id), ip.created_at ASC
    LIMIT 1;

    IF v_po_parcel_id IS NOT NULL AND public.pdd_parcel_bag_priority(
      (SELECT package_id FROM public.inbound_parcels WHERE id = v_po_parcel_id), v_pkg.id
    ) = 3 THEN
      CONTINUE;
    END IF;

    IF v_po_parcel_id IS NULL THEN
      SELECT poi.supplier_id INTO v_supplier_id
      FROM public.purchase_order_items poi
      WHERE poi.po_id = v_po.id AND poi.supplier_id IS NOT NULL
      ORDER BY poi.created_at ASC
      LIMIT 1;

      INSERT INTO public.inbound_parcels (
        china_tracking_no, platform, platform_order_no, po_id, supplier_id,
        package_id, status, scanned_at
      )
      VALUES (
        NULL,
        CASE WHEN v_po.tracking_route = 'local' THEN 'Shopee' ELSE 'Pinduoduo' END,
        NULLIF(trim(v_po.platform_order_no), ''),
        v_po.id,
        v_supplier_id,
        v_pkg.id,
        'in_bag',
        now()
      )
      RETURNING id INTO v_po_parcel_id;
      v_hydrated_count := v_hydrated_count + 1;
    ELSE
      UPDATE public.inbound_parcels ip
      SET package_id = v_pkg.id,
          status = CASE WHEN ip.status = 'expected' THEN 'in_bag' ELSE ip.status END,
          updated_at = now()
      WHERE ip.id = v_po_parcel_id
        AND (
          ip.package_id IS NULL
          OR (
            ip.package_id <> v_pkg.id
            AND ip.status IN ('expected', 'in_bag')
            AND EXISTS (
              SELECT 1 FROM public.inbound_packages old_pkg
              WHERE old_pkg.id = ip.package_id
                AND old_pkg.status = 'in_transit'
            )
          )
        );
      IF FOUND THEN
        v_hydrated_count := v_hydrated_count + 1;
      END IF;
    END IF;

    IF EXISTS (SELECT 1 FROM public.inbound_parcels WHERE id = v_po_parcel_id AND package_id = v_pkg.id) THEN
      PERFORM public.pdd_add_open_po_lines_to_parcel(v_po_parcel_id);
    END IF;
  END LOOP;

  PERFORM public.pdd_sync_pending_bag_lines(v_pkg.id);

  IF v_hydrated_count > 0 THEN
    v_is_new_unlinked := false;
  END IF;

  SELECT COALESCE(jsonb_agg(parcel_obj ORDER BY parcel_created_at ASC), '[]'::jsonb)
  INTO v_parcels
  FROM (
    SELECT
      ip.created_at AS parcel_created_at,
      jsonb_build_object(
        'id', ip.id,
        'po_id', ip.po_id,
        'china_tracking_no', ip.china_tracking_no,
        'platform', ip.platform,
        'platform_order_no', CASE WHEN p_include_confidential THEN ip.platform_order_no ELSE NULL END,
        'supplier_name', CASE WHEN p_include_confidential THEN s.name ELSE NULL END,
        'status', ip.status,
        'label_photo_path', ip.label_photo_path,
        'scanned_at', ip.scanned_at,
        'is_extra_unlinked', ip.is_extra_unlinked,
        'extra_notes', ip.extra_notes,
        'items', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', ipi.id,
              'parcel_id', ipi.parcel_id,
              'po_item_id', ipi.po_item_id,
              'product_id', ipi.product_id,
              'product_name', p.name,
              'variant_name', p.variant_name,
              'sku', p.sku,
              'image_url', p.images[1],
              'expected_qty', ipi.expected_qty,
              'received_qty', ipi.received_qty,
              'damaged_qty', ipi.damaged_qty,
              'wrong_item_qty', ipi.wrong_item_qty,
              'condition', ipi.condition,
              'is_split_waiting', ipi.is_split_waiting,
              'unbox_photo_paths', ipi.unbox_photo_paths,
              'notes', ipi.notes,
              'verified_by_name', ipi.verified_by_name,
              'verified_at', ipi.verified_at,
              'unit_cost', CASE WHEN p_include_confidential THEN poi.unit_cost ELSE NULL END,
              'has_variants', EXISTS (
                SELECT 1 FROM public.products c
                WHERE c.parent_id = p.id
                  AND COALESCE(c.name, '') NOT LIKE '[DELETED]%'
              )
            )
            ORDER BY p.name ASC
          )
          FROM public.inbound_parcel_items ipi
          JOIN public.products p ON p.id = ipi.product_id
          LEFT JOIN public.purchase_order_items poi ON poi.id = ipi.po_item_id
          WHERE ipi.parcel_id = ip.id
        ), '[]'::jsonb)
      ) AS parcel_obj
    FROM public.inbound_parcels ip
    LEFT JOIN public.suppliers s ON s.id = ip.supplier_id
    WHERE ip.package_id = v_pkg.id
  ) sub;

  RETURN jsonb_build_object(
    'package', to_jsonb(v_pkg),
    'is_new_unlinked', v_is_new_unlinked,
    'parcels', v_parcels
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.mark_customer_profile_refresh_on_chat()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  update public.customer_profiles cp
     set needs_refresh = true,
         needs_refresh_reason = 'new_chat',
         needs_refresh_at = now()
   where cp.needs_refresh = false
     and (
       cp.psid = new.customer_psid
       or cp.customer_id in (select c.id from public.customers c where c.psid = new.customer_psid)
     )
     and (
       cp.generated_at < now() - interval '6 hours'
       or (
         select count(*)
           from public.conversation_logs cl
          where cl.customer_psid = new.customer_psid
       ) - cp.source_message_count >= 5
     );
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.mark_customer_profile_refresh_on_order()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_should_flag boolean := false;
begin
  if new.customer_id is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    v_should_flag := true;
  elsif tg_op = 'UPDATE' then
    v_should_flag :=
      (new.total_amount is distinct from old.total_amount)
      or (new.balance_due is distinct from old.balance_due)
      or (
        new.status is distinct from old.status
        and (
          new.status in ('Cancelled', 'Returned')
          or old.status in ('Cancelled', 'Returned')
          or (
            new.status in ('Completed', 'Shipped')
            and coalesce(new.payment_method, '') in ('Lay-away', 'Installment')
          )
        )
      );
  end if;

  if v_should_flag then
    update public.customer_profiles
       set needs_refresh = true,
           needs_refresh_reason = 'order_changed',
           needs_refresh_at = coalesce(needs_refresh_at, now())
     where customer_id = new.customer_id
       and needs_refresh = false;
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.mark_customer_profile_refresh_on_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_customer_id uuid;
begin
  if new.order_id is not null then
    select o.customer_id into v_customer_id
      from public.orders o
     where o.id = new.order_id;
    if v_customer_id is not null then
      update public.customer_profiles
         set needs_refresh = true,
             needs_refresh_reason = 'payment_logged',
             needs_refresh_at = coalesce(needs_refresh_at, now())
       where customer_id = v_customer_id;
    end if;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.mark_customer_profile_refresh_on_psid_link()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.psid is distinct from old.psid
     and new.psid is not null
     and trim(new.psid) <> '' then
    update public.customer_profiles
       set needs_refresh = true,
           needs_refresh_reason = 'psid_linked',
           needs_refresh_at = coalesce(needs_refresh_at, now())
     where customer_id = new.id
       and (psid is null or psid <> new.psid);
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.match_chatbot_past_answers(query_embedding halfvec, match_count integer DEFAULT 16, exclude_psid text DEFAULT NULL::text)
 RETURNS TABLE(id uuid, question text, answer text, answered_at timestamp with time zone, answer_uses integer, answer_hash text, similarity double precision)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  set local hnsw.ef_search = 100;
  return query
  select a.id, a.question, a.answer, a.answered_at, a.answer_uses, a.answer_hash,
    1 - (a.embedding <=> query_embedding) as similarity
  from chatbot_past_answers a
  where a.embedding is not null
    and (exclude_psid is null or a.customer_psid <> exclude_psid)
  order by a.embedding <=> query_embedding
  limit least(greatest(match_count, 1), 50);
end;
$function$;

CREATE OR REPLACE FUNCTION public.match_knowledge(query_embedding vector, match_count integer DEFAULT 5, match_threshold double precision DEFAULT 0.7)
 RETURNS TABLE(id uuid, question text, answer text, similarity double precision)
 LANGUAGE plpgsql
AS $function$
BEGIN
  RETURN QUERY
  SELECT k.id, k.question, k.answer,
    1 - (k.embedding <=> query_embedding) AS similarity
  FROM gold_standard_knowledge k
  WHERE k.is_verified = true
    AND 1 - (k.embedding <=> query_embedding) > match_threshold
  ORDER BY k.embedding <=> query_embedding
  LIMIT match_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public.match_products_by_image_embedding(query_embedding vector, match_threshold double precision DEFAULT 0.70, match_count integer DEFAULT 20)
 RETURNS TABLE(product_id uuid, parent_id uuid, root_id uuid, product_name text, variant_name text, matched_image_url text, similarity double precision)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH scored AS (
    SELECT
      e.product_id,
      p.parent_id,
      COALESCE(gp.id, p.parent_id, p.id) AS root_id,
      p.name AS product_name,
      p.variant_name,
      e.image_url AS matched_image_url,
      (1 - (e.embedding <=> query_embedding))::float AS similarity
    FROM public.product_image_embeddings e
    JOIN public.products p ON p.id = e.product_id
    LEFT JOIN public.products parent_p ON parent_p.id = p.parent_id
    LEFT JOIN public.products gp ON gp.id = parent_p.parent_id
    WHERE p.name NOT ILIKE '[DELETED]%'
      AND (parent_p.id IS NULL OR parent_p.name NOT ILIKE '[DELETED]%')
      AND (gp.id IS NULL OR gp.name NOT ILIKE '[DELETED]%')
      AND (1 - (e.embedding <=> query_embedding)) >= match_threshold
  ),
  deduped AS (
    SELECT DISTINCT ON (s.product_id)
      s.product_id,
      s.parent_id,
      s.root_id,
      s.product_name,
      s.variant_name,
      s.matched_image_url,
      s.similarity
    FROM scored s
    ORDER BY s.product_id, s.similarity DESC
  ),
  top_roots AS (
    SELECT
      d.root_id,
      MAX(d.similarity) AS root_similarity
    FROM deduped d
    GROUP BY d.root_id
    ORDER BY root_similarity DESC
    LIMIT match_count
  )
  SELECT
    d.product_id,
    d.parent_id,
    d.root_id,
    d.product_name,
    d.variant_name,
    d.matched_image_url,
    d.similarity
  FROM deduped d
  JOIN top_roots tr ON tr.root_id = d.root_id
  ORDER BY tr.root_similarity DESC, d.similarity DESC;
$function$;

CREATE OR REPLACE FUNCTION public.merge_orders(p_target_order_id uuid, p_source_order_ids uuid[], p_payment_method text, p_actor_name text, p_installment_months integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_source_ids uuid[];
  v_all_ids uuid[];
  v_picked_with_issue_ids uuid[] := ARRAY[]::uuid[];
  v_orders_count integer := 0;
  v_distinct_customers integer := 0;
  v_customer_id uuid;
  v_target_rec RECORD;
  v_rec RECORD;
  v_unpicked_statuses text[] := ARRAY['Pending Payment', 'Processing', 'Waiting for Stock', 'On-Hold'];
  v_picked_statuses text[] := ARRAY['Picked', 'Picked (with issue)', 'Photo', 'Packed', 'For Shipping'];
  v_has_unpicked boolean := false;
  v_has_picked boolean := false;
  v_all_pending_payment boolean := true;
  v_all_waiting_for_stock boolean := true;
  v_has_only_picked boolean := false;
  v_reverted_from_packed boolean := false;
  v_any_printed boolean := false;
  v_needs_reprint_alert boolean := false;
  v_stage_group text;
  v_new_status text;

  v_total_items_cnt integer := 0;
  v_packed_items_cnt integer := 0;
  v_shelf_picks_cnt integer := 0;
  v_has_box_tracking boolean := false;
  v_has_boxes_cfg boolean := false;
  v_target_is_bus boolean := false;
  v_has_free_shipping boolean := false;

  v_target_short text;
  v_source_shorts_csv text;
  v_actor text := COALESCE(NULLIF(TRIM(p_actor_name), ''), 'Staff');

  v_new_subtotal numeric := 0;
  v_new_discount numeric := 0;
  v_new_insurance numeric := 0;
  v_new_shipping_fee numeric := 0;
  v_new_platform_fees numeric := 0;
  v_new_total numeric := 0;
  v_combined_paid numeric := 0;
  v_new_amount_paid numeric := 0;
  v_new_balance_due numeric := 0;
  v_new_inst_months integer := NULL;
  v_src_max_inst_months integer := NULL;
  v_new_monthly numeric := NULL;
  v_new_next_due_date timestamptz := NULL;
  v_merged_notes text;

  v_new_shipping_payment_type text;
  v_new_shipping_amount numeric;
  v_new_shipping_name text;
  v_new_shipping_phone text;
  v_new_shipping_address jsonb;
  v_new_delivery_instructions text;

  v_moved_payments integer := 0;
  v_moved_items integer := 0;
  v_open_issues_count integer := 0;

  v_dup RECORD;
  v_issue_prod RECORD;
  v_keep_issue_id uuid;
  v_prs RECORD;
  v_paid_notice_id uuid;
  v_pick_skip_id uuid;

  v_target_hold RECORD;
  v_has_target_hold boolean := false;
  v_transfer_hold RECORD;
  v_transfer_reason text;
  v_hold_group_ids uuid[];
  v_gid uuid;
  v_rem_count integer;
  v_rem_order_id uuid;
  v_sib RECORD;
  v_other_shorts text;
  v_new_reason text;
  v_today_ph date := (now() AT TIME ZONE 'Asia/Manila')::date;
  v_bus_src_id uuid;
BEGIN
  IF p_target_order_id IS NULL THEN
    RAISE EXCEPTION 'Target order is required.';
  END IF;

  IF p_installment_months IS NOT NULL AND (p_installment_months < 1 OR p_installment_months > 60) THEN
    RAISE EXCEPTION 'Installment months must be between 1 and 60.';
  END IF;

  SELECT ARRAY(
    SELECT DISTINCT x
    FROM unnest(COALESCE(p_source_order_ids, ARRAY[]::uuid[])) AS x
    WHERE x IS NOT NULL AND x <> p_target_order_id
    ORDER BY x
  ) INTO v_source_ids;

  IF COALESCE(array_length(v_source_ids, 1), 0) < 1 THEN
    RAISE EXCEPTION 'Select at least one other order to merge into the target order.';
  END IF;

  IF p_payment_method NOT IN ('COD', 'Lay-away', 'Full Payment', 'Installment') THEN
    RAISE EXCEPTION 'Invalid payment method: %', COALESCE(p_payment_method, 'NULL');
  END IF;

  SELECT ARRAY(
    SELECT DISTINCT x
    FROM unnest(v_source_ids || ARRAY[p_target_order_id]) AS x
    ORDER BY x
  ) INTO v_all_ids;

  -- Lock all involved orders in deterministic order to prevent deadlocks / concurrent edits.
  FOR v_rec IN
    SELECT *
    FROM public.orders
    WHERE id = ANY(v_all_ids)
    ORDER BY id
    FOR UPDATE
  LOOP
    v_orders_count := v_orders_count + 1;
    IF v_rec.id = p_target_order_id THEN
      v_target_rec := v_rec;
    END IF;

    v_has_boxes_cfg := (jsonb_typeof(v_rec.boxes_config) = 'array' AND jsonb_array_length(v_rec.boxes_config) > 0);
    v_has_box_tracking := false;
    IF v_has_boxes_cfg THEN
      SELECT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(v_rec.boxes_config) AS b
        WHERE TRIM(COALESCE(b->>'tracking_number', '')) <> ''
      ) INTO v_has_box_tracking;
    END IF;

    IF TRIM(COALESCE(v_rec.tracking_number, '')) <> '' OR v_has_box_tracking THEN
      RAISE EXCEPTION 'Order #% already has a tracking number and cannot be merged.', upper(left(v_rec.id::text, 7));
    END IF;

    IF v_rec.status = 'Picked (with issue)' THEN
      v_picked_with_issue_ids := array_append(v_picked_with_issue_ids, v_rec.id);
    END IF;

    IF LOWER(TRIM(COALESCE(v_rec.shipping_payment_type, ''))) = 'free shipping' THEN
      v_has_free_shipping := true;
    END IF;

    IF v_rec.status = ANY(v_unpicked_statuses) THEN
      SELECT
        COUNT(*)::integer,
        COUNT(*) FILTER (WHERE COALESCE(is_packed, false))::integer
      INTO v_total_items_cnt, v_packed_items_cnt
      FROM public.order_items
      WHERE order_id = v_rec.id;

      SELECT COUNT(*)::integer
      INTO v_shelf_picks_cnt
      FROM public.shelf_stock_order_picks
      WHERE order_id = v_rec.id AND COALESCE(picked_qty, 0) > 0;

      IF (v_packed_items_cnt > 0 OR v_shelf_picks_cnt > 0) AND (v_total_items_cnt = 0 OR v_packed_items_cnt < v_total_items_cnt) THEN
        RAISE EXCEPTION 'Order #% is % with partially packed items. Move it to Picked/Photo before merging.',
          upper(left(v_rec.id::text, 7)), v_rec.status;
      ELSIF v_packed_items_cnt > 0 OR v_shelf_picks_cnt > 0 THEN
        v_has_picked := true;
        v_reverted_from_packed := true;
      ELSE
        v_has_unpicked := true;
      END IF;
    ELSIF v_rec.status = ANY(v_picked_statuses) THEN
      v_has_picked := true;
    ELSE
      RAISE EXCEPTION 'Order #% is in status "%" and cannot be merged.', upper(left(v_rec.id::text, 7)), v_rec.status;
    END IF;

    IF v_rec.status <> 'Pending Payment' THEN
      v_all_pending_payment := false;
    END IF;
    IF v_rec.status <> 'Waiting for Stock' THEN
      v_all_waiting_for_stock := false;
    END IF;
    IF v_rec.status = 'Picked' THEN
      v_has_only_picked := true;
    END IF;
    IF v_rec.status IN ('Packed', 'For Shipping')
       OR v_has_boxes_cfg
       OR v_rec.packed_at IS NOT NULL
       OR COALESCE(v_rec.shipping_verified, false) THEN
      v_reverted_from_packed := true;
    END IF;
    IF COALESCE(v_rec.is_printed, false) THEN
      v_any_printed := true;
      v_needs_reprint_alert := true;
    END IF;
  END LOOP;

  IF v_orders_count <> array_length(v_all_ids, 1) OR v_target_rec.id IS NULL THEN
    RAISE EXCEPTION 'One or more selected orders were not found.';
  END IF;

  IF v_has_unpicked AND v_has_picked THEN
    RAISE EXCEPTION 'Cannot merge unpicked orders with already-picked/packed orders. Pick the unpicked order first or merge within the same stage.';
  END IF;

  v_stage_group := CASE WHEN v_has_picked THEN 'picked' ELSE 'unpicked' END;
  IF v_stage_group = 'picked' THEN
    v_needs_reprint_alert := true;
  END IF;

  SELECT COUNT(DISTINCT customer_id), MIN(customer_id::text)::uuid
  INTO v_distinct_customers, v_customer_id
  FROM public.orders
  WHERE id = ANY(v_all_ids);

  IF v_customer_id IS NULL OR v_distinct_customers <> 1 THEN
    RAISE EXCEPTION 'All merged orders must belong to the same customer.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.bus_shipment_orders WHERE order_id = ANY(v_all_ids)) THEN
    RAISE EXCEPTION 'One or more orders are already assigned to a bus shipment.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.customer_returns
    WHERE order_id = ANY(v_all_ids)
      AND COALESCE(status, 'open') NOT IN ('closed', 'cancelled')
      AND NOT (
        source = 'rts'
        AND COALESCE(partial, false) = false
        AND outcome = 'reship'
        AND outcome_done_at IS NOT NULL
        AND replacement_order_id IS NULL
      )
  ) THEN
    RAISE EXCEPTION 'One or more orders have an open return case and cannot be merged.';
  END IF;

  v_target_short := upper(left(p_target_order_id::text, 7));
  SELECT string_agg('#' || upper(left(x::text, 7)), ', ' ORDER BY x)
  INTO v_source_shorts_csv
  FROM unnest(v_source_ids) AS x;

  -- Bypass shelf sync trigger while folding items & cancelling absorbed orders.
  PERFORM set_config('app.merging_orders', 'true', true);

  -- 1) Move order_items onto target and clear is_packed so combined items pack together.
  UPDATE public.order_items
  SET order_id = p_target_order_id,
      is_packed = false
  WHERE order_id = ANY(v_source_ids);
  GET DIAGNOSTICS v_moved_items = ROW_COUNT;

  UPDATE public.order_items
  SET is_packed = false
  WHERE order_id = p_target_order_id AND is_packed = true;

  -- Combine duplicate lines sharing (product_id, selling_price_at_sale, discount, price_type, has_cost).
  -- Keep 0-cost (unbackfilled) lines separate from >0-cost lines so COGS is never diluted.
  FOR v_dup IN
    SELECT
      (array_agg(id ORDER BY id))[1] AS keep_id,
      array_agg(id ORDER BY id) AS all_ids,
      SUM(COALESCE(quantity, 0))::integer AS total_qty,
      ROUND(
        SUM(COALESCE(quantity, 0) * COALESCE(cost_price_at_sale, 0))
        / NULLIF(SUM(COALESCE(quantity, 0)), 0),
        2
      ) AS avg_cost
    FROM public.order_items
    WHERE order_id = p_target_order_id
      AND product_id IS NOT NULL
    GROUP BY
      product_id,
      COALESCE(selling_price_at_sale, 0),
      COALESCE(discount, 0),
      COALESCE(price_type, ''),
      (COALESCE(cost_price_at_sale, 0) > 0)
    HAVING COUNT(*) > 1
  LOOP
    UPDATE public.order_items
    SET quantity = v_dup.total_qty,
        cost_price_at_sale = COALESCE(v_dup.avg_cost, 0)
    WHERE id = v_dup.keep_id;

    DELETE FROM public.order_items
    WHERE id = ANY(v_dup.all_ids) AND id <> v_dup.keep_id;
  END LOOP;

  -- 2) Fold shelf_stock_order_picks from sources onto target so shelf_stock never drifts.
  INSERT INTO public.shelf_stock_order_picks (order_id, product_id, picked_qty, updated_at)
  SELECT p_target_order_id, product_id, SUM(picked_qty)::integer, now()
  FROM public.shelf_stock_order_picks
  WHERE order_id = ANY(v_source_ids)
  GROUP BY product_id
  ON CONFLICT (order_id, product_id)
  DO UPDATE SET
    picked_qty = public.shelf_stock_order_picks.picked_qty + excluded.picked_qty,
    updated_at = now();

  DELETE FROM public.shelf_stock_order_picks
  WHERE order_id = ANY(v_source_ids);

  -- 3) Resolve order-level (product_id IS NULL) and stale non-Picked-(with issue) open issues,
  --    then consolidate real Picked (with issue) product issues using MAX per (order_id, product_id)
  --    to match shelf_order_targets() exactly.
  UPDATE public.order_issues
  SET status = 'resolved',
      updated_at = now()
  WHERE order_id = ANY(v_all_ids)
    AND status = 'open'
    AND (product_id IS NULL OR NOT (order_id = ANY(v_picked_with_issue_ids)));

  IF COALESCE(array_length(v_picked_with_issue_ids, 1), 0) > 0 THEN
    FOR v_issue_prod IN
      WITH per_order AS (
        SELECT
          order_id,
          product_id,
          MAX(COALESCE(NULLIF(out_of_stock_qty, 0), 1))::integer AS order_os_qty
        FROM public.order_issues
        WHERE order_id = ANY(v_picked_with_issue_ids)
          AND status = 'open'
          AND product_id IS NOT NULL
        GROUP BY order_id, product_id
      )
      SELECT
        product_id,
        SUM(order_os_qty)::integer AS combined_os_qty
      FROM per_order
      GROUP BY product_id
    LOOP
      SELECT id INTO v_keep_issue_id
      FROM public.order_issues
      WHERE order_id = ANY(v_picked_with_issue_ids)
        AND status = 'open'
        AND product_id = v_issue_prod.product_id
      ORDER BY (order_id = p_target_order_id) DESC, created_at ASC, id ASC
      LIMIT 1;

      IF v_keep_issue_id IS NOT NULL THEN
        UPDATE public.order_issues
        SET order_id = p_target_order_id,
            out_of_stock_qty = v_issue_prod.combined_os_qty,
            updated_at = now()
        WHERE id = v_keep_issue_id;

        UPDATE public.order_issues
        SET status = 'resolved',
            updated_at = now()
        WHERE order_id = ANY(v_all_ids)
          AND status = 'open'
          AND product_id = v_issue_prod.product_id
          AND id <> v_keep_issue_id;
      END IF;
    END LOOP;
  END IF;

  -- 4) Move non-Rejected payments directly onto target (no Store Credit bounce).
  UPDATE public.payments
  SET order_id = p_target_order_id,
      notes = trim(both E'\n' from coalesce(notes, '') || E'\n[Merged from #' || upper(left(order_id::text, 7)) || ']')
  WHERE order_id = ANY(v_source_ids)
    AND COALESCE(status, '') <> 'Rejected';
  GET DIAGNOSTICS v_moved_payments = ROW_COUNT;

  -- 5) Re-point & consolidate dependent records BEFORE cancelling sources.
  FOR v_prs IN
    SELECT
      purchase_order_item_id,
      (array_agg(id ORDER BY (order_id = p_target_order_id) DESC, created_at ASC, id ASC))[1] AS keep_id,
      array_agg(id ORDER BY (order_id = p_target_order_id) DESC, created_at ASC, id ASC) AS all_ids,
      SUM(COALESCE(quantity, 0))::integer AS total_qty
    FROM public.procurement_request_sources
    WHERE order_id = ANY(v_all_ids)
    GROUP BY purchase_order_item_id
  LOOP
    UPDATE public.procurement_request_sources
    SET order_id = p_target_order_id,
        quantity = v_prs.total_qty
    WHERE id = v_prs.keep_id;

    DELETE FROM public.procurement_request_sources
    WHERE id = ANY(v_prs.all_ids) AND id <> v_prs.keep_id;
  END LOOP;

  UPDATE public.order_borrows
  SET from_order_id = p_target_order_id
  WHERE from_order_id = ANY(v_source_ids);

  UPDATE public.order_borrows
  SET to_order_id = p_target_order_id
  WHERE to_order_id = ANY(v_source_ids);

  DELETE FROM public.order_borrows
  WHERE from_order_id = to_order_id;

  UPDATE public.supplier_flag_answers sfa
  SET order_id = p_target_order_id
  WHERE sfa.order_id = ANY(v_source_ids)
    AND NOT EXISTS (
      SELECT 1 FROM public.supplier_flag_answers ex
      WHERE ex.flag_id = sfa.flag_id AND ex.order_id = p_target_order_id
    );
  DELETE FROM public.supplier_flag_answers WHERE order_id = ANY(v_source_ids);

  IF NOT EXISTS (SELECT 1 FROM public.bus_ship_requests WHERE order_id = p_target_order_id) THEN
    SELECT order_id INTO v_bus_src_id
    FROM public.bus_ship_requests
    WHERE order_id = ANY(v_source_ids)
    ORDER BY requested_at ASC
    LIMIT 1;
    IF v_bus_src_id IS NOT NULL THEN
      UPDATE public.bus_ship_requests SET order_id = p_target_order_id WHERE order_id = v_bus_src_id;
    END IF;
  END IF;
  DELETE FROM public.bus_ship_requests WHERE order_id = ANY(v_source_ids);

  UPDATE public.staff_tasks
  SET order_id = p_target_order_id
  WHERE order_id = ANY(v_source_ids)
    AND status = 'open'
    AND COALESCE(kind, '') <> 'put_back';

  UPDATE public.order_priority_events
  SET order_id = p_target_order_id
  WHERE order_id = ANY(v_source_ids)
    AND COALESCE(kind, '') <> 'paid_notice';

  IF NOT EXISTS (
    SELECT 1 FROM public.order_priority_events
    WHERE order_id = p_target_order_id AND kind = 'paid_notice'
  ) THEN
    SELECT id INTO v_paid_notice_id
    FROM public.order_priority_events
    WHERE order_id = ANY(v_source_ids) AND kind = 'paid_notice'
    ORDER BY created_at ASC, id ASC
    LIMIT 1;

    IF v_paid_notice_id IS NOT NULL THEN
      UPDATE public.order_priority_events
      SET order_id = p_target_order_id
      WHERE id = v_paid_notice_id;
    END IF;
  END IF;
  DELETE FROM public.order_priority_events
  WHERE order_id = ANY(v_source_ids) AND kind = 'paid_notice';

  IF v_stage_group = 'unpicked' AND NOT EXISTS (
    SELECT 1 FROM public.order_pick_skips
    WHERE order_id = p_target_order_id AND resolved_at IS NULL
  ) THEN
    SELECT id INTO v_pick_skip_id
    FROM public.order_pick_skips
    WHERE order_id = ANY(v_source_ids) AND resolved_at IS NULL
    ORDER BY created_at ASC, id ASC
    LIMIT 1;

    IF v_pick_skip_id IS NOT NULL THEN
      UPDATE public.order_pick_skips
      SET order_id = p_target_order_id
      WHERE id = v_pick_skip_id;
    END IF;
  END IF;

  UPDATE public.customer_returns
  SET replacement_order_id = p_target_order_id
  WHERE replacement_order_id = ANY(v_source_ids);

  UPDATE public.messenger_ai_actions
  SET order_id = p_target_order_id
  WHERE order_id = ANY(v_source_ids)
    AND status = 'pending';

  UPDATE public.payment_discrepancies
  SET order_id = p_target_order_id,
      order_short_id = v_target_short
  WHERE order_id = ANY(v_source_ids);

  -- 6) Release/transfer ship holds cleanly BEFORE cancelling sources.
  v_target_is_bus := COALESCE(v_target_rec.not_for_shipping_reason, '') ILIKE 'BUS SHIPPING:%';

  SELECT ARRAY(
    SELECT DISTINCT group_id
    FROM public.order_ship_holds
    WHERE order_id = ANY(v_all_ids) AND released_at IS NULL AND group_id IS NOT NULL
  ) INTO v_hold_group_ids;

  SELECT * INTO v_target_hold
  FROM public.order_ship_holds
  WHERE order_id = p_target_order_id AND released_at IS NULL
  LIMIT 1;

  IF FOUND THEN
    IF v_target_hold.group_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.order_ship_holds h2
      WHERE h2.group_id = v_target_hold.group_id
        AND h2.released_at IS NULL
        AND NOT (h2.order_id = ANY(v_all_ids))
    ) THEN
      -- Target's group has no unmerged siblings left: dissolve it now so an active hold from a
      -- third source order (if any) can still transfer cleanly onto target.
      UPDATE public.order_ship_holds
      SET released_at = now(),
          released_by_name = v_actor,
          release_reason = 'merged',
          updated_by_name = v_actor,
          updated_at = now()
      WHERE id = v_target_hold.id;

      IF NOT v_target_is_bus THEN
        UPDATE public.orders
        SET not_for_shipping_reason = NULL
        WHERE id = p_target_order_id;
      END IF;
      v_has_target_hold := v_target_is_bus;
    ELSE
      v_has_target_hold := true;
    END IF;
  ELSE
    v_has_target_hold := v_target_is_bus;
  END IF;

  IF NOT v_has_target_hold THEN
    -- Only consider active source holds that are either standalone (group_id IS NULL) or belong
    -- to a group with unmerged active siblings (never dead all-merged groups).
    SELECT h.*, o.not_for_shipping_reason AS ord_reason
    INTO v_transfer_hold
    FROM public.order_ship_holds h
    JOIN public.orders o ON o.id = h.order_id
    WHERE h.order_id = ANY(v_source_ids)
      AND h.released_at IS NULL
      AND (
        h.group_id IS NULL
        OR EXISTS (
          SELECT 1 FROM public.order_ship_holds h2
          WHERE h2.group_id = h.group_id
            AND h2.released_at IS NULL
            AND NOT (h2.order_id = ANY(v_all_ids))
        )
      )
    ORDER BY (h.group_id IS NULL) ASC, h.created_at ASC
    LIMIT 1;

    IF FOUND THEN
      v_transfer_reason := v_transfer_hold.ord_reason;
    END IF;
  END IF;

  UPDATE public.order_ship_holds
  SET released_at = now(),
      released_by_name = v_actor,
      release_reason = 'merged',
      updated_by_name = v_actor,
      updated_at = now()
  WHERE order_id = ANY(v_source_ids) AND released_at IS NULL;

  IF NOT v_has_target_hold AND v_transfer_hold.id IS NOT NULL THEN
    INSERT INTO public.order_ship_holds (
      order_id, group_id, kind, ship_via, note, check_on, ask_again_at,
      created_by_name, created_at, updated_by_name, updated_at, converted_from
    ) VALUES (
      p_target_order_id,
      v_transfer_hold.group_id,
      v_transfer_hold.kind,
      v_transfer_hold.ship_via,
      v_transfer_hold.note,
      v_transfer_hold.check_on,
      v_transfer_hold.ask_again_at,
      v_transfer_hold.created_by_name,
      v_transfer_hold.created_at,
      v_actor,
      now(),
      v_transfer_hold.converted_from
    );

    IF v_transfer_hold.group_id IS NULL THEN
      UPDATE public.orders
      SET not_for_shipping_reason = COALESCE(
        NULLIF(TRIM(v_transfer_reason), ''),
        NULLIF(TRIM(v_transfer_hold.note), ''),
        'On hold (merged order)'
      )
      WHERE id = p_target_order_id;
    END IF;
  END IF;

  IF v_hold_group_ids IS NOT NULL THEN
    FOREACH v_gid IN ARRAY v_hold_group_ids LOOP
      SELECT COUNT(*)::integer, MIN(order_id::text)::uuid
      INTO v_rem_count, v_rem_order_id
      FROM public.order_ship_holds
      WHERE group_id = v_gid AND released_at IS NULL;

      IF v_rem_count = 1 AND v_rem_order_id = p_target_order_id THEN
        UPDATE public.order_ship_holds
        SET released_at = now(),
            released_by_name = v_actor,
            release_reason = 'merged',
            updated_by_name = v_actor,
            updated_at = now()
        WHERE group_id = v_gid AND order_id = p_target_order_id AND released_at IS NULL;

        IF NOT v_target_is_bus THEN
          UPDATE public.orders
          SET not_for_shipping_reason = NULL
          WHERE id = p_target_order_id;
        END IF;
      ELSIF v_rem_count = 1 THEN
        SELECT h.id, h.order_id, h.ship_via, h.note INTO v_sib
        FROM public.order_ship_holds h
        WHERE h.group_id = v_gid AND h.released_at IS NULL
        LIMIT 1;

        v_new_reason := 'Other: Ship-together order merged into #' || v_target_short || ' — ready to ship?'
          || CASE WHEN v_sib.ship_via = 'bus' THEN ' (bus)' ELSE '' END;

        UPDATE public.order_ship_holds
        SET group_id = NULL,
            kind = 'other',
            check_on = v_today_ph,
            ask_again_at = NULL,
            note = trim(both ' ' from coalesce(nullif(note, ''), '')
              || CASE WHEN coalesce(note, '') <> '' THEN ' · ' ELSE '' END
              || 'Ship-together order merged into #' || v_target_short || ' — ready to ship?'),
            updated_by_name = v_actor,
            updated_at = now()
        WHERE id = v_sib.id;

        UPDATE public.orders
        SET not_for_shipping_reason = v_new_reason
        WHERE id = v_sib.order_id;
      ELSIF v_rem_count > 1 THEN
        FOR v_sib IN
          SELECT h.id, h.order_id, h.ship_via, h.note
          FROM public.order_ship_holds h
          WHERE h.group_id = v_gid AND h.released_at IS NULL
        LOOP
          SELECT string_agg('#' || upper(left(h2.order_id::text, 7)), ', ' ORDER BY h2.created_at)
          INTO v_other_shorts
          FROM public.order_ship_holds h2
          WHERE h2.group_id = v_gid AND h2.released_at IS NULL AND h2.order_id <> v_sib.order_id;

          IF COALESCE(v_other_shorts, '') <> '' THEN
            v_new_reason := 'Ships with ' || v_other_shorts
              || CASE WHEN v_sib.ship_via = 'bus' THEN ' (bus)' ELSE '' END
              || CASE WHEN COALESCE(v_sib.note, '') <> '' THEN ': ' || v_sib.note ELSE '' END;

            UPDATE public.orders
            SET not_for_shipping_reason = v_new_reason
            WHERE id = v_sib.order_id;
          END IF;
        END LOOP;
      END IF;
    END LOOP;
  END IF;

  -- 7) Compute resulting status, combined financials, and metadata.
  SELECT COUNT(*)::integer INTO v_open_issues_count
  FROM public.order_issues
  WHERE order_id = p_target_order_id
    AND status = 'open'
    AND product_id IS NOT NULL;

  IF v_stage_group = 'unpicked' THEN
    v_new_status := CASE
      WHEN v_all_pending_payment THEN 'Pending Payment'
      WHEN v_all_waiting_for_stock THEN 'Waiting for Stock'
      ELSE 'Processing'
    END;
  ELSE
    IF v_open_issues_count > 0 THEN
      v_new_status := 'Picked (with issue)';
    ELSIF v_has_only_picked THEN
      v_new_status := 'Picked';
    ELSE
      v_new_status := 'Photo';
    END IF;
  END IF;

  SELECT
    ROUND(COALESCE(SUM(COALESCE(subtotal, 0)), 0), 2),
    ROUND(COALESCE(SUM(COALESCE(total_discount, 0)), 0), 2),
    ROUND(COALESCE(SUM(COALESCE(insurance_fee, 0)), 0), 2),
    ROUND(COALESCE(SUM(COALESCE(shipping_fee, 0)), 0), 2),
    ROUND(COALESCE(SUM(COALESCE(platform_fees, 0)), 0), 2),
    ROUND(COALESCE(SUM(COALESCE(total_amount, 0)), 0), 2),
    ROUND(COALESCE(SUM(LEAST(GREATEST(0, COALESCE(amount_paid, 0)), GREATEST(0, COALESCE(total_amount, 0)))), 0), 2),
    MAX(NULLIF(installment_months, 0)) FILTER (WHERE id = ANY(v_source_ids)),
    MIN(next_due_date)
  INTO
    v_new_subtotal,
    v_new_discount,
    v_new_insurance,
    v_new_shipping_fee,
    v_new_platform_fees,
    v_new_total,
    v_combined_paid,
    v_src_max_inst_months,
    v_new_next_due_date
  FROM public.orders
  WHERE id = ANY(v_all_ids);

  v_new_amount_paid := ROUND(LEAST(v_combined_paid, v_new_total), 2);
  v_new_balance_due := ROUND(GREATEST(0, v_new_total - v_new_amount_paid), 2);

  IF p_payment_method = 'Installment' THEN
    v_new_inst_months := COALESCE(
      NULLIF(p_installment_months, 0),
      NULLIF(v_target_rec.installment_months, 0),
      v_src_max_inst_months,
      3
    );
    v_new_monthly := CASE
      WHEN COALESCE(v_new_inst_months, 0) > 0 THEN ROUND(v_new_balance_due / v_new_inst_months, 2)
      ELSE v_target_rec.monthly_payment
    END;
  END IF;

  IF p_payment_method NOT IN ('Installment', 'Lay-away') THEN
    v_new_next_due_date := NULL;
  END IF;

  -- Coalesce shipping metadata from sources when target lacks them; preserve 'free shipping' if any order had it.
  IF v_has_free_shipping THEN
    v_new_shipping_payment_type := 'free shipping';
  ELSE
    SELECT COALESCE(
      NULLIF(TRIM(v_target_rec.shipping_payment_type), ''),
      (SELECT NULLIF(TRIM(shipping_payment_type), '') FROM public.orders WHERE id = ANY(v_source_ids) AND NULLIF(TRIM(shipping_payment_type), '') IS NOT NULL ORDER BY order_date ASC LIMIT 1)
    ) INTO v_new_shipping_payment_type;
  END IF;

  SELECT COALESCE(
    NULLIF(v_target_rec.shipping_amount, 0),
    (SELECT shipping_amount FROM public.orders WHERE id = ANY(v_source_ids) AND COALESCE(shipping_amount, 0) > 0 ORDER BY order_date ASC LIMIT 1),
    v_target_rec.shipping_amount
  ) INTO v_new_shipping_amount;

  SELECT COALESCE(
    NULLIF(TRIM(v_target_rec.shipping_name), ''),
    (SELECT NULLIF(TRIM(shipping_name), '') FROM public.orders WHERE id = ANY(v_source_ids) AND NULLIF(TRIM(shipping_name), '') IS NOT NULL ORDER BY order_date ASC LIMIT 1)
  ) INTO v_new_shipping_name;

  SELECT COALESCE(
    NULLIF(TRIM(v_target_rec.shipping_phone), ''),
    (SELECT NULLIF(TRIM(shipping_phone), '') FROM public.orders WHERE id = ANY(v_source_ids) AND NULLIF(TRIM(shipping_phone), '') IS NOT NULL ORDER BY order_date ASC LIMIT 1)
  ) INTO v_new_shipping_phone;

  SELECT COALESCE(
    v_target_rec.shipping_address,
    (SELECT shipping_address FROM public.orders WHERE id = ANY(v_source_ids) AND shipping_address IS NOT NULL ORDER BY order_date ASC LIMIT 1)
  ) INTO v_new_shipping_address;

  SELECT string_agg(distinct_instr, E'\n')
  INTO v_new_delivery_instructions
  FROM (
    SELECT DISTINCT NULLIF(TRIM(delivery_instructions), '') AS distinct_instr
    FROM public.orders
    WHERE id = ANY(v_all_ids)
      AND NULLIF(TRIM(delivery_instructions), '') IS NOT NULL
  ) di;

  SELECT string_agg(distinct_note, E'\n')
  INTO v_merged_notes
  FROM (
    SELECT DISTINCT NULLIF(TRIM(notes), '') AS distinct_note
    FROM public.orders
    WHERE id = ANY(v_all_ids)
      AND NULLIF(TRIM(notes), '') IS NOT NULL
  ) s;

  v_merged_notes := trim(both E'\n' from coalesce(v_merged_notes, '') || E'\n[Merged orders: ' || v_source_shorts_csv || ' by ' || v_actor || ']');

  -- 8) Update target order row (leave target.is_printed untouched so unprinted targets stay in "To Print").
  UPDATE public.orders
  SET status = v_new_status,
      payment_method = p_payment_method,
      installment_months = v_new_inst_months,
      monthly_payment = v_new_monthly,
      next_due_date = v_new_next_due_date,
      subtotal = v_new_subtotal,
      total_discount = v_new_discount,
      insurance_fee = v_new_insurance,
      shipping_fee = v_new_shipping_fee,
      platform_fees = v_new_platform_fees,
      total_amount = v_new_total,
      amount_paid = v_new_amount_paid,
      balance_due = v_new_balance_due,
      notes = v_merged_notes,
      shipping_payment_type = v_new_shipping_payment_type,
      shipping_amount = v_new_shipping_amount,
      shipping_name = v_new_shipping_name,
      shipping_phone = v_new_shipping_phone,
      shipping_address = v_new_shipping_address,
      delivery_instructions = v_new_delivery_instructions,
      boxes_config = CASE WHEN v_reverted_from_packed THEN NULL ELSE boxes_config END,
      package_length = CASE WHEN v_reverted_from_packed THEN NULL ELSE package_length END,
      package_width = CASE WHEN v_reverted_from_packed THEN NULL ELSE package_width END,
      package_height = CASE WHEN v_reverted_from_packed THEN NULL ELSE package_height END,
      package_weight = CASE WHEN v_reverted_from_packed THEN NULL ELSE package_weight END,
      packed_at = CASE WHEN v_reverted_from_packed THEN NULL ELSE packed_at END,
      shipping_verified = CASE WHEN v_reverted_from_packed THEN false ELSE shipping_verified END
  WHERE id = p_target_order_id;

  -- 9) Log and cancel absorbed source orders (zeroing financials after snapshotting).
  FOR v_rec IN
    SELECT * FROM public.orders WHERE id = ANY(v_source_ids) ORDER BY id
  LOOP
    INSERT INTO public.order_logs (order_id, status, user_name, snapshot_data)
    VALUES (
      v_rec.id,
      'Cancelled',
      v_actor,
      jsonb_build_object(
        'from_status', v_rec.status,
        'reason', 'Merged into #' || v_target_short,
        'merged_into', p_target_order_id,
        'original_total', v_rec.total_amount,
        'original_amount_paid', v_rec.amount_paid,
        'via', 'merge_orders'
      )
    );

    UPDATE public.orders
    SET status = 'Cancelled',
        total_amount = 0,
        subtotal = 0,
        total_discount = 0,
        insurance_fee = 0,
        shipping_fee = 0,
        platform_fees = 0,
        amount_paid = 0,
        balance_due = 0,
        completed_at = NULL,
        not_for_shipping_reason = NULL,
        boxes_config = NULL,
        shipping_verified = false,
        notes = trim(both E'\n' from coalesce(notes, '') || E'\n[Merged into #' || v_target_short || ']')
    WHERE id = v_rec.id;
  END LOOP;

  -- 10) Log merge event on target order.
  INSERT INTO public.order_logs (order_id, status, user_name, snapshot_data)
  VALUES (
    p_target_order_id,
    'Orders Merged',
    v_actor,
    jsonb_build_object(
      'target_order_id', p_target_order_id,
      'source_order_ids', v_source_ids,
      'previous_status', v_target_rec.status,
      'new_status', v_new_status,
      'payment_method', p_payment_method,
      'total_amount', v_new_total,
      'amount_paid', v_new_amount_paid,
      'balance_due', v_new_balance_due,
      'moved_items', v_moved_items,
      'moved_payments', v_moved_payments,
      'reverted_from_packed', v_reverted_from_packed
    )
  );

  -- Re-enable shelf sync and run exact reconciliation on target.
  PERFORM set_config('app.merging_orders', 'false', true);
  PERFORM public.sync_order_shelf_picks(p_target_order_id, 'merge');

  RETURN jsonb_build_object(
    'targetOrderId', p_target_order_id,
    'targetShortId', v_target_short,
    'sourceOrderIds', v_source_ids,
    'newStatus', v_new_status,
    'paymentMethod', p_payment_method,
    'totalAmount', v_new_total,
    'amountPaid', v_new_amount_paid,
    'balanceDue', v_new_balance_due,
    'movedItems', v_moved_items,
    'movedPayments', v_moved_payments,
    'revertedFromPacked', v_reverted_from_packed,
    'needsReprintAlert', v_needs_reprint_alert
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.move_order_payment(p_source_order_id uuid, p_target_order_id uuid, p_amount numeric, p_actor_name text, p_target_payment_method text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_actor text := COALESCE(NULLIF(TRIM(p_actor_name), ''), 'Staff');
  v_note text := NULLIF(TRIM(COALESCE(p_note, '')), '');
  v_tgt_method_param text := NULLIF(TRIM(COALESCE(p_target_payment_method, '')), '');
  v_src RECORD;
  v_tgt RECORD;
  v_src_short text;
  v_tgt_short text;
  v_allowed_src text[] := ARRAY[
    'Pending Payment', 'Processing', 'Waiting for Stock', 'On-Hold',
    'Picked', 'Picked (with issue)', 'Photo', 'Packed', 'For Shipping'
  ];
  v_blocked_tgt text[] := ARRAY['Cancelled', 'Returned', 'Completed', 'Payment Received (COD)'];
  v_has_box_tracking boolean := false;

  v_src_total numeric := 0;
  v_src_paid numeric := 0;
  v_effective_src_paid numeric := 0;
  v_backed numeric := 0;
  v_movable numeric := 0;
  v_tgt_paid numeric := 0;
  v_tgt_balance numeric := 0;
  v_move numeric := 0;
  v_max_move numeric := 0;

  v_left numeric := 0;
  v_pay RECORD;
  v_take numeric := 0;
  v_transfer uuid;
  v_transfer_amt numeric := 0;
  v_moved_rows integer := 0;
  v_split_rows integer := 0;

  v_new_src_paid numeric := 0;
  v_new_src_balance numeric := 0;
  v_src_paid_ship_type boolean := false;
  v_reset_src_ship boolean := false;

  v_new_tgt_paid numeric := 0;
  v_new_tgt_balance numeric := 0;
  v_eff_tgt_method text;
  v_new_tgt_status text;
BEGIN
  IF p_source_order_id IS NULL OR p_target_order_id IS NULL THEN
    RAISE EXCEPTION 'Source and target orders are required.';
  END IF;
  IF p_source_order_id = p_target_order_id THEN
    RAISE EXCEPTION 'Pick a different target order.';
  END IF;
  IF v_tgt_method_param IS NOT NULL AND v_tgt_method_param NOT IN ('COD', 'Lay-away', 'Full Payment', 'Installment') THEN
    RAISE EXCEPTION 'Invalid target payment method: %', v_tgt_method_param;
  END IF;

  -- Lock both orders in deterministic UUID order to prevent deadlocks.
  PERFORM 1
    FROM public.orders
   WHERE id IN (p_source_order_id, p_target_order_id)
   ORDER BY id ASC
   FOR UPDATE;

  SELECT * INTO v_src FROM public.orders WHERE id = p_source_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Source order not found.';
  END IF;

  SELECT * INTO v_tgt FROM public.orders WHERE id = p_target_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target order not found.';
  END IF;

  v_src_short := upper(left(v_src.id::text, 7));
  v_tgt_short := upper(left(v_tgt.id::text, 7));

  IF v_src.customer_id IS NULL OR v_src.customer_id <> v_tgt.customer_id THEN
    RAISE EXCEPTION 'Payments can only be moved between orders of the same customer.';
  END IF;

  -- Lock active source payment rows in deterministic order before reading/splitting.
  PERFORM 1
    FROM public.payments
   WHERE order_id = v_src.id
     AND COALESCE(status, '') <> 'Rejected'
     AND COALESCE(amount, 0) > 0
   ORDER BY id ASC
   FOR UPDATE;

  -- ---------- Source order guards ----------
  IF NOT (v_src.status = ANY(v_allowed_src)) THEN
    RAISE EXCEPTION 'Order #% is "%" and cannot move payments out.', v_src_short, v_src.status;
  END IF;

  IF NULLIF(TRIM(COALESCE(v_src.tracking_number, '')), '') IS NOT NULL THEN
    RAISE EXCEPTION 'Order #% already has a tracking number (%).', v_src_short, v_src.tracking_number;
  END IF;

  IF jsonb_typeof(v_src.boxes_config) = 'array' THEN
    SELECT EXISTS (
      SELECT 1
        FROM jsonb_array_elements(v_src.boxes_config) b
       WHERE NULLIF(TRIM(COALESCE(b->>'tracking_number', '')), '') IS NOT NULL
    ) INTO v_has_box_tracking;
    IF v_has_box_tracking THEN
      RAISE EXCEPTION 'Order #% already has box tracking numbers.', v_src_short;
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.bus_shipment_orders WHERE order_id = v_src.id) THEN
    RAISE EXCEPTION 'Order #% is already on a bus shipment.', v_src_short;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.customer_returns cr
     WHERE cr.order_id = v_src.id
       AND lower(COALESCE(cr.status, 'open')) NOT IN ('closed', 'cancelled')
       AND NOT (
         COALESCE(cr.source, '') = 'rts'
         AND NOT COALESCE(cr.partial, false)
         AND COALESCE(cr.outcome, '') = 'reship'
         AND cr.outcome_done_at IS NOT NULL
         AND cr.replacement_order_id IS NULL
       )
  ) THEN
    RAISE EXCEPTION 'Order #% has an open return case.', v_src_short;
  END IF;

  v_src_total := ROUND(GREATEST(0, COALESCE(v_src.total_amount, 0)), 2);
  v_src_paid := ROUND(GREATEST(0, COALESCE(v_src.amount_paid, 0)), 2);
  v_effective_src_paid := ROUND(LEAST(v_src_paid, v_src_total), 2);
  IF v_src_paid <= 0.009 THEN
    RAISE EXCEPTION 'Order #% has ₱0 paid to move.', v_src_short;
  END IF;

  SELECT ROUND(COALESCE(SUM(amount), 0), 2),
         ROUND(COALESCE(SUM(
           CASE
             WHEN COALESCE(payment_method, '') = 'SPX COD Remittance' THEN 0
             WHEN COALESCE(notes, '') ILIKE '%[SPX Shipping Fee covered by Store Credit:%' THEN 0
             WHEN COALESCE(notes, '') ILIKE '%[Tip / Keep the change%' THEN 0
             WHEN fee_type IS NOT NULL AND COALESCE(fee_amount, 0) <= 0 THEN 0
             ELSE GREATEST(0, amount - COALESCE(fee_amount, 0))
           END
         ), 0), 2)
    INTO v_backed, v_movable
    FROM public.payments
   WHERE order_id = v_src.id
     AND COALESCE(status, '') <> 'Rejected'
     AND COALESCE(amount, 0) > 0;

  IF v_src_paid > v_backed + 1.00 THEN
    RAISE EXCEPTION 'Order #% shows ₱% paid, but its payments add up to ₱%. Fix the payments first (Payment & Remittance Audit → Unlogged Paid).',
      v_src_short, v_src_paid, v_backed;
  END IF;

  IF v_effective_src_paid <= 0.009 THEN
    RAISE EXCEPTION 'Order #% has ₱0 movable paid balance (overpayment above total is already in store credit).', v_src_short;
  END IF;

  IF v_movable <= 0.009 THEN
    RAISE EXCEPTION 'No movable item payments on #% (fee-only or remittance payments cannot move).', v_src_short;
  END IF;

  -- ---------- Target order guards ----------
  IF v_tgt.status = ANY(v_blocked_tgt) THEN
    RAISE EXCEPTION 'Order #% is "%" and cannot receive payments.', v_tgt_short, v_tgt.status;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.customer_returns cr
     WHERE cr.order_id = v_tgt.id
       AND lower(COALESCE(cr.status, 'open')) NOT IN ('closed', 'cancelled')
       AND NOT (
         COALESCE(cr.source, '') = 'rts'
         AND NOT COALESCE(cr.partial, false)
         AND COALESCE(cr.outcome, '') = 'reship'
         AND cr.outcome_done_at IS NOT NULL
         AND cr.replacement_order_id IS NULL
       )
  ) THEN
    RAISE EXCEPTION 'Order #% has an open return case.', v_tgt_short;
  END IF;

  v_tgt_paid := ROUND(GREATEST(0, COALESCE(v_tgt.amount_paid, 0)), 2);
  v_tgt_balance := ROUND(GREATEST(0, COALESCE(v_tgt.total_amount, 0) - v_tgt_paid), 2);
  IF v_tgt_balance <= 0.009 THEN
    RAISE EXCEPTION 'Order #% already has ₱0 balance due.', v_tgt_short;
  END IF;

  -- ---------- Amount validation ----------
  v_move := ROUND(COALESCE(p_amount, 0), 2);
  IF v_move <= 0.009 THEN
    RAISE EXCEPTION 'Amount to move must be greater than ₱0.';
  END IF;

  v_max_move := ROUND(LEAST(v_effective_src_paid, v_movable, v_tgt_balance), 2);
  IF v_move > v_max_move + 0.009 THEN
    RAISE EXCEPTION 'You can move up to ₱% from #% to #%.', v_max_move, v_src_short, v_tgt_short;
  END IF;
  v_move := LEAST(v_move, v_max_move);

  -- ---------- Move / split payments, newest first ----------
  v_left := v_move;
  FOR v_pay IN
    SELECT p.*,
           CASE
             WHEN p.fee_type IS NOT NULL AND COALESCE(p.fee_amount, 0) <= 0 THEN 0
             ELSE ROUND(GREATEST(0, p.amount - COALESCE(p.fee_amount, 0)), 2)
           END AS movable,
           (p.fee_type IS NOT NULL OR COALESCE(p.fee_amount, 0) <> 0) AS has_fee
      FROM public.payments p
     WHERE p.order_id = v_src.id
       AND COALESCE(p.status, '') <> 'Rejected'
       AND COALESCE(p.amount, 0) > 0
       AND COALESCE(p.payment_method, '') <> 'SPX COD Remittance'
       AND COALESCE(p.notes, '') NOT ILIKE '%[SPX Shipping Fee covered by Store Credit:%'
       AND COALESCE(p.notes, '') NOT ILIKE '%[Tip / Keep the change%'
     ORDER BY p.payment_date DESC NULLS LAST, p.created_at DESC
  LOOP
    EXIT WHEN v_left <= 0.009;
    CONTINUE WHEN v_pay.movable <= 0.009;

    IF NOT v_pay.has_fee AND v_pay.amount <= v_left + 0.009 THEN
      UPDATE public.payments
         SET order_id = v_tgt.id,
             notes = trim(both E'\n' from COALESCE(notes, '') || E'\n[Moved from #' || v_src_short
               || CASE WHEN v_note IS NOT NULL THEN ': ' || v_note ELSE '' END || ']')
       WHERE id = v_pay.id;
      v_left := ROUND(v_left - v_pay.amount, 2);
      v_moved_rows := v_moved_rows + 1;
    ELSE
      v_take := ROUND(LEAST(v_left, v_pay.movable), 2);
      v_transfer := COALESCE(v_pay.transfer_id, gen_random_uuid());
      v_transfer_amt := COALESCE(v_pay.transfer_amount, v_pay.amount);

      UPDATE public.payments
         SET amount = ROUND(amount - v_take, 2),
             transfer_id = v_transfer,
             transfer_amount = v_transfer_amt,
             notes = trim(both E'\n' from COALESCE(notes, '') || E'\n[Moved ₱' || v_take || ' to #' || v_tgt_short
               || CASE WHEN v_note IS NOT NULL THEN ': ' || v_note ELSE '' END || ']')
       WHERE id = v_pay.id;

      INSERT INTO public.payments (
        order_id, amount, payment_date, payment_method, notes, proof_url, status, reference_number,
        ocr_amount, transfer_id, transfer_amount, ocr_payment_date, ocr_payment_time,
        receiver_check_status, receiver_matched_account, receiver_detected_value,
        cashier_status, cashier_confirmed_by, cashier_confirmed_by_name, cashier_confirmed_at, cash_turnover_id,
        fee_type, fee_amount
      ) VALUES (
        v_tgt.id, v_take, v_pay.payment_date, v_pay.payment_method,
        '[Moved from #' || v_src_short || CASE WHEN v_note IS NOT NULL THEN ': ' || v_note ELSE '' END || ']',
        v_pay.proof_url, v_pay.status, v_pay.reference_number,
        v_pay.ocr_amount, v_transfer, v_transfer_amt,
        v_pay.ocr_payment_date, v_pay.ocr_payment_time,
        v_pay.receiver_check_status, v_pay.receiver_matched_account, v_pay.receiver_detected_value,
        v_pay.cashier_status, v_pay.cashier_confirmed_by, v_pay.cashier_confirmed_by_name,
        v_pay.cashier_confirmed_at, v_pay.cash_turnover_id, NULL, 0
      );
      v_left := ROUND(v_left - v_take, 2);
      v_split_rows := v_split_rows + 1;
    END IF;
  END LOOP;

  IF v_left > 0.01 THEN
    RAISE EXCEPTION 'Only ₱% of payments on #% can be moved.', ROUND(v_move - v_left, 2), v_src_short;
  END IF;

  -- ---------- Update both orders (bypass redundant shelf sync trigger) ----------
  PERFORM set_config('app.merging_orders', 'true', true);

  v_new_src_paid := ROUND(GREATEST(0, v_effective_src_paid - v_move), 2);
  v_new_src_balance := ROUND(GREATEST(0, v_src_total - v_new_src_paid), 2);
  v_src_paid_ship_type := lower(trim(COALESCE(v_src.shipping_payment_type, ''))) IN ('free shipping', 'paid items, sf only');
  v_reset_src_ship := (v_new_src_balance > 0.009) AND (COALESCE(v_src.shipping_verified, false) OR v_src_paid_ship_type);

  UPDATE public.orders
     SET amount_paid = v_new_src_paid,
         balance_due = v_new_src_balance,
         shipping_verified = CASE WHEN v_reset_src_ship THEN false ELSE shipping_verified END,
         shipping_payment_type = CASE WHEN v_reset_src_ship AND v_src_paid_ship_type THEN NULL ELSE shipping_payment_type END
   WHERE id = v_src.id;

  v_new_tgt_paid := ROUND(v_tgt_paid + v_move, 2);
  v_new_tgt_balance := ROUND(GREATEST(0, COALESCE(v_tgt.total_amount, 0) - v_new_tgt_paid), 2);
  v_eff_tgt_method := CASE
    WHEN v_tgt_method_param = 'Full Payment'
     AND v_tgt.payment_method = 'COD'
     AND v_new_tgt_balance <= 0.009
    THEN 'Full Payment'
    ELSE v_tgt.payment_method
  END;
  v_new_tgt_status := CASE
    WHEN v_new_tgt_balance <= 0.009 AND v_tgt.status IN ('Shipped', 'For Pick-up') THEN
      CASE WHEN v_eff_tgt_method = 'COD' THEN 'Payment Received (COD)' ELSE 'Completed' END
    ELSE v_tgt.status
  END;

  UPDATE public.orders
     SET amount_paid = v_new_tgt_paid,
         balance_due = v_new_tgt_balance,
         payment_method = v_eff_tgt_method,
         status = v_new_tgt_status,
         completed_at = CASE
           WHEN v_new_tgt_status IN ('Completed', 'Payment Received (COD)')
            AND v_tgt.status NOT IN ('Completed', 'Payment Received (COD)')
           THEN COALESCE(completed_at, now())
           ELSE completed_at
         END
   WHERE id = v_tgt.id;

  PERFORM set_config('app.merging_orders', 'false', true);

  -- ---------- Order logs on both orders ----------
  INSERT INTO public.order_logs (order_id, status, user_name, snapshot_data) VALUES
  (v_src.id, 'Payment Moved Out', v_actor, jsonb_build_object(
    'via', 'move_order_payment',
    'target_order_id', v_tgt.id,
    'target_short_code', v_tgt_short,
    'moved_amount', v_move,
    'previous_amount_paid', v_src_paid,
    'effective_previous_amount_paid', v_effective_src_paid,
    'amount_paid', v_new_src_paid,
    'previous_balance_due', ROUND(GREATEST(0, v_src_total - v_effective_src_paid), 2),
    'balance_due', v_new_src_balance,
    'reset_shipping_verified', v_reset_src_ship,
    'note', v_note,
    'summary', 'Moved ₱' || v_move || ' of payment to #' || v_tgt_short
      || CASE WHEN v_note IS NOT NULL THEN ' (' || v_note || ')' ELSE '' END
  )),
  (v_tgt.id, 'Payment Moved In', v_actor, jsonb_build_object(
    'via', 'move_order_payment',
    'source_order_id', v_src.id,
    'source_short_code', v_src_short,
    'moved_amount', v_move,
    'previous_amount_paid', v_tgt_paid,
    'amount_paid', v_new_tgt_paid,
    'previous_balance_due', v_tgt_balance,
    'balance_due', v_new_tgt_balance,
    'previous_payment_method', v_tgt.payment_method,
    'payment_method', v_eff_tgt_method,
    'previous_status', v_tgt.status,
    'status', v_new_tgt_status,
    'note', v_note,
    'summary', 'Received ₱' || v_move || ' payment moved from #' || v_src_short
      || CASE WHEN v_note IS NOT NULL THEN ' (' || v_note || ')' ELSE '' END
  ));

  RETURN jsonb_build_object(
    'sourceOrderId', v_src.id,
    'sourceShortCode', v_src_short,
    'sourceAmountPaid', v_new_src_paid,
    'sourceBalanceDue', v_new_src_balance,
    'resetSourceShippingVerified', v_reset_src_ship,
    'targetOrderId', v_tgt.id,
    'targetShortCode', v_tgt_short,
    'targetAmountPaid', v_new_tgt_paid,
    'targetBalanceDue', v_new_tgt_balance,
    'targetPaymentMethod', v_eff_tgt_method,
    'targetStatus', v_new_tgt_status,
    'movedAmount', v_move,
    'movedRowCount', v_moved_rows,
    'splitRowCount', v_split_rows
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.normalize_customer_name(p_name text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  SELECT LOWER(
    TRIM(
      REGEXP_REPLACE(
        REGEXP_REPLACE(COALESCE(p_name, ''), '\s+[A-Za-z]\.?\s+', ' ', 'g'),
        '\s+', ' ', 'g'
      )
    )
  );
$function$;

CREATE OR REPLACE FUNCTION public.normalize_ph_phone(p_phone text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
AS $function$
DECLARE
  v_digits text := REGEXP_REPLACE(COALESCE(p_phone, ''), '[^0-9]', '', 'g');
  v_norm text := '';
BEGIN
  IF v_digits ~ '^00639[0-9]{9}$' AND LENGTH(v_digits) = 14 THEN
    v_norm := SUBSTRING(v_digits FROM 5 FOR 10);
  ELSIF v_digits ~ '^639[0-9]{9}$' AND LENGTH(v_digits) = 12 THEN
    v_norm := SUBSTRING(v_digits FROM 3 FOR 10);
  ELSIF v_digits ~ '^09[0-9]{9}$' AND LENGTH(v_digits) = 11 THEN
    v_norm := SUBSTRING(v_digits FROM 2 FOR 10);
  ELSIF v_digits ~ '^9[0-9]{9}$' AND LENGTH(v_digits) = 10 THEN
    v_norm := v_digits;
  ELSE
    RETURN '';
  END IF;

  -- Exclude NegoPinoy's own official GCash numbers
  IF v_norm IN ('9171869554', '9232902128') THEN
    RETURN '';
  END IF;

  RETURN v_norm;
END;
$function$;

CREATE OR REPLACE FUNCTION public.pdd_add_open_po_lines_to_parcel(p_parcel_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_parcel public.inbound_parcels%ROWTYPE;
  v_count integer := 0;
BEGIN
  SELECT * INTO v_parcel FROM public.inbound_parcels WHERE id = p_parcel_id;
  IF v_parcel.id IS NULL OR v_parcel.po_id IS NULL OR v_parcel.package_id IS NULL THEN
    RETURN 0;
  END IF;

  INSERT INTO public.inbound_parcel_items (
    parcel_id, po_item_id, product_id, expected_qty, received_qty, condition
  )
  SELECT
    v_parcel.id,
    poi.id,
    poi.product_id,
    GREATEST(0, ROUND(poi.expected_qty - COALESCE(poi.received_qty, 0))::int),
    0,
    'pending'
  FROM public.purchase_order_items poi
  WHERE poi.po_id = v_parcel.po_id
    AND poi.status = 'pending_receipt'
    AND poi.expected_qty > COALESCE(poi.received_qty, 0)
    AND poi.product_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.inbound_parcel_items i2
      JOIN public.inbound_parcels p2 ON p2.id = i2.parcel_id
      WHERE p2.package_id = v_parcel.package_id
        AND i2.po_item_id = poi.id
    )
  ON CONFLICT (parcel_id, po_item_id) WHERE po_item_id IS NOT NULL DO NOTHING;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public.pdd_parcel_bag_priority(p_parcel_package_id uuid, p_target_package_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN p_parcel_package_id = p_target_package_id THEN 0
    WHEN p_parcel_package_id IS NULL THEN 1
    WHEN EXISTS (
      SELECT 1 FROM public.inbound_packages pk
      WHERE pk.id = p_parcel_package_id AND pk.status IN ('in_transit', 'delivered')
    ) THEN 2
    ELSE 3
  END;
$function$;

CREATE OR REPLACE FUNCTION public.pdd_sync_pending_bag_lines(p_package_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_count integer := 0;
  v_deleted integer := 0;
BEGIN
  WITH open_left AS (
    SELECT i.id,
           GREATEST(0, ROUND(
             CASE WHEN poi.status = 'pending_receipt'
                  THEN poi.expected_qty - COALESCE(poi.received_qty, 0)
                  ELSE 0 END
           )::int) AS remaining
    FROM public.inbound_parcel_items i
    JOIN public.inbound_parcels p ON p.id = i.parcel_id
    JOIN public.purchase_order_items poi ON poi.id = i.po_item_id
    WHERE p.package_id = p_package_id
      AND i.condition = 'pending'
      AND i.received_qty = 0 AND i.damaged_qty = 0 AND i.wrong_item_qty = 0
      AND NOT i.is_split_waiting
  )
  UPDATE public.inbound_parcel_items i
  SET expected_qty = o.remaining, updated_at = now()
  FROM open_left o
  WHERE i.id = o.id AND i.expected_qty > o.remaining;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  DELETE FROM public.inbound_parcel_items i
  USING public.inbound_parcels p
  WHERE p.id = i.parcel_id
    AND p.package_id = p_package_id
    AND i.po_item_id IS NOT NULL
    AND i.condition = 'pending'
    AND i.expected_qty = 0
    AND i.received_qty = 0 AND i.damaged_qty = 0 AND i.wrong_item_qty = 0
    AND NOT i.is_split_waiting
    AND i.movement_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.pdd_dispute_claims c WHERE c.parcel_item_id = i.id);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN v_count + v_deleted;
END;
$function$;

CREATE OR REPLACE FUNCTION public.picker_finish_order(p_order_id uuid, p_product_id uuid, p_expected_status text, p_expected_line_ids uuid[], p_expected_qty integer, p_expected_issue_ids uuid[], p_actor text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_order orders%rowtype;
  v_line record;
  v_line_ids uuid[];
  v_issue_ids uuid[];
  v_other_issues integer;
  v_missing integer;
  v_rows integer;
  v_product_name text;
  v_items jsonb;
begin
  select * into v_order from orders where id = p_order_id for update;
  if not found then
    raise exception 'ORDER_CHANGED: order not found';
  end if;
  if v_order.status is distinct from p_expected_status then
    raise exception 'ORDER_CHANGED: the order is now %', v_order.status;
  end if;

  select coalesce(nullif(trim(case when coalesce(p.variant_name, '') = '' or p.name ilike '%' || p.variant_name || '%'
                                   then p.name else p.name || ' - ' || p.variant_name end), ''), p.sku, 'Item')
    into v_product_name from products p where p.id = p_product_id;

  if p_expected_status = 'Processing' then
    select array_agg(id order by id) into v_line_ids from order_items where order_id = p_order_id;
    if coalesce(array_length(v_line_ids, 1), 0) <> 1
       or v_line_ids is distinct from (select array_agg(x order by x) from unnest(p_expected_line_ids) x) then
      raise exception 'ORDER_CHANGED: the order''s items changed';
    end if;
    select oi.id, oi.product_id, coalesce(oi.quantity, 0) as qty, coalesce(oi.is_packed, false) as packed,
           (jsonb_typeof(p.assembly_recipe) = 'array' and jsonb_array_length(p.assembly_recipe) > 0) as is_set
      into v_line
      from order_items oi left join products p on p.id = oi.product_id
     where oi.id = v_line_ids[1];
    if v_line.product_id is distinct from p_product_id or v_line.qty <> p_expected_qty
       or v_line.packed or coalesce(v_line.is_set, false) then
      raise exception 'ORDER_CHANGED: the item or quantity changed';
    end if;
    if exists (select 1 from order_issues where order_id = p_order_id and status = 'open') then
      raise exception 'ORDER_CHANGED: the order has an open issue';
    end if;

  elsif p_expected_status = 'Picked (with issue)' then
    if coalesce(array_length(p_expected_issue_ids, 1), 0) = 0 then
      raise exception 'ORDER_CHANGED: no missing item to finish';
    end if;
    select count(*) into v_other_issues
      from order_issues
     where order_id = p_order_id and status = 'open'
       and (product_id is null or product_id <> p_product_id or issue_type is distinct from 'order');
    if v_other_issues > 0 then
      raise exception 'ORDER_CHANGED: other items are still missing';
    end if;
    select array_agg(id order by id), max(coalesce(nullif(out_of_stock_qty, 0), 1))
      into v_issue_ids, v_missing
      from order_issues
     where order_id = p_order_id and status = 'open' and product_id = p_product_id;
    if v_issue_ids is distinct from (select array_agg(x order by x) from unnest(p_expected_issue_ids) x)
       or v_missing is distinct from p_expected_qty then
      raise exception 'ORDER_CHANGED: the missing items changed';
    end if;

    update order_issues set status = 'resolved', updated_at = now()
     where id = any(v_issue_ids) and status = 'open';
    get diagnostics v_rows = row_count;
    if v_rows <> array_length(v_issue_ids, 1) then
      raise exception 'ORDER_CHANGED: the missing items changed';
    end if;
    insert into order_logs (order_id, status, user_name, snapshot_data)
      values (p_order_id, 'Issue Resolved', coalesce(p_actor, 'Picker'),
              jsonb_build_object('productName', v_product_name, 'source', 'phone_by_product',
                                 'note', 'Finished from phone (by product)'));
  else
    raise exception 'ORDER_CHANGED: % orders can''t be finished from here', p_expected_status;
  end if;

  update orders set status = 'Picked' where id = p_order_id and status = p_expected_status;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    raise exception 'ORDER_CHANGED: the order changed';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'product_id', product_id, 'product_name', product_name,
                                               'quantity', quantity) order by id), '[]'::jsonb)
    into v_items from order_items where order_id = p_order_id;
  insert into order_logs (order_id, status, user_name, snapshot_data)
    values (p_order_id, 'Picked', coalesce(p_actor, 'Picker'),
            jsonb_build_object('items', v_items, 'source', 'phone_by_product',
                               'note', 'Finished from phone (by product)',
                               'product_id', p_product_id, 'productName', v_product_name,
                               'qty', p_expected_qty, 'from_status', p_expected_status));

  return jsonb_build_object('status', 'Picked', 'is_printed', coalesce(v_order.is_printed, false));
end;
$function$;

CREATE OR REPLACE FUNCTION public.process_order_transaction(payload jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_order_id uuid;
  v_customer_id uuid;
  v_status text;
  v_total_amount numeric;
  v_payment_method text;
  v_notes text;
  v_installment_months integer;
  v_monthly_payment numeric;
  v_order_date timestamptz;
  v_subtotal numeric;
  v_total_discount numeric;
  v_insurance_fee numeric;
  v_balance_due numeric;
  v_sales_person_id uuid;
  v_sales_person_name text;
  v_platform_fees numeric;
  v_tracking_number text;
  v_amount_paid numeric;
  v_proof_url text;
  v_actor_name text;

  v_item jsonb;
  v_item_product_id uuid;
  v_item_qty integer;
  v_item_price numeric;
  v_item_discount numeric;

  v_is_edit boolean;
  v_was_old_order boolean;
  v_is_old_order boolean;
  v_old_status text;
  v_old_total numeric := 0;
  v_old_paid numeric := 0;
  v_effective_paid numeric := 0;

  v_product RECORD;
  v_comp jsonb;
  v_movement_qty integer;
  v_actual_cost numeric;

  v_overpayment numeric := 0;
BEGIN
  v_order_id := (payload->>'orderId')::uuid;
  v_customer_id := (payload->>'customerId')::uuid;
  v_status := payload->>'orderStatus';
  v_total_amount := (payload->>'totalAmount')::numeric;
  v_payment_method := payload->>'paymentType';
  v_notes := payload->>'shippingDetails';
  v_installment_months := (payload->>'installmentMonths')::integer;
  v_monthly_payment := (payload->>'monthlyPayment')::numeric;
  v_order_date := (payload->>'orderDate')::timestamptz;
  v_subtotal := (payload->>'subtotal')::numeric;
  v_total_discount := (payload->>'totalDiscount')::numeric;
  v_insurance_fee := (payload->>'insuranceFee')::numeric;
  v_balance_due := (payload->>'balanceDue')::numeric;
  v_sales_person_id := (payload->>'salesPersonId')::uuid;
  v_sales_person_name := payload->>'salesPersonName';
  v_platform_fees := (payload->>'platformFees')::numeric;
  v_tracking_number := payload->>'trackingNumber';
  v_amount_paid := (payload->>'amountPaid')::numeric;
  v_proof_url := payload->>'proofUrl';
  v_actor_name := NULLIF(TRIM(payload->>'actorName'), '');

  v_is_edit := COALESCE((payload->>'isEdit')::boolean, false);
  v_was_old_order := COALESCE((payload->>'wasOldOrder')::boolean, false);
  v_is_old_order := COALESCE(v_order_date < '2026-06-01T00:00:00+08:00'::timestamptz, false);

  IF v_is_edit THEN
    SELECT status, COALESCE(total_amount, 0), COALESCE(amount_paid, 0)
    INTO v_old_status, v_old_total, v_old_paid
    FROM orders
    WHERE id = v_order_id
    FOR UPDATE;

    -- Recompute/cap payment & overpayment atomically so prior overpayments are never re-credited
    -- and repeat edits or double-clicks cannot stack phantom store credit.
    v_total_amount := ROUND(COALESCE(v_total_amount, 0), 2);
    IF v_old_status = 'Cancelled' THEN
      -- The cancel already settled this money (store credit, refund or "already handled").
      -- Editing a cancelled order must never credit it again, nor change what it shows as paid.
      v_overpayment := 0;
      v_amount_paid := ROUND(GREATEST(0, v_old_paid), 2);
    ELSE
      v_effective_paid := ROUND(LEAST(GREATEST(0, v_old_paid), GREATEST(0, v_old_total)), 2);
      v_overpayment := ROUND(GREATEST(0, v_effective_paid - v_total_amount), 2);
      v_amount_paid := ROUND(LEAST(v_effective_paid, v_total_amount), 2);
    END IF;
    v_balance_due := ROUND(GREATEST(0, v_total_amount - v_amount_paid), 2);

    -- A cancelled order's stock was already restored when it was cancelled.
    IF NOT v_was_old_order AND v_old_status IS DISTINCT FROM 'Cancelled' THEN
      FOR v_item IN SELECT * FROM jsonb_array_elements(payload->'originalOrderItems')
      LOOP
        v_item_product_id := NULLIF(v_item->>'productId', '')::uuid;
        v_item_qty := (v_item->>'quantity')::integer;

        -- Part-only lines (no product) never took stock, so there is nothing to reverse.
        IF v_item_product_id IS NOT NULL THEN
          SELECT * INTO v_product FROM products WHERE id = v_item_product_id;

          IF jsonb_array_length(to_jsonb(v_product.assembly_recipe)) > 0 THEN
            FOR v_comp IN SELECT * FROM jsonb_array_elements(to_jsonb(v_product.assembly_recipe))
            LOOP
              v_movement_qty := v_item_qty * (v_comp->>'quantity')::integer;
              PERFORM increment_stock((v_comp->>'productId')::uuid, v_movement_qty);
              INSERT INTO inventory_movements (product_id, quantity_change, movement_type, timestamp, reason, unit_cost)
              VALUES ((v_comp->>'productId')::uuid, v_movement_qty, 'adjustment', now(), 'Order Edit Reversal for ' || v_order_id, 0);
            END LOOP;
          ELSE
            PERFORM increment_stock(v_item_product_id, v_item_qty);
            INSERT INTO inventory_movements (product_id, quantity_change, movement_type, timestamp, reason, unit_cost)
            VALUES (v_item_product_id, v_item_qty, 'adjustment', now(), 'Order Edit Reversal for ' || v_order_id, 0);
          END IF;
        END IF;
      END LOOP;
    END IF;

    DELETE FROM order_items WHERE order_id = v_order_id;

    UPDATE orders SET
      customer_id = v_customer_id,
      status = v_status,
      total_amount = v_total_amount,
      payment_method = v_payment_method,
      notes = v_notes,
      installment_months = v_installment_months,
      monthly_payment = v_monthly_payment,
      subtotal = v_subtotal,
      total_discount = v_total_discount,
      insurance_fee = v_insurance_fee,
      balance_due = v_balance_due,
      tracking_number = v_tracking_number,
      amount_paid = v_amount_paid
    WHERE id = v_order_id;

  ELSE
    INSERT INTO orders (
      customer_id, status, total_amount, payment_method, notes,
      installment_months, monthly_payment, order_date, subtotal,
      total_discount, insurance_fee, balance_due, sales_person_id,
      sales_person_name, platform_fees, tracking_number, amount_paid
    ) VALUES (
      v_customer_id, v_status, v_total_amount, v_payment_method, v_notes,
      v_installment_months, v_monthly_payment, v_order_date, v_subtotal,
      v_total_discount, v_insurance_fee, v_balance_due, v_sales_person_id,
      v_sales_person_name, v_platform_fees, v_tracking_number, v_amount_paid
    ) RETURNING id INTO v_order_id;

    IF COALESCE(v_amount_paid, 0) > 0 THEN
      INSERT INTO payments (
        order_id, payment_date, amount, payment_method, proof_url, notes
      ) VALUES (
        v_order_id, v_order_date, v_amount_paid,
        CASE WHEN v_payment_method = 'Full Payment' THEN 'Full Payment' ELSE 'Downpayment' END,
        v_proof_url, 'Initial Order Payment'
      );
    END IF;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(payload->'orderItems')
  LOOP
    v_item_product_id := NULLIF(v_item->>'productId', '')::uuid;
    v_item_qty := (v_item->>'quantity')::integer;
    v_item_price := COALESCE((v_item->>'sellingPriceAtSale')::numeric, 0);
    v_item_discount := COALESCE((v_item->>'discount')::numeric, 0);
    v_actual_cost := 0;

    -- Part-only replacement lines (no product): saved on the order, no stock taken.
    IF v_item_product_id IS NOT NULL THEN
      SELECT * INTO v_product FROM products WHERE id = v_item_product_id;

      IF jsonb_array_length(to_jsonb(v_product.assembly_recipe)) > 0 THEN
        FOR v_comp IN SELECT * FROM jsonb_array_elements(to_jsonb(v_product.assembly_recipe))
        LOOP
          v_movement_qty := v_item_qty * (v_comp->>'quantity')::integer;
          v_actual_cost := v_actual_cost + (COALESCE((SELECT initial_unit_cost FROM products WHERE id = (v_comp->>'productId')::uuid), 0) * (v_comp->>'quantity')::integer);
          IF NOT v_is_old_order AND v_status IS DISTINCT FROM 'Cancelled' THEN
            PERFORM increment_stock((v_comp->>'productId')::uuid, -v_movement_qty);
            INSERT INTO inventory_movements (product_id, quantity_change, movement_type, timestamp, reason, unit_cost)
            VALUES ((v_comp->>'productId')::uuid, -v_movement_qty, 'sale', now(),
              CASE WHEN v_is_edit THEN 'Order Edited ' ELSE 'Order ' END || v_order_id || ' (Bundle: ' || v_product.name || ')',
              COALESCE((SELECT initial_unit_cost FROM products WHERE id = (v_comp->>'productId')::uuid), 0));
          END IF;
        END LOOP;
      ELSE
        v_actual_cost := COALESCE(v_product.initial_unit_cost, 0);
        IF NOT v_is_old_order AND v_status IS DISTINCT FROM 'Cancelled' THEN
          PERFORM increment_stock(v_item_product_id, -v_item_qty);
          INSERT INTO inventory_movements (product_id, quantity_change, movement_type, timestamp, reason, unit_cost)
          VALUES (v_item_product_id, -v_item_qty, 'sale', now(),
            CASE WHEN v_is_edit THEN 'Order Edited ' ELSE 'Order ' END || v_order_id,
            v_actual_cost);
        END IF;
      END IF;
    END IF;

    INSERT INTO order_items (
      order_id, product_id, product_name, quantity, unit_price,
      cost_price_at_sale, selling_price_at_sale, discount
    ) VALUES (
      v_order_id, v_item_product_id, v_item->>'productName', COALESCE(v_item_qty, 0),
      v_item_price, v_actual_cost, v_item_price, v_item_discount
    );
  END LOOP;

  IF v_is_edit THEN
    IF v_overpayment > 0.004 AND v_customer_id IS NOT NULL THEN
      PERFORM public.adjust_customer_store_credit(
        v_customer_id,
        v_overpayment,
        'edit_refund',
        v_order_id,
        NULL,
        v_actor_name
      );
    END IF;
  ELSE
    v_overpayment := ROUND(COALESCE((payload->>'overpayment')::numeric, 0), 2);
    IF v_overpayment > 0.004 AND v_customer_id IS NOT NULL THEN
      PERFORM public.adjust_customer_store_credit(
        v_customer_id,
        -v_overpayment,
        'used_on_order',
        v_order_id,
        NULL,
        v_actor_name
      );
    END IF;
  END IF;

  RETURN v_order_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.put_back_team()
 RETURNS TABLE(label text, email text)
 LANGUAGE sql
 IMMUTABLE
AS $function$
  VALUES ('Al', 'alpinakacute@gmail.com'),
         ('Edric', 'cedric@gmail.com'),
         ('Edric', 'cedrictimpug@gmail.com');
$function$;

CREATE OR REPLACE FUNCTION public.receive_product_onto_open_po(p_package_id uuid, p_po_item_id uuid, p_china_tracking_no text DEFAULT NULL::text, p_qty integer DEFAULT 1, p_warehouse_id uuid DEFAULT NULL::uuid, p_label_photo_path text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_staff_id uuid DEFAULT NULL::uuid, p_staff_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pkg public.inbound_packages%ROWTYPE;
  v_po_item public.purchase_order_items%ROWTYPE;
  v_po public.purchase_orders%ROWTYPE;
  v_code text := NULLIF(trim(coalesce(p_china_tracking_no, '')), '');
  v_existing_bag_item_id uuid;
  v_parcel public.inbound_parcels%ROWTYPE;
  v_item_id uuid;
  v_cur_rec integer := 0;
  v_target_qty integer;
  v_note text;
  v_rec jsonb;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF p_po_item_id IS NULL THEN
    RAISE EXCEPTION 'PO item is required';
  END IF;
  IF p_qty IS NULL OR p_qty <= 0 OR p_qty > 10000 THEN
    RAISE EXCEPTION 'Quantity must be between 1 and 10000';
  END IF;
  IF v_code IS NOT NULL AND (
    v_code !~ '^[A-Za-z0-9-]{6,32}$' OR length(regexp_replace(v_code, '[^0-9]', '', 'g')) < 4
  ) THEN
    RAISE EXCEPTION 'Invalid tracking barcode "%". Please scan or enter a valid tracking number.', v_code;
  END IF;

  SELECT * INTO v_pkg FROM public.inbound_packages WHERE id = p_package_id;
  IF v_pkg.id IS NULL THEN
    RAISE EXCEPTION 'Package not found';
  END IF;

  SELECT * INTO v_po_item FROM public.purchase_order_items WHERE id = p_po_item_id;
  IF v_po_item.id IS NULL OR v_po_item.status <> 'pending_receipt' OR v_po_item.product_id IS NULL THEN
    RAISE EXCEPTION 'Open PO item not found or already received';
  END IF;

  SELECT * INTO v_po FROM public.purchase_orders WHERE id = v_po_item.po_id;
  IF v_po.id IS NULL THEN
    RAISE EXCEPTION 'Purchase order not found';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.products c
    WHERE c.parent_id = v_po_item.product_id
      AND COALESCE(c.name, '') NOT LIKE '[DELETED]%'
  ) THEN
    RAISE EXCEPTION 'Product has variants — please select a specific variant';
  END IF;

  SELECT ipi.id INTO v_existing_bag_item_id
  FROM public.inbound_parcel_items ipi
  JOIN public.inbound_parcels ip ON ip.id = ipi.parcel_id
  WHERE ip.package_id = p_package_id
    AND ipi.po_item_id = p_po_item_id
  LIMIT 1;

  IF v_existing_bag_item_id IS NOT NULL THEN
    RETURN public.receive_split_box_onto_bag_item(
      v_existing_bag_item_id,
      v_code,
      p_qty,
      p_warehouse_id,
      p_label_photo_path,
      p_notes,
      p_staff_id,
      p_staff_name
    );
  END IF;

  IF v_code IS NOT NULL THEN
    SELECT * INTO v_parcel
    FROM public.inbound_parcels
    WHERE package_id = p_package_id
      AND po_id = v_po.id
      AND lower(trim(coalesce(china_tracking_no, ''))) = lower(v_code)
    LIMIT 1;
  END IF;

  IF v_parcel.id IS NULL THEN
    INSERT INTO public.inbound_parcels (
      china_tracking_no,
      platform,
      platform_order_no,
      po_id,
      supplier_id,
      package_id,
      status,
      label_photo_path,
      scanned_at
    )
    VALUES (
      v_code,
      'Pinduoduo',
      NULLIF(trim(v_po.platform_order_no), ''),
      v_po.id,
      v_po_item.supplier_id,
      p_package_id,
      'in_bag',
      p_label_photo_path,
      now()
    )
    RETURNING * INTO v_parcel;
  END IF;

  SELECT id, received_qty INTO v_item_id, v_cur_rec
  FROM public.inbound_parcel_items
  WHERE parcel_id = v_parcel.id
    AND po_item_id = v_po_item.id
  LIMIT 1;

  IF v_item_id IS NOT NULL THEN
    v_target_qty := COALESCE(v_cur_rec, 0) + p_qty;
    UPDATE public.inbound_parcel_items
    SET expected_qty = expected_qty + p_qty,
        updated_at = now()
    WHERE id = v_item_id;
  ELSE
    INSERT INTO public.inbound_parcel_items (
      parcel_id,
      po_item_id,
      product_id,
      expected_qty,
      received_qty,
      condition
    )
    VALUES (
      v_parcel.id,
      v_po_item.id,
      v_po_item.product_id,
      p_qty,
      0,
      'pending'
    )
    RETURNING id INTO v_item_id;
    v_target_qty := p_qty;
  END IF;

  v_note := COALESCE(
    NULLIF(trim(coalesce(p_notes, '')), ''),
    'Matched to open PO via inner-box scan' || CASE WHEN v_code IS NOT NULL THEN ' (' || v_code || ')' ELSE '' END
  );

  v_rec := public.reconcile_parcel_item(
    v_item_id,
    v_target_qty,
    0,
    0,
    false,
    CASE WHEN p_label_photo_path IS NOT NULL THEN ARRAY[p_label_photo_path] ELSE NULL END,
    v_note,
    COALESCE(p_warehouse_id, v_pkg.warehouse_id),
    p_staff_id,
    p_staff_name
  );

  RETURN jsonb_build_object(
    'parcel_id', v_parcel.id,
    'parcel_item_id', v_item_id,
    'po_id', v_po.id,
    'po_item_id', v_po_item.id,
    'received_qty', v_target_qty,
    'china_tracking_no', v_parcel.china_tracking_no,
    'condition', v_rec->>'condition'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.receive_split_box_onto_bag_item(p_parcel_item_id uuid, p_china_tracking_no text DEFAULT NULL::text, p_qty integer DEFAULT 1, p_warehouse_id uuid DEFAULT NULL::uuid, p_label_photo_path text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_staff_id uuid DEFAULT NULL::uuid, p_staff_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_item public.inbound_parcel_items%ROWTYPE;
  v_parcel public.inbound_parcels%ROWTYPE;
  v_pkg public.inbound_packages%ROWTYPE;
  v_code text := NULLIF(trim(coalesce(p_china_tracking_no, '')), '');
  v_new_qty integer;
  v_note_part text;
  v_note text;
  v_photos text[];
  v_rec jsonb;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF p_qty IS NULL OR p_qty <= 0 OR p_qty > 10000 THEN
    RAISE EXCEPTION 'Quantity must be between 1 and 10000';
  END IF;
  IF v_code IS NOT NULL AND (
    v_code !~ '^[A-Za-z0-9-]{6,32}$' OR length(regexp_replace(v_code, '[^0-9]', '', 'g')) < 4
  ) THEN
    RAISE EXCEPTION 'Invalid tracking barcode "%". Please scan or enter a valid tracking number.', v_code;
  END IF;

  SELECT * INTO v_item FROM public.inbound_parcel_items WHERE id = p_parcel_item_id FOR UPDATE;
  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'Parcel item not found';
  END IF;

  SELECT * INTO v_parcel FROM public.inbound_parcels WHERE id = v_item.parcel_id;
  IF v_parcel.package_id IS NOT NULL THEN
    SELECT * INTO v_pkg FROM public.inbound_packages WHERE id = v_parcel.package_id;
  END IF;

  v_new_qty := COALESCE(v_item.received_qty, 0) + p_qty;

  v_note_part := 'Split box'
    || CASE WHEN v_code IS NOT NULL THEN ' (' || v_code || ')' ELSE '' END
    || ': +' || p_qty || ' pcs'
    || CASE WHEN NULLIF(trim(coalesce(p_notes, '')), '') IS NOT NULL THEN ' — ' || trim(p_notes) ELSE '' END;

  v_note := CASE
    WHEN NULLIF(trim(coalesce(v_item.notes, '')), '') IS NOT NULL THEN trim(v_item.notes) || '; ' || v_note_part
    ELSE v_note_part
  END;

  v_photos := COALESCE(v_item.unbox_photo_paths, '{}'::text[]);
  IF p_label_photo_path IS NOT NULL AND NOT (p_label_photo_path = ANY(v_photos)) THEN
    v_photos := array_append(v_photos, p_label_photo_path);
  END IF;

  v_rec := public.reconcile_parcel_item(
    p_parcel_item_id,
    v_new_qty,
    COALESCE(v_item.damaged_qty, 0),
    COALESCE(v_item.wrong_item_qty, 0),
    false,
    v_photos,
    v_note,
    COALESCE(p_warehouse_id, v_pkg.warehouse_id),
    p_staff_id,
    p_staff_name
  );

  RETURN jsonb_build_object(
    'parcel_id', v_item.parcel_id,
    'parcel_item_id', v_item.id,
    'received_qty', v_new_qty,
    'expected_qty', v_item.expected_qty,
    'condition', v_rec->>'condition',
    'china_tracking_no', v_code
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.reconcile_parcel_item(p_parcel_item_id uuid, p_received_qty integer, p_damaged_qty integer DEFAULT 0, p_wrong_item_qty integer DEFAULT 0, p_is_split_waiting boolean DEFAULT false, p_photo_paths text[] DEFAULT NULL::text[], p_notes text DEFAULT NULL::text, p_warehouse_id uuid DEFAULT NULL::uuid, p_staff_id uuid DEFAULT NULL::uuid, p_staff_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_item public.inbound_parcel_items%ROWTYPE;
  v_parcel public.inbound_parcels%ROWTYPE;
  v_pkg public.inbound_packages%ROWTYPE;
  v_po_item public.purchase_order_items%ROWTYPE;
  v_platform text := 'Pinduoduo';
  v_wh_id uuid := p_warehouse_id;
  v_delta integer := 0;
  v_unit_cost numeric := 0;
  v_mv_id uuid;
  v_condition text;
  v_has_variants boolean := false;
  v_new_po_received numeric;
  v_new_po_status text;
  v_claim_id uuid;
  v_claim_type text;
  v_affected integer := 0;
  v_loss numeric(12, 2) := 0;
  v_delivered timestamptz;
  v_deadline timestamptz;
  v_issue_id uuid;
  v_photos text[];
  v_po_all_received boolean := false;
  v_parcel_status text;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF p_received_qty < 0 OR p_damaged_qty < 0 OR p_wrong_item_qty < 0 THEN
    RAISE EXCEPTION 'Quantities cannot be negative';
  END IF;

  SELECT * INTO v_item
  FROM public.inbound_parcel_items
  WHERE id = p_parcel_item_id
  FOR UPDATE;

  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'Parcel item not found';
  END IF;

  SELECT * INTO v_parcel FROM public.inbound_parcels WHERE id = v_item.parcel_id;
  IF v_parcel.package_id IS NOT NULL THEN
    SELECT * INTO v_pkg FROM public.inbound_packages WHERE id = v_parcel.package_id;
  END IF;

  v_platform := COALESCE(NULLIF(trim(v_parcel.platform), ''), NULLIF(trim(v_pkg.platform), ''), 'Pinduoduo');

  IF v_pkg.warehouse_id IS NOT NULL THEN
    v_wh_id := v_pkg.warehouse_id;
  END IF;
  IF v_wh_id IS NULL THEN
    SELECT id INTO v_wh_id FROM public.warehouses WHERE code = 'UNIT1' LIMIT 1;
  END IF;

  IF p_received_qty > 0 THEN
    SELECT EXISTS (
      SELECT 1 FROM public.products c
      WHERE c.parent_id = v_item.product_id
        AND COALESCE(c.name, '') NOT LIKE '[DELETED]%'
    ) INTO v_has_variants;

    IF v_has_variants THEN
      RAISE EXCEPTION 'Product has variants — split onto variants before receiving';
    END IF;
  END IF;

  IF v_item.po_item_id IS NOT NULL THEN
    SELECT * INTO v_po_item FROM public.purchase_order_items WHERE id = v_item.po_item_id;
    v_unit_cost := COALESCE(v_po_item.unit_cost, 0);
  END IF;

  v_delta := p_received_qty - v_item.received_qty;
  v_mv_id := v_item.movement_id;

  IF v_delta <> 0 THEN
    PERFORM public.increment_warehouse_stock(
      v_item.product_id,
      v_wh_id,
      v_delta,
      CASE WHEN v_mv_id IS NULL AND v_unit_cost > 0 THEN v_unit_cost ELSE NULL END
    );

    IF v_mv_id IS NULL AND p_received_qty > 0 THEN
      INSERT INTO public.inventory_movements (
        product_id, quantity_change, movement_type, unit_cost, reason,
        po_item_id, warehouse_id, performed_by_id, performed_by_name
      )
      VALUES (
        v_item.product_id,
        p_received_qty,
        'RESTOCK',
        v_unit_cost,
        (CASE WHEN v_platform = 'Shopee' THEN 'Shopee Unbox (' ELSE 'PDD Unbox (' END)
          || COALESCE(v_pkg.ph_tracking_no, 'Direct') || ')',
        v_item.po_item_id,
        v_wh_id,
        p_staff_id,
        p_staff_name
      )
      RETURNING id INTO v_mv_id;
    ELSIF v_mv_id IS NOT NULL THEN
      IF p_received_qty = 0 THEN
        DELETE FROM public.inventory_movements WHERE id = v_mv_id;
        v_mv_id := NULL;
      ELSE
        UPDATE public.inventory_movements
        SET quantity_change = p_received_qty
        WHERE id = v_mv_id;
      END IF;

      INSERT INTO public.inventory_movements (
        product_id, quantity_change, movement_type, unit_cost, reason,
        po_item_id, warehouse_id, performed_by_id, performed_by_name, corrects_movement_id
      )
      VALUES (
        v_item.product_id,
        0,
        'receipt_correction',
        0,
        (CASE WHEN v_platform = 'Shopee' THEN 'Shopee Unbox edited: ' ELSE 'PDD Unbox edited: ' END)
          || v_item.received_qty || ' -> ' || p_received_qty || ' pcs',
        v_item.po_item_id,
        v_wh_id,
        p_staff_id,
        p_staff_name,
        v_mv_id
      );
    END IF;

    IF v_item.po_item_id IS NOT NULL AND v_po_item.id IS NOT NULL THEN
      v_new_po_received := GREATEST(0, COALESCE(v_po_item.received_qty, 0) + v_delta);
      v_new_po_status := CASE WHEN v_new_po_received >= v_po_item.expected_qty THEN 'received' ELSE 'pending_receipt' END;
      UPDATE public.purchase_order_items
      SET received_qty = v_new_po_received,
          status = v_new_po_status
      WHERE id = v_po_item.id;
    END IF;
  END IF;

  v_condition := CASE
    WHEN p_is_split_waiting THEN 'split_waiting'
    WHEN p_wrong_item_qty > 0 THEN 'wrong_item'
    WHEN p_damaged_qty > 0 THEN 'damaged'
    WHEN p_received_qty < v_item.expected_qty THEN 'short'
    WHEN p_received_qty > v_item.expected_qty THEN 'over'
    ELSE 'exact_match'
  END;

  v_photos := COALESCE(p_photo_paths, v_item.unbox_photo_paths, '{}'::text[]);

  UPDATE public.inbound_parcel_items
  SET received_qty = p_received_qty,
      damaged_qty = p_damaged_qty,
      wrong_item_qty = p_wrong_item_qty,
      condition = v_condition,
      is_split_waiting = p_is_split_waiting,
      movement_id = v_mv_id,
      unbox_photo_paths = v_photos,
      notes = COALESCE(NULLIF(trim(p_notes), ''), notes),
      verified_by_id = COALESCE(p_staff_id, verified_by_id),
      verified_by_name = COALESCE(p_staff_name, verified_by_name),
      verified_at = now(),
      updated_at = now()
  WHERE id = v_item.id;

  SELECT CASE
    WHEN bool_or(condition = 'split_waiting') THEN 'partial_split'
    WHEN bool_or(condition IN ('short', 'damaged', 'wrong_item')) THEN 'discrepancy'
    WHEN bool_and(condition IN ('exact_match', 'over')) THEN 'unboxed'
    ELSE 'in_bag'
  END INTO v_parcel_status
  FROM public.inbound_parcel_items
  WHERE parcel_id = v_parcel.id;

  UPDATE public.inbound_parcels
  SET status = COALESCE(v_parcel_status, status),
      scanned_at = COALESCE(scanned_at, now()),
      updated_at = now()
  WHERE id = v_parcel.id;

  IF NOT p_is_split_waiting AND (
    p_received_qty < v_item.expected_qty OR p_damaged_qty > 0 OR p_wrong_item_qty > 0
  ) THEN
    v_claim_type := CASE
      WHEN p_wrong_item_qty > 0 THEN 'wrong_item'
      WHEN p_damaged_qty > 0 THEN 'damaged'
      ELSE 'shortage'
    END;
    v_affected := GREATEST(GREATEST(0, v_item.expected_qty - p_received_qty), p_damaged_qty + p_wrong_item_qty);
    v_loss := ROUND(v_unit_cost * v_affected, 2);
    v_delivered := COALESCE(v_pkg.delivered_at, now());
    v_deadline := v_delivered + interval '7 days';

    SELECT id, order_issue_id INTO v_claim_id, v_issue_id
    FROM public.pdd_dispute_claims
    WHERE parcel_item_id = v_item.id
      AND status IN ('open', 'submitted_pdd', 'escalated')
    ORDER BY created_at DESC
    LIMIT 1;

    IF v_issue_id IS NULL AND v_parcel.po_id IS NOT NULL THEN
      INSERT INTO public.order_issues (issue_type, po_id, product_id, status, reported_by_name)
      VALUES ('purchase_discrepancy', v_parcel.po_id, v_item.product_id, 'open', COALESCE(p_staff_name, 'Inventory Staff'))
      RETURNING id INTO v_issue_id;

      INSERT INTO public.order_issue_messages (issue_id, sender_role, sender_name, message, requires_attention)
      VALUES (
        v_issue_id,
        'inventory',
        COALESCE(p_staff_name, 'Inventory Staff'),
        format('%s Unbox %s: expected %s, good %s, damaged %s, wrong %s.%s',
          CASE WHEN v_platform = 'Shopee' THEN 'Shopee' ELSE 'PDD' END,
          v_claim_type, v_item.expected_qty, p_received_qty, p_damaged_qty, p_wrong_item_qty,
          CASE WHEN NULLIF(trim(p_notes), '') IS NOT NULL THEN ' Note: ' || trim(p_notes) ELSE '' END),
        true
      );
    END IF;

    IF v_claim_id IS NULL THEN
      INSERT INTO public.pdd_dispute_claims (
        order_issue_id, po_id, po_item_id, parcel_id, parcel_item_id, package_id, product_id,
        platform, platform_order_no, china_tracking_no, ph_tracking_no,
        claim_type, fault_party, expected_qty, received_qty, affected_qty,
        estimated_loss_php, proof_photo_paths, delivered_at, dispute_deadline_at,
        status, dispute_notes, created_by_name
      )
      VALUES (
        v_issue_id, v_parcel.po_id, v_item.po_item_id, v_parcel.id, v_item.id, v_parcel.package_id, v_item.product_id,
        v_platform, v_parcel.platform_order_no, v_parcel.china_tracking_no, v_pkg.ph_tracking_no,
        v_claim_type, 'merchant', v_item.expected_qty, p_received_qty, v_affected,
        v_loss, v_photos, v_delivered, v_deadline,
        'open', NULLIF(trim(p_notes), ''), COALESCE(p_staff_name, 'Inventory Staff')
      )
      RETURNING id INTO v_claim_id;
    ELSE
      UPDATE public.pdd_dispute_claims
      SET claim_type = v_claim_type,
          expected_qty = v_item.expected_qty,
          received_qty = p_received_qty,
          affected_qty = v_affected,
          estimated_loss_php = v_loss,
          proof_photo_paths = CASE WHEN array_length(v_photos, 1) > 0 THEN v_photos ELSE proof_photo_paths END,
          dispute_notes = COALESCE(NULLIF(trim(p_notes), ''), dispute_notes),
          updated_at = now()
      WHERE id = v_claim_id;
    END IF;
  ELSE
    UPDATE public.pdd_dispute_claims
    SET status = 'closed',
        resolved_at = now(),
        updated_at = now()
    WHERE parcel_item_id = v_item.id
      AND status IN ('open', 'submitted_pdd', 'escalated');

    IF v_parcel.po_id IS NOT NULL AND v_new_po_status = 'received' THEN
      UPDATE public.order_issues
      SET status = 'resolved'
      WHERE issue_type = 'purchase_discrepancy'
        AND po_id = v_parcel.po_id
        AND product_id = v_item.product_id
        AND status = 'open';
    END IF;
  END IF;

  IF v_parcel.po_id IS NOT NULL THEN
    SELECT NOT EXISTS (
      SELECT 1 FROM public.purchase_order_items
      WHERE po_id = v_parcel.po_id AND status = 'pending_receipt'
    ) INTO v_po_all_received;

    INSERT INTO public.purchase_order_tracking_events (po_id, stage, note, created_by_name)
    VALUES (
      v_parcel.po_id,
      CASE WHEN v_po_all_received THEN 'delivered' ELSE 'note' END,
      format('Unboxed (%s): good %s/%s%s',
        v_condition, p_received_qty, v_item.expected_qty,
        CASE WHEN v_pkg.ph_tracking_no IS NOT NULL THEN ' in bag ' || v_pkg.ph_tracking_no ELSE '' END),
      COALESCE(p_staff_name, 'Inventory Staff')
    );
  END IF;

  RETURN jsonb_build_object(
    'parcel_item_id', v_item.id,
    'condition', v_condition,
    'expected_qty', v_item.expected_qty,
    'received_qty', p_received_qty,
    'damaged_qty', p_damaged_qty,
    'wrong_item_qty', p_wrong_item_qty,
    'shortage_qty', GREATEST(0, v_item.expected_qty - p_received_qty),
    'is_split_waiting', p_is_split_waiting,
    'claim_id', v_claim_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_cancelled_order_refund(p_order_id uuid, p_amount numeric, p_method text, p_reference_number text, p_note text DEFAULT NULL::text, p_actor_name text DEFAULT NULL::text, p_actor_id text DEFAULT NULL::text, p_actor_email text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_amount numeric := ROUND(COALESCE(p_amount, 0), 2);
  v_ref text := TRIM(COALESCE(p_reference_number, ''));
  v_note text := NULLIF(TRIM(COALESCE(p_note, '')), '');
  v_actor text := COALESCE(
    NULLIF(TRIM(COALESCE(p_actor_name, '')), ''),
    NULLIF(TRIM(COALESCE(p_actor_email, '')), ''),
    'Owner'
  );
  v_order RECORD;
  v_already_handled boolean := false;
  v_order_no text;
  v_already_refunded numeric := 0;
  v_already_credited numeric := 0;
  v_remaining_before numeric := 0;
  v_applied numeric;
  v_remaining_after numeric;
  v_total_refunded numeric;
  v_desc text;
  v_expense_id uuid;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT (public.jwt_staff_roles() && ARRAY['owner', 'admin']) THEN
    RAISE EXCEPTION 'FORBIDDEN: Only Owners and Admins can record refunds.';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_INPUT: Order ID is required.';
  END IF;

  IF p_method IS NULL OR NOT (p_method = ANY(ARRAY['GCash', 'Maya', 'Bank Transfer', 'Cash', 'Other'])) THEN
    RAISE EXCEPTION 'INVALID_INPUT: Invalid refund method "%". Choose GCash, Maya, Bank Transfer, Cash, or Other.', COALESCE(p_method, '');
  END IF;

  IF v_ref = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: Reference number or payout receipt is required.';
  END IF;

  IF v_amount < 0.01 THEN
    RAISE EXCEPTION 'INVALID_INPUT: Refund amount must be at least ₱0.01.';
  END IF;

  SELECT
    o.id,
    o.status,
    ROUND(COALESCE(o.amount_paid, 0), 2) AS amount_paid,
    o.customer_id,
    COALESCE(NULLIF(TRIM(c.full_name), ''), 'Customer') AS customer_name
  INTO v_order
  FROM public.orders o
  LEFT JOIN public.customers c ON c.id = o.customer_id
  WHERE o.id = p_order_id
  FOR UPDATE OF o;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND: Order not found.';
  END IF;

  IF v_order.status IS DISTINCT FROM 'Cancelled' THEN
    RAISE EXCEPTION 'INVALID_STATUS: Only Cancelled orders can record a cancelled-order refund (current status: %).', COALESCE(v_order.status, 'unknown');
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.order_logs
    WHERE order_id = p_order_id
      AND status = 'Cancelled'
      AND snapshot_data->>'paidDisposition' = 'already_handled'
  ) INTO v_already_handled;

  IF v_already_handled THEN
    RAISE EXCEPTION 'ALREADY_HANDLED: This cancelled order was already marked as handled/transferred when cancelled.';
  END IF;

  v_order_no := UPPER(LEFT(p_order_id::text, 7));

  SELECT ROUND(COALESCE(SUM(amount), 0), 2)
  INTO v_already_refunded
  FROM public.expenses
  WHERE description ILIKE '%#' || v_order_no || '%'
    AND category IN (
      'Customer Refund (cancelled order)',
      'Customer Refund',
      'Customer Refund (returned order)'
    );

  SELECT ROUND(COALESCE(SUM(amount), 0), 2)
  INTO v_already_credited
  FROM public.store_credit_entries
  WHERE order_id = p_order_id
    AND reason IN ('cancelled_order', 'returned_on_cancel')
    AND amount > 0;

  v_remaining_before := ROUND(GREATEST(0, v_order.amount_paid - v_already_refunded - v_already_credited), 2);

  IF v_remaining_before <= 0.009 THEN
    IF v_already_credited > 0.009 THEN
      RAISE EXCEPTION 'ALREADY_CREDITED: This cancelled order''s paid amount was already issued as store credit (₱%). Refund from the customer''s Store Credit instead.',
        TO_CHAR(v_already_credited, 'FM999999990.00');
    END IF;
    RAISE EXCEPTION 'NO_REFUNDABLE_BALANCE: This order has no remaining paid balance left to refund.';
  END IF;

  IF v_amount > v_remaining_before + 0.009 THEN
    RAISE EXCEPTION 'EXCEEDS_REFUNDABLE: Refund amount (₱%) exceeds remaining refundable paid amount (₱%).',
      TO_CHAR(v_amount, 'FM999999990.00'),
      TO_CHAR(v_remaining_before, 'FM999999990.00');
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.expenses
    WHERE category = 'Customer Refund (cancelled order)'
      AND description ILIKE '%#' || v_order_no || '%'
      AND description ILIKE '%Ref: ' || v_ref || '%'
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_REFUND_REF: A refund with reference "%" is already recorded for order #%.', v_ref, v_order_no;
  END IF;

  v_applied := ROUND(LEAST(v_amount, v_remaining_before), 2);
  v_remaining_after := ROUND(GREATEST(0, v_remaining_before - v_applied), 2);
  v_total_refunded := ROUND(v_already_refunded + v_applied, 2);

  v_desc := 'Refund for cancelled order #' || v_order_no
    || ' (' || v_order.customer_name || ') via ' || p_method || ' Ref: ' || v_ref
    || CASE WHEN v_note IS NOT NULL THEN ' — ' || v_note ELSE '' END
    || ' (by ' || v_actor || ')';

  INSERT INTO public.expenses (expense_date, category, amount, description)
  VALUES (NOW(), 'Customer Refund (cancelled order)', v_applied, v_desc)
  RETURNING id INTO v_expense_id;

  INSERT INTO public.order_logs (order_id, status, user_name, snapshot_data)
  VALUES (
    p_order_id,
    'Refund Recorded',
    v_actor,
    jsonb_build_object(
      'amount', v_applied,
      'method', p_method,
      'reference_number', v_ref,
      'note', v_note,
      'expense_id', v_expense_id
    )
  );

  INSERT INTO public.audit_logs (
    table_name,
    record_id,
    user_id,
    user_email,
    action,
    old_values,
    new_values
  ) VALUES (
    'orders',
    p_order_id::text,
    NULLIF(TRIM(COALESCE(p_actor_id, '')), ''),
    COALESCE(NULLIF(TRIM(COALESCE(p_actor_email, '')), ''), v_actor),
    'cancelled_order_refund',
    jsonb_build_object('already_refunded', v_already_refunded, 'already_credited', v_already_credited),
    jsonb_build_object(
      'amount', v_applied,
      'method', p_method,
      'reference_number', v_ref,
      'expense_id', v_expense_id,
      'total_refunded', v_total_refunded,
      'remaining_refundable', v_remaining_after,
      'note', v_note
    )
  );

  RETURN jsonb_build_object(
    'expenseId', v_expense_id,
    'orderId', p_order_id,
    'amount', v_applied,
    'totalRefunded', v_total_refunded,
    'remainingRefundable', v_remaining_after
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.refund_customer_store_credit(p_customer_id uuid, p_amount numeric, p_method text, p_reference_number text, p_note text DEFAULT NULL::text, p_actor_name text DEFAULT NULL::text, p_actor_id text DEFAULT NULL::text, p_actor_email text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_amount numeric := ROUND(COALESCE(p_amount, 0), 2);
  v_ref text := TRIM(COALESCE(p_reference_number, ''));
  v_note text := NULLIF(TRIM(COALESCE(p_note, '')), '');
  v_actor text := COALESCE(
    NULLIF(TRIM(COALESCE(p_actor_name, '')), ''),
    NULLIF(TRIM(COALESCE(p_actor_email, '')), ''),
    'Owner'
  );
  v_cust RECORD;
  v_applied numeric;
  v_after numeric;
  v_desc text;
  v_expense_id uuid;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT (public.jwt_staff_roles() && ARRAY['owner', 'admin']) THEN
    RAISE EXCEPTION 'FORBIDDEN: Only Owners and Admins can refund store credit.';
  END IF;

  IF p_customer_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_INPUT: Customer ID is required.';
  END IF;

  IF p_method IS NULL OR NOT (p_method = ANY(ARRAY['GCash', 'Maya', 'Bank Transfer', 'Cash', 'Other'])) THEN
    RAISE EXCEPTION 'INVALID_INPUT: Invalid refund method "%". Choose GCash, Maya, Bank Transfer, Cash, or Other.', COALESCE(p_method, '');
  END IF;

  IF v_ref = '' THEN
    RAISE EXCEPTION 'INVALID_INPUT: Reference number or payout receipt is required.';
  END IF;

  IF v_amount < 0.01 THEN
    RAISE EXCEPTION 'INVALID_INPUT: Refund amount must be at least ₱0.01.';
  END IF;

  SELECT id, full_name, ROUND(COALESCE(store_credit, 0), 2) AS store_credit
  INTO v_cust
  FROM public.customers
  WHERE id = p_customer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CUSTOMER_NOT_FOUND: Customer not found.';
  END IF;

  IF v_cust.store_credit <= 0.009 THEN
    RAISE EXCEPTION 'CONFLICT_CREDIT: Customer has no store credit balance to refund.';
  END IF;

  IF v_amount > v_cust.store_credit + 0.009 THEN
    RAISE EXCEPTION 'CONFLICT_CREDIT: Refund amount (₱%) exceeds customer store credit balance (₱%).',
      TO_CHAR(v_amount, 'FM999999990.00'),
      TO_CHAR(v_cust.store_credit, 'FM999999990.00');
  END IF;

  v_applied := ROUND(LEAST(v_amount, v_cust.store_credit), 2);
  v_after := ROUND(GREATEST(0, v_cust.store_credit - v_applied), 2);

  UPDATE public.customers
  SET store_credit = v_after
  WHERE id = p_customer_id;

  INSERT INTO public.store_credit_entries (
    customer_id,
    amount,
    balance_after,
    reason,
    order_id,
    payment_id,
    created_by_name
  ) VALUES (
    p_customer_id,
    -v_applied,
    v_after,
    'store_credit_refund',
    NULL,
    NULL,
    v_actor
  );

  v_desc := 'Store credit cash-out refund for '
    || COALESCE(NULLIF(TRIM(v_cust.full_name), ''), 'Customer')
    || ' via ' || p_method || ' Ref: ' || v_ref
    || CASE WHEN v_note IS NOT NULL THEN ' — ' || v_note ELSE '' END
    || ' (by ' || v_actor || ')';

  INSERT INTO public.expenses (expense_date, category, amount, description)
  VALUES (NOW(), 'Customer Refund (store credit cash-out)', v_applied, v_desc)
  RETURNING id INTO v_expense_id;

  INSERT INTO public.audit_logs (
    table_name,
    record_id,
    user_id,
    user_email,
    action,
    old_values,
    new_values
  ) VALUES (
    'customers',
    p_customer_id::text,
    NULLIF(TRIM(COALESCE(p_actor_id, '')), ''),
    COALESCE(NULLIF(TRIM(COALESCE(p_actor_email, '')), ''), v_actor),
    'store_credit_refund',
    jsonb_build_object('store_credit', v_cust.store_credit),
    jsonb_build_object(
      'amount', v_applied,
      'method', p_method,
      'reference_number', v_ref,
      'expense_id', v_expense_id,
      'store_credit', v_after,
      'note', v_note
    )
  );

  RETURN jsonb_build_object(
    'expenseId', v_expense_id,
    'customerId', p_customer_id,
    'amount', v_applied,
    'creditLeft', v_after
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.release_ship_hold_on_order_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_group_id uuid;
  v_cancelled_short text;
  v_sib_count integer;
  v_sib record;
  v_other_shorts text;
  v_new_reason text;
  v_today_ph date := (now() AT TIME ZONE 'Asia/Manila')::date;
begin
  if new.status = 'Cancelled' then
    select h.group_id into v_group_id
    from public.order_ship_holds h
    where h.order_id = new.id and h.released_at is null
    limit 1;
  end if;

  if coalesce(new.not_for_shipping_reason, '') = ''
     or new.status not in ('Pending Payment', 'Processing', 'Picked', 'Picked (with issue)', 'Photo',
                           'Packed', 'For Shipping', 'On-Hold', 'Waiting for Stock') then
    update public.order_ship_holds
       set released_at = now(),
           released_by_name = coalesce(released_by_name, 'System'),
           release_reason = case
             when new.status in ('Cancelled', 'Returned') then 'cancelled'
             when new.status not in ('Pending Payment', 'Processing', 'Picked', 'Picked (with issue)', 'Photo',
                                     'Packed', 'For Shipping', 'On-Hold', 'Waiting for Stock') then 'shipped'
             else 'cleared' end
     where order_id = new.id and released_at is null;
  end if;

  if new.status = 'Cancelled' and v_group_id is not null then
    v_cancelled_short := '#' || upper(left(new.id::text, 7));

    select count(*) into v_sib_count
    from public.order_ship_holds h
    where h.group_id = v_group_id and h.released_at is null and h.order_id <> new.id;

    if v_sib_count = 1 then
      select h.id, h.order_id, h.ship_via, h.note into v_sib
      from public.order_ship_holds h
      where h.group_id = v_group_id and h.released_at is null and h.order_id <> new.id
      limit 1;

      v_new_reason := 'Other: Ship-together order ' || v_cancelled_short || ' was cancelled — ready to ship?'
        || case when v_sib.ship_via = 'bus' then ' (bus)' else '' end;

      update public.order_ship_holds
         set group_id = null,
             kind = 'other',
             check_on = v_today_ph,
             ask_again_at = null,
             note = trim(both ' ' from coalesce(nullif(note, ''), '')
               || case when coalesce(note, '') <> '' then ' · ' else '' end
               || 'Ship-together order ' || v_cancelled_short || ' was cancelled — ready to ship?'),
             updated_by_name = 'System',
             updated_at = now()
       where id = v_sib.id;

      update public.orders
         set not_for_shipping_reason = v_new_reason
       where id = v_sib.order_id;
    elsif v_sib_count > 1 then
      for v_sib in
        select h.id, h.order_id, h.ship_via, h.note
        from public.order_ship_holds h
        where h.group_id = v_group_id and h.released_at is null and h.order_id <> new.id
      loop
        select string_agg('#' || upper(left(h2.order_id::text, 7)), ', ' order by h2.created_at)
          into v_other_shorts
        from public.order_ship_holds h2
        where h2.group_id = v_group_id and h2.released_at is null and h2.order_id <> v_sib.order_id;

        v_new_reason := 'Ships with ' || coalesce(v_other_shorts, '')
          || case when v_sib.ship_via = 'bus' then ' (bus)' else '' end
          || case when coalesce(v_sib.note, '') <> '' then ': ' || v_sib.note else '' end;

        update public.orders
           set not_for_shipping_reason = v_new_reason
         where id = v_sib.order_id;
      end loop;
    end if;
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.reset_acknowledged_oos()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF NEW.stock_level >= 0 THEN
        NEW.acknowledged_oos := FALSE;
    END IF;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.scan_inner_parcel_in_package(p_package_id uuid, p_china_tracking_no text, p_staff_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pkg public.inbound_packages%ROWTYPE;
  v_code text := trim(coalesce(p_china_tracking_no, ''));
  v_parcel RECORD;
  v_po RECORD;
  v_supplier_id uuid;
  v_new_parcel_id uuid;
  v_opened_bag text;
  v_any_matched boolean := false;
  v_any_bound boolean := false;
  v_best_parcel_id uuid;
  v_best_po_id uuid;
  v_best_tracking text;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF v_code !~ '^[A-Za-z0-9-]{6,32}$' OR length(regexp_replace(v_code, '[^0-9]', '', 'g')) < 6 THEN
    RAISE EXCEPTION 'Invalid tracking barcode "%". Please scan a valid China tracking barcode.', v_code;
  END IF;

  SELECT * INTO v_pkg FROM public.inbound_packages WHERE id = p_package_id;
  IF v_pkg.id IS NULL THEN
    RAISE EXCEPTION 'Package not found';
  END IF;

  -- Check if all matching parcels are locked inside another already-opened bag
  SELECT pkg.ph_tracking_no INTO v_opened_bag
  FROM public.inbound_parcels ip
  JOIN public.inbound_packages pkg ON pkg.id = ip.package_id
  WHERE (
      lower(trim(coalesce(ip.china_tracking_no, ''))) = lower(v_code)
      OR lower(trim(coalesce(ip.platform_order_no, ''))) = lower(v_code)
    )
    AND public.pdd_parcel_bag_priority(ip.package_id, p_package_id) = 3
  LIMIT 1;

  -- 1. Bind & hydrate all matching parcels not locked in another opened bag
  FOR v_parcel IN
    SELECT ip.*
    FROM public.inbound_parcels ip
    WHERE (
        lower(trim(coalesce(ip.china_tracking_no, ''))) = lower(v_code)
        OR lower(trim(coalesce(ip.platform_order_no, ''))) = lower(v_code)
      )
      AND public.pdd_parcel_bag_priority(ip.package_id, p_package_id) < 3
    ORDER BY
      EXISTS (
        SELECT 1 FROM public.purchase_order_items poi
        WHERE poi.po_id = ip.po_id
          AND poi.status = 'pending_receipt'
          AND poi.expected_qty > COALESCE(poi.received_qty, 0)
      ) DESC,
      public.pdd_parcel_bag_priority(ip.package_id, p_package_id),
      ip.created_at ASC
  LOOP
    v_any_matched := true;

    IF v_parcel.package_id IS DISTINCT FROM p_package_id THEN
      v_any_bound := true;
      UPDATE public.inbound_parcels
      SET package_id = p_package_id,
          status = CASE WHEN status = 'expected' THEN 'in_bag' ELSE status END,
          scanned_at = COALESCE(scanned_at, now()),
          updated_at = now()
      WHERE id = v_parcel.id;

      IF v_parcel.po_id IS NOT NULL THEN
        INSERT INTO public.purchase_order_tracking_events (po_id, stage, note, created_by_name)
        VALUES (
          v_parcel.po_id,
          'note',
          'Linked via inner-box scan to PH bag ' || v_pkg.ph_tracking_no,
          COALESCE(p_staff_name, 'Inventory Staff')
        );
      END IF;
    ELSE
      UPDATE public.inbound_parcels
      SET scanned_at = COALESCE(scanned_at, now()),
          status = CASE WHEN status = 'expected' THEN 'in_bag' ELSE status END,
          updated_at = now()
      WHERE id = v_parcel.id;
    END IF;

    IF v_parcel.po_id IS NOT NULL THEN
      PERFORM public.pdd_add_open_po_lines_to_parcel(v_parcel.id);
    END IF;
  END LOOP;

  -- 2. Hydrate any open POs matching v_code that don't have a parcel yet
  FOR v_po IN
    SELECT po.*
    FROM public.purchase_orders po
    WHERE po.status NOT IN ('received', 'cancelled', 'staff_draft', 'STAFF_DRAFT')
      AND (
        lower(trim(coalesce(po.tracking_no, ''))) = lower(v_code)
        OR lower(trim(coalesce(po.platform_order_no, ''))) = lower(v_code)
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.inbound_parcels ip
        WHERE ip.po_id = po.id
          AND (
            lower(trim(coalesce(ip.china_tracking_no, ''))) = lower(v_code)
            OR lower(trim(coalesce(ip.platform_order_no, ''))) = lower(v_code)
          )
      )
    ORDER BY po.created_at DESC
  LOOP
    v_any_matched := true;
    v_any_bound := true;

    SELECT poi.supplier_id INTO v_supplier_id
    FROM public.purchase_order_items poi
    WHERE poi.po_id = v_po.id AND poi.supplier_id IS NOT NULL
    ORDER BY poi.created_at ASC
    LIMIT 1;

    INSERT INTO public.inbound_parcels (
      china_tracking_no, platform, platform_order_no, po_id, supplier_id,
      package_id, status, scanned_at
    )
    VALUES (
      CASE WHEN v_code !~ '^[0-9]{6}-[0-9]{12,18}$' THEN v_code ELSE NULL END,
      CASE WHEN v_po.tracking_route = 'local' THEN 'Shopee' ELSE 'Pinduoduo' END,
      NULLIF(trim(v_po.platform_order_no), ''),
      v_po.id,
      v_supplier_id,
      p_package_id,
      'in_bag',
      now()
    )
    RETURNING id INTO v_new_parcel_id;

    PERFORM public.pdd_add_open_po_lines_to_parcel(v_new_parcel_id);

    INSERT INTO public.purchase_order_tracking_events (po_id, stage, note, created_by_name)
    VALUES (
      v_po.id,
      'note',
      'Linked via inner-box scan to PH bag ' || v_pkg.ph_tracking_no,
      COALESCE(p_staff_name, 'Inventory Staff')
    );
  END LOOP;

  IF NOT v_any_matched THEN
    IF v_opened_bag IS NOT NULL THEN
      RAISE EXCEPTION 'This box is already in bag % (opened). Open that bag to count it.', v_opened_bag;
    END IF;
    RETURN jsonb_build_object(
      'outcome', 'not_found',
      'parcel_id', NULL,
      'po_id', NULL,
      'china_tracking_no', v_code
    );
  END IF;

  PERFORM public.pdd_sync_pending_bag_lines(p_package_id);

  -- Prefer returning the parcel that actually has open items to count
  SELECT ip.id, ip.po_id, COALESCE(ip.china_tracking_no, v_code)
  INTO v_best_parcel_id, v_best_po_id, v_best_tracking
  FROM public.inbound_parcels ip
  WHERE ip.package_id = p_package_id
    AND (
      lower(trim(coalesce(ip.china_tracking_no, ''))) = lower(v_code)
      OR lower(trim(coalesce(ip.platform_order_no, ''))) = lower(v_code)
    )
  ORDER BY
    EXISTS (SELECT 1 FROM public.inbound_parcel_items ipi WHERE ipi.parcel_id = ip.id) DESC,
    ip.created_at ASC
  LIMIT 1;

  RETURN jsonb_build_object(
    'outcome', CASE WHEN v_any_bound THEN 'auto_bound' ELSE 'in_bag' END,
    'parcel_id', v_best_parcel_id,
    'po_id', v_best_po_id,
    'china_tracking_no', COALESCE(v_best_tracking, v_code)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.search_products(query text, result_limit integer DEFAULT 5)
 RETURNS TABLE(id uuid, name text, category text, price text, description text, link text, rank double precision)
 LANGUAGE plpgsql
AS $function$
BEGIN
  RETURN QUERY
  SELECT
    p.id, p.name, p.category, p.price, p.description, p.link,
    (
      ts_rank(p.search_vector, plainto_tsquery('english', query))::double precision +
      similarity(p.name, query)::double precision * 0.5
    ) AS rank
  FROM products p
  WHERE
    p.search_vector @@ plainto_tsquery('english', query)
    OR similarity(p.name, query) > 0.15
    OR p.name ILIKE '%' || query || '%'
    OR p.category ILIKE '%' || query || '%'
  ORDER BY rank DESC
  LIMIT result_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_shelf_stock(p_product_id uuid, p_count integer, p_event text DEFAULT 'count'::text, p_source_ref text DEFAULT NULL::text, p_reason text DEFAULT NULL::text, p_actor text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_old integer;
  v_delta integer;
begin
  if p_source_ref is not null
     and exists (select 1 from shelf_stock_movements where source_ref = p_source_ref) then
    return 0;
  end if;

  select shelf_stock into v_old from products where id = p_product_id for update;
  if not found then
    raise exception 'Product % not found', p_product_id;
  end if;
  v_delta := p_count - coalesce(v_old, 0);

  begin
    update products set shelf_stock = p_count where id = p_product_id;
    insert into shelf_stock_movements
      (product_id, qty_change, balance_after, event_type, source_ref, reason, performed_by_name)
    values
      (p_product_id, v_delta, p_count, p_event, p_source_ref, p_reason, p_actor);
  exception when unique_violation then
    return 0;
  end;

  return v_delta;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_user_roles(target_user_id uuid, new_roles jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF (auth.jwt() -> 'user_metadata')::text NOT LIKE '%"Owner"%' AND 
     (auth.jwt() -> 'user_metadata')::text NOT LIKE '%"Admin"%' THEN
    RAISE EXCEPTION 'Access Denied';
  END IF;

  UPDATE auth.users
  SET raw_user_meta_data = jsonb_set(
      COALESCE(raw_user_meta_data, '{}'::jsonb),
      '{roles}',
      new_roles
  )
  WHERE auth.users.id = target_user_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.settle_installment_order(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_order_id uuid := (payload->>'orderId')::uuid;
  v_settlement_total numeric := ROUND((payload->>'settlementTotal')::numeric, 2);
  v_payment_date timestamptz := COALESCE((payload->>'paymentDate')::timestamptz, now());
  v_payment_method text := COALESCE(payload->>'paymentMethod', 'Cash');
  v_proof_url text := payload->>'proofUrl';
  v_staff_notes text := NULLIF(trim(payload->>'notes'), '');
  v_actor_name text := COALESCE(NULLIF(trim(payload->>'actorName'), ''), 'Early Settlement');

  v_order RECORD;
  v_paid_before numeric;
  v_effective_paid numeric;
  v_payment_now numeric;
  v_excess numeric;
  v_waived numeric;
  v_plan_desc text;
  v_note text;
  v_payment_id uuid;
BEGIN
  IF v_order_id IS NULL OR v_settlement_total IS NULL OR v_settlement_total < 0 THEN
    RAISE EXCEPTION 'Invalid settlement payload';
  END IF;

  SELECT * INTO v_order FROM orders WHERE id = v_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', v_order_id;
  END IF;
  IF v_order.payment_method IS DISTINCT FROM 'Installment' THEN
    RAISE EXCEPTION 'Order % is not an installment order', v_order_id;
  END IF;

  v_paid_before := COALESCE(v_order.amount_paid, 0);
  v_effective_paid := ROUND(LEAST(GREATEST(0, v_paid_before), GREATEST(0, COALESCE(v_order.total_amount, v_paid_before))), 2);
  v_payment_now := ROUND(GREATEST(0, v_settlement_total - v_effective_paid), 2);
  v_excess := ROUND(GREATEST(0, v_effective_paid - v_settlement_total), 2);
  v_waived := ROUND(GREATEST(0, COALESCE(v_order.total_amount, 0) - v_settlement_total), 2);

  IF v_payment_now > 0 THEN
    v_plan_desc := CASE
      WHEN v_order.installment_months IS NOT NULL AND v_order.monthly_payment IS NOT NULL
        THEN v_order.installment_months || ' mo x ' || round(v_order.monthly_payment, 2)
      ELSE 'installment plan'
    END;
    v_note := 'Early settlement of ' || v_plan_desc || '. Interest waived: ' || round(v_waived, 2) || '.';
    IF v_staff_notes IS NOT NULL THEN
      v_note := v_note || ' ' || v_staff_notes;
    END IF;

    INSERT INTO payments (order_id, payment_date, amount, payment_method, proof_url, notes)
    VALUES (v_order_id, v_payment_date, v_payment_now, v_payment_method, v_proof_url, v_note)
    RETURNING id INTO v_payment_id;
  END IF;

  UPDATE orders SET
    payment_method = 'Full Payment',
    installment_months = NULL,
    monthly_payment = NULL,
    total_amount = v_settlement_total,
    amount_paid = v_settlement_total,
    balance_due = 0,
    status = 'Completed',
    completed_at = now()
  WHERE id = v_order_id;

  IF v_excess > 0.004 AND v_order.customer_id IS NOT NULL THEN
    PERFORM public.adjust_customer_store_credit(
      v_order.customer_id,
      v_excess,
      'early_settlement',
      v_order_id,
      v_payment_id,
      v_actor_name
    );
  END IF;

  RETURN jsonb_build_object(
    'paymentId', v_payment_id,
    'paymentAmount', v_payment_now,
    'interestWaived', v_waived,
    'excessToCredit', v_excess
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.shelf_order_targets(p_order_id uuid)
 RETURNS TABLE(product_id uuid, qty integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with o as (
    select id, status from orders where id = p_order_id
  ),
  lines as (
    select oi.product_id, coalesce(oi.quantity, 0) as qty, coalesce(oi.is_packed, false) as is_packed,
           case when jsonb_typeof(p.assembly_recipe) = 'array' and jsonb_array_length(p.assembly_recipe) > 0
                then p.assembly_recipe end as recipe
    from order_items oi
    left join products p on p.id = oi.product_id
    where oi.order_id = p_order_id and oi.product_id is not null
  ),
  exploded as (
    select l.product_id, l.qty::numeric as qty, l.is_packed from lines l where l.recipe is null
    union all
    select coalesce(c->>'productId', c->>'component_id')::uuid,
           l.qty * coalesce(nullif((c->>'quantity')::numeric, 0), 1),
           l.is_packed
    from lines l, jsonb_array_elements(l.recipe) c
    where l.recipe is not null and coalesce(c->>'productId', c->>'component_id') is not null
  ),
  per_product as (
    select e.product_id,
           sum(e.qty) as all_qty,
           sum(e.qty) filter (where e.is_packed) as packed_qty
    from exploded e group by e.product_id
  ),
  os as (
    select i.product_id, max(coalesce(nullif(i.out_of_stock_qty, 0), 1)) as os_qty
    from order_issues i
    where i.order_id = p_order_id and i.status = 'open' and i.product_id is not null
    group by i.product_id
  ),
  left_before as (
    select coalesce((
      select l.status in ('Shipped', 'Completed', 'Payment Received (COD)', 'Delivered', 'Returned')
      from order_logs l
      where l.order_id = p_order_id
        and l.status in (
          'Picked', 'Picked (with issue)', 'Photo', 'Packed', 'For Shipping', 'For Pick-up',
          'Shipped', 'Completed', 'Payment Received (COD)', 'Delivered', 'Returned'
        )
      order by l.created_at desc
      limit 1
    ), false) as yes
  )
  select pp.product_id,
         round(case
           when o.status in ('Pending Payment', 'Processing', 'Waiting for Stock', 'On-Hold')
             then coalesce(pp.packed_qty, 0)
           when o.status = 'Picked (with issue)'
             then greatest(0, pp.all_qty - coalesce(os.os_qty, 0))
           when o.status = 'Cancelled'
             then case when (select yes from left_before) then pp.all_qty else 0 end
           else pp.all_qty
         end)::integer
  from per_product pp
  cross join o
  left join os on os.product_id = pp.product_id;
$function$;

CREATE OR REPLACE FUNCTION public.shelf_stock_is_live()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce((select value = 'true' from shelf_stock_settings where key = 'live'), false);
$function$;

CREATE OR REPLACE FUNCTION public.split_order(p_source_order_id uuid, p_items jsonb, p_include_insurance boolean, p_move_amount numeric, p_payment_method text, p_shipping jsonb, p_sales_person_id text, p_sales_person_name text, p_actor_name text, p_copy_bus boolean DEFAULT false, p_copy_hold boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_src RECORD;
  v_actor text := COALESCE(NULLIF(TRIM(p_actor_name), ''), 'Staff');
  v_unpicked text[] := ARRAY['Pending Payment', 'Processing', 'Waiting for Stock', 'On-Hold'];
  v_picked text[] := ARRAY['Picked', 'Picked (with issue)', 'Photo', 'Packed', 'For Shipping'];
  v_stage text;
  v_reverted_from_packed boolean := false;
  v_has_box_tracking boolean := false;
  v_items_cnt integer;
  v_packed_cnt integer;
  v_picks_cnt integer;

  v_sel jsonb;
  v_moved_by_product jsonb;
  v_line RECORD;
  v_bad_ids integer;
  v_moved_pieces integer := 0;
  v_remaining_pieces integer := 0;

  v_new_sub numeric := 0;
  v_new_disc numeric := 0;
  v_new_ins numeric := 0;
  v_new_total numeric := 0;
  v_rem_sub numeric := 0;
  v_rem_disc numeric := 0;
  v_rem_ins numeric := 0;
  v_rem_total numeric := 0;
  v_sf numeric := 0;
  v_credit_gap numeric := 0;

  v_src_paid numeric := 0;
  v_backed numeric := 0;
  v_pool numeric := 0;
  v_max_move numeric := 0;
  v_min_move numeric := 0;
  v_move numeric := 0;
  v_left numeric := 0;
  v_pay RECORD;
  v_take numeric;
  v_transfer uuid;
  v_rem_paid numeric := 0;
  v_excess numeric := 0;
  v_rem_balance numeric := 0;
  v_new_balance numeric := 0;

  v_sale_type text;
  v_months integer;
  v_new_monthly numeric;
  v_rem_monthly numeric;
  v_months_left integer;

  v_bus RECORD;
  v_hold RECORD;
  v_new_reason text;
  v_copied_bus boolean := false;
  v_copied_hold boolean := false;
  v_member RECORD;
  v_others text;

  v_new_id uuid;
  v_src_short text;
  v_new_short text;
  v_new_status text;
  v_rem_status text;

  v_os RECORD;
  v_moved_os integer;
  v_issue_cnt integer;
  v_tgt RECORD;
  v_src_pick integer;
  v_take_pick integer;
BEGIN
  IF p_source_order_id IS NULL THEN
    RAISE EXCEPTION 'Order is required.';
  END IF;

  SELECT * INTO v_src FROM public.orders WHERE id = p_source_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found.';
  END IF;
  v_src_short := upper(left(v_src.id::text, 7));

  -- ---------- 1. Can this order be split? ----------
  IF jsonb_typeof(v_src.boxes_config) = 'array' THEN
    SELECT EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_src.boxes_config) b
      WHERE TRIM(COALESCE(b->>'tracking_number', '')) <> ''
    ) INTO v_has_box_tracking;
  END IF;
  IF TRIM(COALESCE(v_src.tracking_number, '')) <> '' OR v_has_box_tracking THEN
    RAISE EXCEPTION 'Order #% already has a tracking number and cannot be split.', v_src_short;
  END IF;
  IF EXISTS (SELECT 1 FROM public.bus_shipment_orders WHERE order_id = v_src.id) THEN
    RAISE EXCEPTION 'Order #% is already on a bus shipment.', v_src_short;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.customer_returns
    WHERE order_id = v_src.id AND COALESCE(status, 'open') NOT IN ('closed', 'cancelled')
  ) THEN
    RAISE EXCEPTION 'Order #% has an open return case.', v_src_short;
  END IF;

  IF v_src.status = ANY(v_unpicked) THEN
    SELECT COUNT(*)::integer, COUNT(*) FILTER (WHERE COALESCE(is_packed, false))::integer
      INTO v_items_cnt, v_packed_cnt
      FROM public.order_items WHERE order_id = v_src.id;
    SELECT COUNT(*)::integer INTO v_picks_cnt
      FROM public.shelf_stock_order_picks WHERE order_id = v_src.id AND COALESCE(picked_qty, 0) > 0;
    IF (v_packed_cnt > 0 OR v_picks_cnt > 0) AND (v_items_cnt = 0 OR v_packed_cnt < v_items_cnt) THEN
      RAISE EXCEPTION 'Order #% is % with only some items packed. Move it to Picked/Photo before splitting.',
        v_src_short, v_src.status;
    ELSIF v_packed_cnt > 0 OR v_picks_cnt > 0 THEN
      v_stage := 'picked';           -- packed On-Hold
      v_reverted_from_packed := true;
    ELSE
      v_stage := 'unpicked';
    END IF;
  ELSIF v_src.status = ANY(v_picked) THEN
    v_stage := 'picked';
  ELSE
    RAISE EXCEPTION 'Order #% is "%" and cannot be split.', v_src_short, v_src.status;
  END IF;

  IF v_stage = 'picked' AND (
    v_src.status IN ('Packed', 'For Shipping')
    OR (jsonb_typeof(v_src.boxes_config) = 'array' AND jsonb_array_length(v_src.boxes_config) > 0)
    OR v_src.packed_at IS NOT NULL
    OR COALESCE(v_src.shipping_verified, false)
  ) THEN
    v_reverted_from_packed := true;
  END IF;

  -- ---------- 2. Selected pieces ----------
  -- (jsonb maps, not temp tables: the function runs on pooled connections)
  SELECT COALESCE(jsonb_object_agg(item_id, qty), '{}'::jsonb) INTO v_sel
  FROM (
    SELECT e->>'order_item_id' AS item_id, SUM(FLOOR((e->>'quantity')::numeric))::integer AS qty
    FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) e
    WHERE COALESCE((e->>'quantity')::numeric, 0) >= 1
    GROUP BY 1
  ) x;

  SELECT COUNT(*) INTO v_bad_ids
  FROM jsonb_object_keys(v_sel) k
  LEFT JOIN public.order_items i ON i.id::text = k AND i.order_id = v_src.id
  WHERE i.id IS NULL;
  IF v_bad_ids > 0 THEN
    RAISE EXCEPTION 'Some selected items are no longer on order #%. Reload the order and try again.', v_src_short;
  END IF;

  SELECT COALESCE(jsonb_object_agg(product_id, qty), '{}'::jsonb) INTO v_moved_by_product
  FROM (
    SELECT i.product_id::text AS product_id, SUM((v_sel->>i.id::text)::integer)::integer AS qty
    FROM public.order_items i
    WHERE i.order_id = v_src.id AND i.product_id IS NOT NULL AND v_sel ? i.id::text
    GROUP BY 1
  ) x;

  FOR v_line IN
    SELECT i.*, COALESCE((v_sel->>i.id::text)::integer, 0) AS move_qty
    FROM public.order_items i WHERE i.order_id = v_src.id
  LOOP
    IF v_line.move_qty > COALESCE(v_line.quantity, 0) THEN
      RAISE EXCEPTION 'Only % of "%" are on the order.', COALESCE(v_line.quantity, 0), v_line.product_name;
    END IF;
    v_moved_pieces := v_moved_pieces + v_line.move_qty;
    v_remaining_pieces := v_remaining_pieces + (COALESCE(v_line.quantity, 0) - v_line.move_qty);
    v_new_sub := v_new_sub + COALESCE(v_line.selling_price_at_sale, 0) * v_line.move_qty;
    v_new_disc := v_new_disc + COALESCE(v_line.discount, 0) * v_line.move_qty;
    v_rem_sub := v_rem_sub + COALESCE(v_line.selling_price_at_sale, 0) * (COALESCE(v_line.quantity, 0) - v_line.move_qty);
    v_rem_disc := v_rem_disc + COALESCE(v_line.discount, 0) * (COALESCE(v_line.quantity, 0) - v_line.move_qty);
  END LOOP;

  IF v_moved_pieces = 0 THEN
    RAISE EXCEPTION 'Pick at least 1 item to move to the new order.';
  END IF;
  IF v_remaining_pieces = 0 THEN
    RAISE EXCEPTION 'At least 1 item must stay on #%. To move everything, edit the order instead.', v_src_short;
  END IF;
  -- Totals are rebuilt from per-item discounts: a discount on the whole order would be lost.
  IF ABS(COALESCE(v_src.total_discount, 0) - (v_new_disc + v_rem_disc)) > 0.5 THEN
    RAISE EXCEPTION 'Order #% has a ₱% discount on the whole order (not on its items), so it can''t be split without losing it. Ask the owners.',
      v_src_short, ROUND(COALESCE(v_src.total_discount, 0) - (v_new_disc + v_rem_disc), 2);
  END IF;

  -- ---------- 3. Money ----------
  v_sf := COALESCE(v_src.shipping_fee, 0);
  v_credit_gap := ROUND(
    COALESCE(v_src.subtotal, 0) - COALESCE(v_src.total_discount, 0) + COALESCE(v_src.insurance_fee, 0)
    + v_sf - COALESCE(v_src.total_amount, 0), 2);
  IF v_credit_gap < 0.01 THEN v_credit_gap := 0; END IF;

  v_new_sub := ROUND(v_new_sub, 2);
  v_new_disc := ROUND(v_new_disc, 2);
  v_new_ins := CASE WHEN p_include_insurance THEN ROUND(GREATEST(0, v_new_sub - v_new_disc) * 0.01, 2) ELSE 0 END;
  v_new_total := ROUND(GREATEST(0, v_new_sub - v_new_disc) + v_new_ins, 2);

  v_rem_sub := ROUND(v_rem_sub, 2);
  v_rem_disc := ROUND(v_rem_disc, 2);
  v_rem_ins := CASE WHEN COALESCE(v_src.insurance_fee, 0) > 0
                    THEN ROUND(GREATEST(0, v_rem_sub - v_rem_disc) * 0.01, 2) ELSE 0 END;
  v_rem_total := ROUND(GREATEST(0, v_rem_sub - v_rem_disc) + v_rem_ins + v_sf - v_credit_gap, 2);
  IF v_rem_total < 0 THEN
    RAISE EXCEPTION 'Store credit of ₱% was used on #% when it was made, more than what would stay on it. Move fewer items.',
      v_credit_gap, v_src_short;
  END IF;

  v_src_paid := ROUND(GREATEST(0, COALESCE(v_src.amount_paid, 0)), 2);

  -- What was paid must be backed by payments (fee payments count: they raise amount_paid).
  -- Otherwise the unbacked part would end up as store credit nobody paid for.
  SELECT ROUND(COALESCE(SUM(amount), 0), 2) INTO v_backed
  FROM public.payments
  WHERE order_id = v_src.id
    AND COALESCE(status, '') <> 'Rejected'
    AND COALESCE(amount, 0) > 0;
  IF v_src_paid > v_backed + 1 THEN
    RAISE EXCEPTION 'Order #% shows ₱% paid but its payments add up to ₱%. Fix the payments first (Payment & Remittance Audit → Unlogged Paid), then split.',
      v_src_short, v_src_paid, v_backed;
  END IF;

  -- Movable = the item part of each payment. A payment that also covered a fee (SF / late
  -- penalty: fee_type + fee_amount, e.g. #467E0D8's ₱2,151 GCash with ₱464.30 SF) keeps the fee
  -- part on the original; only amount - fee_amount can move. Before, such a payment couldn't
  -- move at all, so the paid items went to store credit and the new order looked unpaid.
  SELECT ROUND(COALESCE(SUM(
           CASE WHEN fee_type IS NOT NULL AND COALESCE(fee_amount, 0) <= 0 THEN 0
                ELSE GREATEST(0, amount - COALESCE(fee_amount, 0)) END), 0), 2) INTO v_pool
  FROM public.payments
  WHERE order_id = v_src.id
    AND COALESCE(status, '') <> 'Rejected'
    AND COALESCE(amount, 0) > 0;

  v_max_move := ROUND(LEAST(v_src_paid, v_new_total, v_pool), 2);
  v_min_move := ROUND(LEAST(v_max_move, GREATEST(0, v_src_paid - v_rem_total)), 2);
  v_move := ROUND(COALESCE(p_move_amount, 0), 2);

  IF v_move < 0 OR v_move > v_max_move + 0.009 THEN
    RAISE EXCEPTION 'You can move up to ₱% of the payment.', v_max_move;
  END IF;
  IF v_move < v_min_move - 0.009 THEN
    RAISE EXCEPTION 'Move at least ₱%: what stays on #% only costs ₱%, so the rest of the payment belongs to the new order.',
      v_min_move, v_src_short, v_rem_total;
  END IF;
  v_move := LEAST(v_move, v_max_move);

  v_rem_paid := ROUND(v_src_paid - v_move, 2);
  v_excess := ROUND(GREATEST(0, v_rem_paid - v_rem_total), 2);
  v_rem_paid := ROUND(LEAST(v_rem_paid, v_rem_total), 2);
  v_rem_balance := ROUND(GREATEST(0, v_rem_total - v_rem_paid), 2);
  v_new_balance := ROUND(GREATEST(0, v_new_total - v_move), 2);

  v_sale_type := COALESCE(NULLIF(TRIM(p_payment_method), ''), v_src.payment_method, 'COD');
  IF v_sale_type NOT IN ('COD', 'Lay-away', 'Full Payment', 'Installment') THEN
    RAISE EXCEPTION 'Invalid payment type for the new order: %', v_sale_type;
  END IF;
  -- Installment monthly: the original's monthly is shared by each order's part of the total,
  -- so the number of months stays the same. (The balance can still hold the unpaid half down
  -- payment, e.g. #FB8F4A7: balance ₱3,080.50, ₱510 x 3 months, so balance / months is wrong.)
  v_months := COALESCE(NULLIF(v_src.installment_months, 0), 3);
  v_months_left := CASE WHEN v_src.payment_method = 'Installment' AND COALESCE(v_src.monthly_payment, 0) > 0
                             AND COALESCE(v_src.total_amount, 0) > 0 THEN 1 ELSE 0 END;   -- 1 = share the monthly
  IF v_sale_type = 'Installment' THEN
    IF v_months_left = 1 THEN
      v_new_monthly := ROUND(v_src.monthly_payment * v_new_total / v_src.total_amount, 2);
    ELSE
      -- New installment: half down, the rest monthly (what isn't paid of the second half).
      v_new_monthly := ROUND(LEAST(v_new_balance, v_new_total / 2) / v_months, 2);
    END IF;
  END IF;
  IF v_months_left = 1 THEN
    v_rem_monthly := ROUND(v_src.monthly_payment * v_rem_total / v_src.total_amount, 2);
  ELSE
    v_rem_monthly := v_src.monthly_payment;
  END IF;

  -- ---------- 4. New order ----------
  PERFORM set_config('app.merging_orders', 'true', true);   -- shelf sync off until the end

  INSERT INTO public.orders (
    customer_id, order_date, status, payment_method, installment_months, monthly_payment, next_due_date,
    subtotal, total_discount, insurance_fee, shipping_fee, platform_fees, total_amount, amount_paid, balance_due,
    sales_person_id, sales_person_name, shipping_payment_type, shipping_amount,
    shipping_name, shipping_phone, shipping_address, delivery_instructions, notes, is_printed
  ) VALUES (
    v_src.customer_id,
    v_src.order_date,              -- keeps its place in line (paid first, then oldest)
    'Processing',                  -- set below
    v_sale_type,
    CASE WHEN v_sale_type = 'Installment' THEN v_months ELSE NULL END,
    COALESCE(v_new_monthly, 0),
    CASE WHEN v_sale_type IN ('Installment', 'Lay-away') THEN v_src.next_due_date ELSE NULL END,
    v_new_sub, v_new_disc, v_new_ins, 0, 0, v_new_total, v_move, v_new_balance,
    COALESCE(NULLIF(TRIM(p_sales_person_id), ''), v_src.sales_person_id),
    COALESCE(NULLIF(TRIM(p_sales_person_name), ''), v_src.sales_person_name),
    -- Its SF is ₱0 (the SF stays on the original): never say it's already paid.
    CASE WHEN lower(trim(COALESCE(v_src.shipping_payment_type, ''))) IN ('free shipping', 'paid items, sf only')
         THEN NULL ELSE v_src.shipping_payment_type END,
    v_src.shipping_amount,
    COALESCE(NULLIF(TRIM(p_shipping->>'name'), ''), v_src.shipping_name),
    COALESCE(NULLIF(TRIM(p_shipping->>'phone'), ''), v_src.shipping_phone),
    CASE WHEN jsonb_typeof(p_shipping->'address') = 'object' THEN p_shipping->'address' ELSE v_src.shipping_address END,
    CASE WHEN p_shipping ? 'delivery_instructions' THEN NULLIF(TRIM(p_shipping->>'delivery_instructions'), '')
         ELSE v_src.delivery_instructions END,
    '[Split from #' || v_src_short || ' by ' || v_actor || ']',
    false
  )
  RETURNING id INTO v_new_id;
  v_new_short := upper(left(v_new_id::text, 7));

  -- ---------- 5. Items (discount stays per unit) ----------
  FOR v_line IN
    SELECT i.*, (v_sel->>i.id::text)::integer AS move_qty
    FROM public.order_items i WHERE i.order_id = v_src.id AND v_sel ? i.id::text
  LOOP
    IF v_line.move_qty = COALESCE(v_line.quantity, 0) THEN
      UPDATE public.order_items SET order_id = v_new_id, is_packed = false WHERE id = v_line.id;
    ELSE
      UPDATE public.order_items SET quantity = quantity - v_line.move_qty WHERE id = v_line.id;
      INSERT INTO public.order_items (
        order_id, product_name, quantity, unit_price, product_id, cost_price_at_sale,
        selling_price_at_sale, discount, is_packed, price_type, price_override_reason, price_override_by
      ) VALUES (
        v_new_id, v_line.product_name, v_line.move_qty, v_line.unit_price, v_line.product_id,
        v_line.cost_price_at_sale, v_line.selling_price_at_sale, v_line.discount, false,
        v_line.price_type, v_line.price_override_reason, v_line.price_override_by
      );
    END IF;
  END LOOP;

  IF v_reverted_from_packed THEN
    UPDATE public.order_items SET is_packed = false WHERE order_id = v_src.id AND COALESCE(is_packed, false);
  END IF;

  -- ---------- 6. Missing (OS) pieces move first (any status with open OS reports) ----------
  IF EXISTS (SELECT 1 FROM public.order_issues
              WHERE order_id = v_src.id AND status = 'open' AND product_id IS NOT NULL) THEN
    FOR v_os IN
      SELECT i.product_id,
             MAX(COALESCE(NULLIF(i.out_of_stock_qty, 0), 1))::integer AS os_qty,
             COALESCE((v_moved_by_product->>i.product_id::text)::integer, 0) AS moved_qty
      FROM public.order_issues i
      WHERE i.order_id = v_src.id AND i.status = 'open' AND i.product_id IS NOT NULL
      GROUP BY i.product_id
    LOOP
      v_moved_os := LEAST(v_os.os_qty, v_os.moved_qty);
      CONTINUE WHEN v_moved_os <= 0;
      IF v_moved_os >= v_os.os_qty THEN
        UPDATE public.order_issues
           SET order_id = v_new_id, out_of_stock_qty = v_moved_os, updated_at = now()
         WHERE order_id = v_src.id AND status = 'open' AND product_id = v_os.product_id;
      ELSE
        INSERT INTO public.order_issues (order_id, product_id, status, reported_by_name, out_of_stock_qty, issue_type, po_id)
        SELECT v_new_id, product_id, 'open', reported_by_name, v_moved_os, issue_type, po_id
          FROM public.order_issues
         WHERE order_id = v_src.id AND status = 'open' AND product_id = v_os.product_id
         ORDER BY created_at ASC
         LIMIT 1;
        UPDATE public.order_issues
           SET out_of_stock_qty = v_os.os_qty - v_moved_os, updated_at = now()
         WHERE order_id = v_src.id AND status = 'open' AND product_id = v_os.product_id;
      END IF;
    END LOOP;
  END IF;

  -- ---------- 7. Statuses ----------
  IF v_stage = 'unpicked' THEN
    v_new_status := CASE WHEN v_src.status = 'On-Hold' THEN 'Processing' ELSE v_src.status END;
    v_rem_status := v_src.status;
  ELSE
    SELECT COUNT(*) INTO v_issue_cnt FROM public.order_issues
     WHERE order_id = v_new_id AND status = 'open' AND product_id IS NOT NULL;
    v_new_status := CASE
      WHEN v_issue_cnt > 0 THEN 'Picked (with issue)'
      WHEN v_src.status IN ('Picked', 'Picked (with issue)') THEN 'Picked'
      ELSE 'Photo'
    END;

    SELECT COUNT(*) INTO v_issue_cnt FROM public.order_issues
     WHERE order_id = v_src.id AND status = 'open' AND product_id IS NOT NULL;
    v_rem_status := CASE
      WHEN v_src.status = 'Picked (with issue)' AND v_issue_cnt = 0 THEN 'Picked'
      -- Only orders already at Photo or later go back to Photo; a Picked order with old
      -- packing data hasn't had its photo check yet.
      WHEN v_reverted_from_packed AND v_issue_cnt = 0 AND v_src.status <> 'Picked' THEN 'Photo'
      ELSE v_src.status
    END;
  END IF;

  UPDATE public.orders SET status = v_new_status WHERE id = v_new_id;

  -- ---------- 7b. Bus mark and ship hold (only when asked) ----------
  -- After the status update above: the hold-release trigger clears holds of an order with no
  -- not_for_shipping_reason, so the hold rows and the reason are written last.
  IF COALESCE(p_copy_bus, false) THEN
    SELECT * INTO v_bus FROM public.bus_ship_requests WHERE order_id = v_src.id;
    IF FOUND THEN
      INSERT INTO public.bus_ship_requests (order_id, customer_id, bus_company, destination, note, requested_by_name, requested_at)
      VALUES (v_new_id, v_src.customer_id, v_bus.bus_company, v_bus.destination, v_bus.note, v_actor, now())
      ON CONFLICT (order_id) DO NOTHING;
      v_new_reason := 'BUS SHIPPING: ' || v_bus.bus_company || ' — ' || v_bus.destination;
      v_copied_bus := true;
    END IF;
  END IF;

  IF COALESCE(p_copy_hold, false) THEN
    SELECT * INTO v_hold FROM public.order_ship_holds
     WHERE order_id = v_src.id AND released_at IS NULL
     ORDER BY created_at DESC LIMIT 1;
    IF FOUND THEN
      INSERT INTO public.order_ship_holds (order_id, group_id, kind, ship_via, note, check_on, created_by_name, created_at)
      VALUES (v_new_id, v_hold.group_id, v_hold.kind, v_hold.ship_via, v_hold.note, v_hold.check_on, v_actor, now());
      v_copied_hold := true;
      -- A typed hold reason wins over the bus line (same rule as Mark for bus).
      v_new_reason := COALESCE(NULLIF(TRIM(v_src.not_for_shipping_reason), ''), v_new_reason);
      IF v_hold.group_id IS NOT NULL THEN
        -- "Ships with …" lists every other order of the group, the new one included.
        FOR v_member IN
          SELECT h.order_id, h.ship_via, h.note FROM public.order_ship_holds h
           WHERE h.group_id = v_hold.group_id AND h.released_at IS NULL
        LOOP
          SELECT string_agg('#' || upper(left(h2.order_id::text, 7)), ', ' ORDER BY h2.created_at) INTO v_others
            FROM public.order_ship_holds h2
           WHERE h2.group_id = v_hold.group_id AND h2.released_at IS NULL AND h2.order_id <> v_member.order_id;
          UPDATE public.orders
             SET not_for_shipping_reason = 'Ships with ' || COALESCE(v_others, '')
                   || CASE WHEN v_member.ship_via = 'bus' THEN ' (bus)' ELSE '' END
                   || CASE WHEN COALESCE(TRIM(v_member.note), '') <> '' THEN ': ' || TRIM(v_member.note) ELSE '' END
           WHERE id = v_member.order_id
             AND (v_member.order_id <> v_src.id OR NOT COALESCE(v_src.not_for_shipping_reason, '') ILIKE 'BUS SHIPPING:%');
        END LOOP;
        v_new_reason := NULL;   -- set by the loop above
      END IF;
    END IF;
  END IF;

  IF v_new_reason IS NOT NULL THEN
    UPDATE public.orders SET not_for_shipping_reason = v_new_reason WHERE id = v_new_id;
  END IF;
  IF v_copied_bus THEN
    INSERT INTO public.order_logs (order_id, status, user_name, snapshot_data)
    VALUES (v_new_id, 'Marked for bus shipping', v_actor,
            jsonb_build_object('bus_company', v_bus.bus_company, 'destination', v_bus.destination, 'note', v_bus.note,
                               'via', 'split_order'));
  END IF;

  -- ---------- 8. Shelf picks follow the pieces ----------
  FOR v_tgt IN SELECT product_id, qty FROM public.shelf_order_targets(v_new_id) WHERE qty > 0 LOOP
    SELECT COALESCE(picked_qty, 0) INTO v_src_pick
      FROM public.shelf_stock_order_picks WHERE order_id = v_src.id AND product_id = v_tgt.product_id;
    v_take_pick := LEAST(v_tgt.qty, COALESCE(v_src_pick, 0));
    CONTINUE WHEN v_take_pick <= 0;
    UPDATE public.shelf_stock_order_picks
       SET picked_qty = picked_qty - v_take_pick, updated_at = now()
     WHERE order_id = v_src.id AND product_id = v_tgt.product_id;
    INSERT INTO public.shelf_stock_order_picks (order_id, product_id, picked_qty, updated_at)
    VALUES (v_new_id, v_tgt.product_id, v_take_pick, now())
    ON CONFLICT (order_id, product_id) DO UPDATE
      SET picked_qty = public.shelf_stock_order_picks.picked_qty + excluded.picked_qty, updated_at = now();
  END LOOP;
  DELETE FROM public.shelf_stock_order_picks WHERE order_id = v_src.id AND COALESCE(picked_qty, 0) <= 0;

  -- ---------- 9. Purchase requests for products that left the original completely ----------
  UPDATE public.procurement_request_sources prs
     SET order_id = v_new_id
    FROM public.purchase_order_items poi
   WHERE prs.order_id = v_src.id
     AND poi.id = prs.purchase_order_item_id
     AND v_moved_by_product ? poi.product_id::text
     AND NOT EXISTS (
       SELECT 1 FROM public.order_items oi WHERE oi.order_id = v_src.id AND oi.product_id = poi.product_id
     );

  -- ---------- 10. Payments, newest first ----------
  v_left := v_move;
  FOR v_pay IN
    SELECT p.*,
           CASE WHEN p.fee_type IS NOT NULL AND COALESCE(p.fee_amount, 0) <= 0 THEN 0
                ELSE ROUND(GREATEST(0, p.amount - COALESCE(p.fee_amount, 0)), 2) END AS movable,
           (p.fee_type IS NOT NULL OR COALESCE(p.fee_amount, 0) <> 0) AS has_fee
      FROM public.payments p
     WHERE p.order_id = v_src.id
       AND COALESCE(p.status, '') <> 'Rejected'
       AND COALESCE(p.amount, 0) > 0
     ORDER BY p.payment_date DESC NULLS LAST, p.created_at DESC
  LOOP
    EXIT WHEN v_left <= 0.009;
    CONTINUE WHEN v_pay.movable <= 0.009;
    -- A plain payment that fits moves whole; otherwise it is split (a fee part never moves).
    IF NOT v_pay.has_fee AND v_pay.amount <= v_left + 0.009 THEN
      UPDATE public.payments
         SET order_id = v_new_id,
             notes = trim(both E'\n' from COALESCE(notes, '') || E'\n[Moved from #' || v_src_short || ' (split)]')
       WHERE id = v_pay.id;
      v_left := ROUND(v_left - v_pay.amount, 2);
    ELSE
      v_take := ROUND(LEAST(v_left, v_pay.movable), 2);
      v_transfer := COALESCE(v_pay.transfer_id, gen_random_uuid());
      UPDATE public.payments
         SET amount = ROUND(amount - v_take, 2),
             transfer_id = v_transfer,
             transfer_amount = COALESCE(transfer_amount, v_pay.amount),
             notes = trim(both E'\n' from COALESCE(notes, '') || E'\n[Split: ₱' || v_take || ' moved to #' || v_new_short || ']')
       WHERE id = v_pay.id;
      INSERT INTO public.payments (
        order_id, amount, payment_date, payment_method, notes, proof_url, status, reference_number,
        ocr_amount, transfer_id, transfer_amount, ocr_payment_date, ocr_payment_time,
        receiver_check_status, receiver_matched_account, receiver_detected_value,
        cashier_status, cashier_confirmed_by, cashier_confirmed_by_name, cashier_confirmed_at, cash_turnover_id,
        fee_type, fee_amount
      ) VALUES (
        v_new_id, v_take, v_pay.payment_date, v_pay.payment_method,
        '[Split from #' || v_src_short || ']', v_pay.proof_url, v_pay.status, v_pay.reference_number,
        v_pay.ocr_amount, v_transfer, COALESCE(v_pay.transfer_amount, v_pay.amount),
        v_pay.ocr_payment_date, v_pay.ocr_payment_time,
        v_pay.receiver_check_status, v_pay.receiver_matched_account, v_pay.receiver_detected_value,
        v_pay.cashier_status, v_pay.cashier_confirmed_by, v_pay.cashier_confirmed_by_name,
        v_pay.cashier_confirmed_at, v_pay.cash_turnover_id, NULL, 0
      );
      v_left := ROUND(v_left - v_take, 2);
    END IF;
  END LOOP;
  IF v_left > 0.01 THEN
    RAISE EXCEPTION 'Only ₱% of payments on #% can be moved.', ROUND(v_move - v_left, 2), v_src_short;
  END IF;

  -- ---------- 11. Original order ----------
  UPDATE public.orders
     SET status = v_rem_status,
         subtotal = v_rem_sub,
         total_discount = v_rem_disc,
         insurance_fee = v_rem_ins,
         total_amount = v_rem_total,
         amount_paid = v_rem_paid,
         balance_due = v_rem_balance,
         monthly_payment = COALESCE(v_rem_monthly, monthly_payment),
         boxes_config = CASE WHEN v_reverted_from_packed THEN NULL ELSE boxes_config END,
         package_length = CASE WHEN v_reverted_from_packed THEN NULL ELSE package_length END,
         package_width = CASE WHEN v_reverted_from_packed THEN NULL ELSE package_width END,
         package_height = CASE WHEN v_reverted_from_packed THEN NULL ELSE package_height END,
         package_weight = CASE WHEN v_reverted_from_packed THEN NULL ELSE package_weight END,
         packed_at = CASE WHEN v_reverted_from_packed THEN NULL ELSE packed_at END,
         shipping_verified = CASE WHEN v_reverted_from_packed THEN false ELSE shipping_verified END
   WHERE id = v_src.id;

  IF v_excess > 0.009 AND v_src.customer_id IS NOT NULL THEN
    PERFORM public.adjust_customer_store_credit(
      v_src.customer_id, v_excess, 'overpayment', v_src.id, NULL, v_actor);
  END IF;

  -- ---------- 12. History ----------
  INSERT INTO public.order_logs (order_id, status, user_name, snapshot_data) VALUES
  (v_src.id, 'Order Split', v_actor, jsonb_build_object(
     'via', 'split_order', 'new_order_id', v_new_id, 'moved_pieces', v_moved_pieces,
     'moved_payment', v_move, 'previous_status', v_src.status, 'new_status', v_rem_status,
     'previous_total', v_src.total_amount, 'total_amount', v_rem_total,
     'previous_amount_paid', v_src.amount_paid, 'amount_paid', v_rem_paid,
     'store_credit_added', v_excess, 'reverted_from_packed', v_reverted_from_packed,
     'copied_bus', v_copied_bus, 'copied_hold', v_copied_hold,
     'summary', 'Split ' || v_moved_pieces || ' pc(s) to #' || v_new_short
       || CASE WHEN v_move > 0 THEN ' with ₱' || v_move || ' of the payment' ELSE '' END)),
  (v_new_id, 'Order Split', v_actor, jsonb_build_object(
     'via', 'split_order', 'source_order_id', v_src.id, 'moved_pieces', v_moved_pieces,
     'moved_payment', v_move, 'new_status', v_new_status, 'total_amount', v_new_total,
     'summary', 'Split from #' || v_src_short || ' (' || v_moved_pieces || ' pc(s))'));

  -- ---------- 13. Shelf sync back on; reconcile both ----------
  PERFORM set_config('app.merging_orders', 'false', true);
  PERFORM public.sync_order_shelf_picks(v_src.id, 'split');
  PERFORM public.sync_order_shelf_picks(v_new_id, 'split');

  RETURN jsonb_build_object(
    'sourceOrderId', v_src.id,
    'sourceShortCode', v_src_short,
    'sourceStatus', v_rem_status,
    'sourceOrderTotal', v_rem_total,
    'sourceOrderBalanceDue', v_rem_balance,
    'newOrderId', v_new_id,
    'newShortCode', v_new_short,
    'newStatus', v_new_status,
    'newOrderTotal', v_new_total,
    'newOrderBalanceDue', v_new_balance,
    'movedPieceCount', v_moved_pieces,
    'movedPaymentAmount', v_move,
    'storeCreditAdded', v_excess,
    'revertedFromPacked', v_reverted_from_packed,
    'wasPrinted', COALESCE(v_src.is_printed, false),
    'stage', v_stage,
    'copiedBus', v_copied_bus,
    'copiedHold', v_copied_hold
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.staff_tasks_live_ping()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  uid uuid;
begin
  for uid in
    select distinct u from unnest(
      coalesce(new.assignee_ids, '{}'::uuid[])
      || coalesce(new.sender_ids, '{}'::uuid[])
      || case when tg_op = 'UPDATE' then coalesce(old.assignee_ids, '{}'::uuid[]) else '{}'::uuid[] end
    ) as u
  loop
    begin
      perform realtime.send('{}'::jsonb, 'changed', 'staff-tasks:' || uid::text, false);
    exception when others then
      null; -- a failed ping must never block saving the task; the 3-minute check still runs
    end;
  end loop;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.start_shelf_stock(p_rows jsonb, p_actor text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r jsonb;
  v_old integer;
  v_value integer;
  v_count integer := 0;
begin
  for r in select * from jsonb_array_elements(p_rows) loop
    v_value := (r->>'value')::integer;
    select shelf_stock into v_old from products where id = (r->>'product_id')::uuid for update;
    if not found then
      continue;
    end if;
    update products set shelf_stock = v_value where id = (r->>'product_id')::uuid;
    insert into shelf_stock_movements
      (product_id, qty_change, balance_after, event_type, reason, performed_by_name)
    values
      ((r->>'product_id')::uuid, v_value - coalesce(v_old, 0), v_value, 'start', r->>'reason', p_actor);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;

CREATE OR REPLACE FUNCTION public.sync_order_shelf_picks(p_order_id uuid, p_context text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
  v_delta integer;
  v_balance integer;
  v_status text;
begin
  if p_order_id is null or not shelf_stock_is_live() then
    return;
  end if;

  begin
    -- One sync per order at a time (picker submit and edits fire several triggers).
    perform pg_advisory_xact_lock(hashtextextended('shelf:' || p_order_id::text, 0));
    select status into v_status from orders where id = p_order_id;
    -- Deleted order: we can't tell whether its pieces came back, so leave the shelf alone.
    if v_status is null then
      return;
    end if;

    for r in
      with t as (select product_id, qty from shelf_order_targets(p_order_id)),
           c as (select product_id, picked_qty from shelf_stock_order_picks where order_id = p_order_id)
      select coalesce(t.product_id, c.product_id) as product_id,
             coalesce(t.qty, 0) as target,
             coalesce(c.picked_qty, 0) as current_qty
      from t full join c on c.product_id = t.product_id
    loop
      v_delta := r.target - r.current_qty;  -- > 0: more taken off the shelf
      continue when v_delta = 0;

      update products set shelf_stock = coalesce(shelf_stock, 0) - v_delta
        where id = r.product_id
        returning shelf_stock into v_balance;

      if found then
        insert into shelf_stock_movements
          (product_id, qty_change, balance_after, event_type, order_id, reason, performed_by_name)
        values
          (r.product_id, -v_delta, v_balance,
           case when v_delta > 0 then 'pick' else 'put_back' end,
           p_order_id,
           'Order #' || upper(left(p_order_id::text, 8)) || ' is ' || coalesce(v_status, '?')
             || case when v_delta > 0 then ': ' || v_delta || ' pc(s) picked'
                     else ': ' || (-v_delta) || ' pc(s) back on the shelf' end,
           'System (order sync: ' || coalesce(p_context, '?') || ')');
      end if;

      insert into shelf_stock_order_picks (order_id, product_id, picked_qty, updated_at)
        values (p_order_id, r.product_id, r.target, now())
        on conflict (order_id, product_id)
        do update set picked_qty = excluded.picked_qty, updated_at = now();
    end loop;
  exception when others then
    insert into shelf_stock_errors (order_id, context, message) values (p_order_id, p_context, SQLERRM);
  end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.sync_product_direct_update_to_hub()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_hub_id UUID;
    v_current_pws_total INTEGER;
    v_diff INTEGER;
BEGIN
    -- Prevent recursive trigger invocation
    IF pg_trigger_depth() > 1 THEN
        RETURN NEW;
    END IF;

    SELECT id INTO v_hub_id FROM public.warehouses WHERE is_fulfillment_hub = true LIMIT 1;
    IF v_hub_id IS NULL THEN
        RETURN NEW;
    END IF;

    -- If stock_level changed directly on products
    IF NEW.stock_level IS DISTINCT FROM OLD.stock_level THEN
        SELECT COALESCE(SUM(stock_level), 0) INTO v_current_pws_total
        FROM public.product_warehouse_stock
        WHERE product_id = NEW.id;

        v_diff := COALESCE(NEW.stock_level, 0) - v_current_pws_total;

        IF v_diff <> 0 THEN
            INSERT INTO public.product_warehouse_stock (product_id, warehouse_id, stock_level, shelf_location)
            VALUES (NEW.id, v_hub_id, v_diff, NEW.shelf_location)
            ON CONFLICT (product_id, warehouse_id)
            DO UPDATE SET 
                stock_level = public.product_warehouse_stock.stock_level + v_diff,
                shelf_location = COALESCE(NEW.shelf_location, public.product_warehouse_stock.shelf_location),
                updated_at = now();
        END IF;
    END IF;

    -- If shelf_location changed directly on products
    IF NEW.shelf_location IS DISTINCT FROM OLD.shelf_location THEN
        UPDATE public.product_warehouse_stock
        SET shelf_location = NEW.shelf_location, updated_at = now()
        WHERE product_id = NEW.id AND warehouse_id = v_hub_id;
    END IF;

    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sync_product_warehouse_totals()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_target_product_id UUID;
    v_total_stock INTEGER;
    v_hub_shelf TEXT;
    v_hub_id UUID;
BEGIN
    IF TG_OP = 'DELETE' THEN
        v_target_product_id := OLD.product_id;
    ELSE
        v_target_product_id := NEW.product_id;
    END IF;

    -- Calculate total stock across all warehouses
    SELECT COALESCE(SUM(stock_level), 0)
    INTO v_total_stock
    FROM public.product_warehouse_stock
    WHERE product_id = v_target_product_id;

    -- Get Unit 1 (fulfillment hub) shelf location
    SELECT id INTO v_hub_id FROM public.warehouses WHERE is_fulfillment_hub = true LIMIT 1;
    
    SELECT shelf_location
    INTO v_hub_shelf
    FROM public.product_warehouse_stock
    WHERE product_id = v_target_product_id AND warehouse_id = v_hub_id;

    -- Update products table
    UPDATE public.products
    SET 
        stock_level = v_total_stock,
        shelf_location = COALESCE(v_hub_shelf, shelf_location)
    WHERE id = v_target_product_id;

    RETURN NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.transfer_package_4a_to_3c(p_package_id uuid, p_staff_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pkg public.inbound_packages%ROWTYPE;
  v_u1_id uuid;
  v_u2_id uuid;
  v_items jsonb;
  v_item_count integer := 0;
  v_total_pieces integer := 0;
  v_bag_pieces integer := 0;
  v_transfer_id uuid;
  v_actor text := COALESCE(NULLIF(trim(p_staff_name), ''), 'Inventory Staff');
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_inventory_or_management_jwt() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT * INTO v_pkg FROM public.inbound_packages WHERE id = p_package_id FOR UPDATE;
  IF v_pkg.id IS NULL THEN
    RAISE EXCEPTION 'Package not found';
  END IF;
  IF v_pkg.handoff_status = 'transferred_to_3c' OR v_pkg.stock_transfer_id IS NOT NULL THEN
    RAISE EXCEPTION 'This bag was already transferred to 3C';
  END IF;

  SELECT id INTO v_u1_id FROM public.warehouses WHERE code = 'UNIT1' LIMIT 1;
  SELECT id INTO v_u2_id FROM public.warehouses WHERE code = 'UNIT2' LIMIT 1;
  IF v_u1_id IS NULL OR v_u2_id IS NULL THEN
    RAISE EXCEPTION 'Warehouses 3C / 4A not found';
  END IF;
  IF v_pkg.warehouse_id IS DISTINCT FROM v_u2_id THEN
    RAISE EXCEPTION 'Package is not currently assigned to 4A';
  END IF;

  SELECT
    COALESCE(jsonb_agg(jsonb_build_object('productId', product_id, 'quantity', total_qty)), '[]'::jsonb),
    COUNT(*)::int,
    COALESCE(SUM(total_qty), 0)::int
  INTO v_items, v_item_count, v_total_pieces
  FROM (
    -- Never more than 4A holds: a pick that lowers the shelf below 4A already
    -- moved those pieces to 3C (syncUnit2AfterPick), and moving them again
    -- would push 4A below zero.
    SELECT b.product_id,
           LEAST(b.bag_qty, GREATEST(0, COALESCE(pws.stock_level, 0)))::int AS total_qty
    FROM (
      SELECT ipi.product_id, SUM(ipi.received_qty)::int AS bag_qty
      FROM public.inbound_parcel_items ipi
      JOIN public.inbound_parcels ip ON ip.id = ipi.parcel_id
      WHERE ip.package_id = p_package_id
        AND ipi.received_qty > 0
      GROUP BY ipi.product_id
    ) b
    LEFT JOIN public.product_warehouse_stock pws
      ON pws.product_id = b.product_id AND pws.warehouse_id = v_u2_id
  ) agg
  WHERE agg.total_qty > 0;

  SELECT COALESCE(SUM(ipi.received_qty), 0)::int INTO v_bag_pieces
  FROM public.inbound_parcel_items ipi
  JOIN public.inbound_parcels ip ON ip.id = ipi.parcel_id
  WHERE ip.package_id = p_package_id;

  IF v_total_pieces > 0 THEN
    v_transfer_id := public.execute_stock_transfer(
      v_u2_id,
      v_u1_id,
      v_items,
      'PDD Bag ' || v_pkg.ph_tracking_no || ' (4A -> 3C)',
      v_actor
    );
  END IF;

  UPDATE public.inbound_packages
  SET warehouse_id = v_u1_id,
      handoff_status = 'transferred_to_3c',
      transferred_to_3c_at = now(),
      transferred_to_3c_by_name = v_actor,
      stock_transfer_id = v_transfer_id,
      updated_at = now()
  WHERE id = p_package_id;

  RETURN jsonb_build_object(
    'package_id', p_package_id,
    'transfer_id', v_transfer_id,
    'total_pieces', v_total_pieces,
    'bag_pieces', v_bag_pieces,
    'item_count', v_item_count,
    'warehouse_id', v_u1_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_fn_auto_assign_customer_from_meta()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_meta_name text;
  v_source text;
  v_agent_id uuid;
  v_agent_name text;
BEGIN
  IF NEW.customer_psid IS NULL OR NEW.message_text IS NULL OR NEW.message_text NOT ILIKE '%assigned%' THEN
    RETURN NEW;
  END IF;

  SELECT e.meta_name, e.assign_source
  INTO v_meta_name, v_source
  FROM public.extract_meta_assigned_agent(NEW.message_text) e
  LIMIT 1;

  IF v_meta_name IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT m.agent_id, m.agent_name
  INTO v_agent_id, v_agent_name
  FROM public.meta_agent_aliases m
  WHERE m.meta_name_lower = lower(btrim(v_meta_name))
    AND m.active = true
  LIMIT 1;

  IF v_agent_id IS NULL THEN
    RETURN NEW;
  END IF;

  UPDATE public.customers
  SET assigned_agent_id = v_agent_id,
      assigned_agent_name = v_agent_name,
      assigned_source = v_source,
      assigned_at = COALESCE(NEW.created_at, now())
  WHERE psid = NEW.customer_psid
    AND assigned_agent_id IS NULL;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_fn_auto_assign_new_chat_customer()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_meta_name text;
  v_source text;
  v_agent_id uuid;
  v_agent_name text;
  v_created_at timestamptz;
BEGIN
  IF NEW.psid IS NULL OR NEW.assigned_agent_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT e.meta_name, e.assign_source, cl.created_at
  INTO v_meta_name, v_source, v_created_at
  FROM public.conversation_logs cl
  CROSS JOIN LATERAL public.extract_meta_assigned_agent(cl.message_text) e
  WHERE cl.customer_psid = NEW.psid
    AND cl.message_text ILIKE '%assigned%'
  ORDER BY cl.created_at DESC
  LIMIT 1;

  IF v_meta_name IS NOT NULL THEN
    SELECT m.agent_id, m.agent_name
    INTO v_agent_id, v_agent_name
    FROM public.meta_agent_aliases m
    WHERE m.meta_name_lower = lower(btrim(v_meta_name))
      AND m.active = true
    LIMIT 1;

    IF v_agent_id IS NOT NULL THEN
      NEW.assigned_agent_id := v_agent_id;
      NEW.assigned_agent_name := v_agent_name;
      NEW.assigned_source := v_source;
      NEW.assigned_at := COALESCE(v_created_at, now());
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_order_auto_complete_tasks()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  begin
    update public.staff_tasks
       set status = 'done',
           done_at = now(),
           done_by_name = 'System',
           done_note = 'Auto-completed: order is ' || new.status,
           seen_at = coalesce(seen_at, now()),
           seen_by_name = coalesce(seen_by_name, 'System'),
           owner_read_at = now()
     where order_id = new.id
       and status = 'open'
       and coalesce(kind, '') not in ('put_back', 'owner_cancel_request', 'owner_refund', 'owner_action');
  exception when others then
    begin
      insert into public.shelf_stock_errors (order_id, context, message)
      values (new.id, 'auto_complete_tasks', SQLERRM);
    exception when others then null;
    end;
  end;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.trg_order_cancel_cleanup()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_src record;
  v_new_expected integer;
begin
  begin
    -- 1) Close open non-put-back/non-owner-action tasks and order notes on this order.
    update public.staff_tasks
       set status = 'cancelled',
           cancelled_at = now()
     where order_id = new.id
       and status = 'open'
       and coalesce(kind, '') not in ('put_back', 'owner_cancel_request', 'owner_refund', 'owner_action');

    -- 2) Close open order change alerts.
    update public.order_change_alerts
       set handled_at = now(),
           handled_by = 'System',
           handled_how = 'closed'
     where order_id = new.id
       and handled_at is null;

    -- 3) Resolve open pick skips.
    update public.order_pick_skips
       set resolved_at = now(),
           resolved_by_name = 'System',
           resolution = 'cancelled'
     where order_id = new.id
       and resolved_at is null;

    -- 4) Resolve open order issues.
    update public.order_issues
       set status = 'resolved'
     where order_id = new.id
       and status = 'open';

    -- 5) Reset stale is_packed flags on cancelled order items.
    update public.order_items
       set is_packed = false
     where order_id = new.id
       and is_packed = true;

    -- 6) Clear stale hold text on the cancelled order row.
    if coalesce(new.not_for_shipping_reason, '') <> '' then
      update public.orders
         set not_for_shipping_reason = null
       where id = new.id;
    end if;

    -- 7) Remove bus shipping waiting request if any.
    delete from public.bus_ship_requests
     where order_id = new.id;

    -- 8) Clean up STAFF_DRAFT procurement sources linked to this cancelled order.
    for v_src in
      select s.id as src_id, s.purchase_order_item_id, s.quantity
      from public.procurement_request_sources s
      join public.purchase_order_items poi on poi.id = s.purchase_order_item_id
      join public.purchase_orders po on po.id = poi.po_id
      where s.order_id = new.id
        and po.notes = 'STAFF_DRAFT'
        and po.status = 'pending_receipt'
    loop
      delete from public.procurement_request_sources where id = v_src.src_id;

      update public.purchase_order_items
         set expected_qty = expected_qty - v_src.quantity
       where id = v_src.purchase_order_item_id
       returning expected_qty into v_new_expected;

      if found and coalesce(v_new_expected, 0) <= 0 then
        delete from public.purchase_order_items where id = v_src.purchase_order_item_id;
      end if;
    end loop;

    -- (Pending payments are left for the owners to verify against the GCash statement.)

  exception when others then
    begin
      insert into public.shelf_stock_errors (order_id, context, message)
      values (new.id, 'cancel_cleanup', SQLERRM);
    exception when others then null;
    end;
  end;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.trg_put_back_task()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  v_by text;
  v_lines text;
  v_pieces integer;
  v_ids uuid[];
  v_names text;
  v_where text;
  v_now_ph timestamp := (now() at time zone 'Asia/Manila');
  v_due_ph timestamp;
  v_message text;
begin
  begin
    -- Un-cancelled: the pieces belong to the order again, nothing to put back.
    if old.status = 'Cancelled' and new.status is distinct from 'Cancelled' then
      update staff_tasks set status = 'cancelled', cancelled_at = now()
        where order_id = new.id and kind = 'put_back' and status = 'open';
      return null;
    end if;
    if new.status is distinct from 'Cancelled' then
      return null;
    end if;

    select coalesce(nullif(trim(concat_ws(' ', u.raw_user_meta_data->>'first_name', u.raw_user_meta_data->>'last_name')), ''), u.email)
      into v_by from auth.users u where u.id = auth.uid();

    -- Order history: who cancelled, from which status (skip if a path already logged it).
    if not exists (select 1 from order_logs l where l.order_id = new.id and l.status = 'Cancelled'
                     and l.created_at > now() - interval '2 minutes') then
      insert into order_logs (order_id, status, user_name, snapshot_data)
        values (new.id, 'Cancelled', coalesce(v_by, 'System'), jsonb_build_object('from_status', old.status));
    end if;

    -- The pieces the shelf sync just put back (same transaction = same now()).
    -- Variant names are often already part of the product name ("Ha121 Wok pan - 34cm").
    select string_agg('• ' || m.qty || ' × ' || coalesce(nullif(trim(
             case when coalesce(p.variant_name, '') = '' or p.name ilike '%' || p.variant_name || '%' then p.name
                  else p.name || ' - ' || p.variant_name end), ''), p.sku, 'Item'),
                      E'\n' order by p.name),
           sum(m.qty)
      into v_lines, v_pieces
      from (select product_id, sum(qty_change)::integer as qty
              from shelf_stock_movements
             where order_id = new.id and event_type = 'put_back' and created_at >= now()
             group by product_id) m
      join products p on p.id = m.product_id
     where m.qty > 0;
    if coalesce(v_pieces, 0) <= 0 then
      return null;
    end if;

    select array_agg(distinct u.id) into v_ids
      from put_back_team() t join auth.users u on lower(u.email) = t.email;
    if v_ids is null then
      return null;
    end if;
    -- Keep the team order as written (Jas, Al, Edric).
    select string_agg(label, ', ' order by first_pos) into v_names
      from (select label, min(ord) as first_pos
              from (select label, row_number() over () as ord from put_back_team()) x
             group by label) y;

    v_where := case
      when old.status in ('Packed', 'For Shipping', 'For Pick-up', 'On-Hold')
        then 'Already packed (' || old.status || '): open the box and put the items back on the shelf.'
      else 'Already picked (' || coalesce(old.status, '?') || '): still in the tray / packing area, put it back on the shelf.'
    end;

    -- Due today 6 PM if cancelled before 4 PM, otherwise tomorrow noon (Monday if that's a Sunday).
    if extract(hour from v_now_ph) < 16 and extract(dow from v_now_ph) <> 0 then
      v_due_ph := date_trunc('day', v_now_ph) + interval '18 hours';
    else
      v_due_ph := date_trunc('day', v_now_ph) + interval '1 day 12 hours';
      if extract(dow from v_due_ph) = 0 then
        v_due_ph := v_due_ph + interval '1 day';
      end if;
    end if;

    v_message := 'Put back on the shelf: order cancelled' || coalesce(' by ' || v_by, '') || '. ' || v_where
      || E'\n' || v_lines
      || E'\nOnly one person does it (' || v_names || '): once the pieces are back, tap Done.';
    if length(v_message) > 1000 then
      v_message := left(v_message, 997) || '...';
    end if;

    insert into staff_tasks (message, order_id, assignee_ids, assignee_name, assigned_by_id, assigned_by_name, due_at, kind)
      values (v_message, new.id, v_ids, v_names, null, 'Auto (cancelled order)',
              v_due_ph at time zone 'Asia/Manila', 'put_back')
      on conflict (order_id) where kind = 'put_back' and status = 'open'
      do update set message = excluded.message, due_at = excluded.due_at;
  exception when others then
    -- Never block a cancel because of the task.
    begin
      insert into shelf_stock_errors (order_id, context, message) values (new.id, 'put_back_task', SQLERRM);
    exception when others then null;
    end;
  end;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.trg_shelf_from_movement()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_types text[] := array['restock', 'return', 'assembly', 'used_in_assembly', 'receipt_correction', 'supplier_return'];
  v_new_counts boolean := false;
  v_old_counts boolean := false;
  v_delta integer := 0;
  v_product uuid;
  v_type text;
  v_event text;
begin
  if not shelf_stock_is_live() then
    return null;
  end if;

  if TG_OP in ('INSERT', 'UPDATE') then
    v_new_counts := lower(coalesce(new.movement_type, '')) = any(v_types);
  end if;
  if TG_OP in ('UPDATE', 'DELETE') then
    v_old_counts := lower(coalesce(old.movement_type, '')) = any(v_types);
  end if;

  if TG_OP = 'INSERT' and v_new_counts then
    v_delta := coalesce(new.quantity_change, 0); v_product := new.product_id; v_type := lower(new.movement_type);
  elsif TG_OP = 'UPDATE' and (v_new_counts or v_old_counts) then
    v_delta := (case when v_new_counts then coalesce(new.quantity_change, 0) else 0 end)
             - (case when v_old_counts then coalesce(old.quantity_change, 0) else 0 end);
    v_product := new.product_id; v_type := lower(coalesce(new.movement_type, old.movement_type));
  elsif TG_OP = 'DELETE' and v_old_counts then
    v_delta := -coalesce(old.quantity_change, 0); v_product := old.product_id; v_type := lower(old.movement_type);
  end if;

  if v_delta <> 0 and v_product is not null then
    v_event := case v_type
      when 'restock' then 'receive'
      when 'return' then 'return'
      when 'receipt_correction' then 'correction'
      when 'supplier_return' then 'other'
      else 'other' end;
    perform change_shelf_stock(
      v_product, v_delta, v_event,
      case when TG_OP = 'INSERT' then 'mv:' || new.id::text end,
      null, null,
      left(case when TG_OP = 'DELETE' then 'Stock movement deleted: ' || coalesce(old.reason, '')
                when TG_OP = 'UPDATE' then 'Stock movement edited: ' || coalesce(new.reason, '')
                else coalesce(new.reason, v_type) end, 300),
      'System (stock movement)');
  end if;
  return null;
exception when others then
  begin
    insert into shelf_stock_errors (context, message) values ('trigger inventory_movements', SQLERRM);
  exception when others then null;
  end;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.trg_shelf_sync_order()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if current_setting('app.merging_orders', true) = 'true' then
    return null;
  end if;
  if not shelf_stock_is_live() then
    return null;
  end if;
  if TG_TABLE_NAME = 'orders' then
    perform sync_order_shelf_picks(new.id, 'orders');
  elsif TG_OP = 'INSERT' then
    perform sync_order_shelf_picks(new.order_id, TG_TABLE_NAME);
  elsif TG_OP = 'DELETE' then
    perform sync_order_shelf_picks(old.order_id, TG_TABLE_NAME);
  else
    perform sync_order_shelf_picks(old.order_id, TG_TABLE_NAME);
    if new.order_id is distinct from old.order_id then
      perform sync_order_shelf_picks(new.order_id, TG_TABLE_NAME);
    end if;
  end if;
  return null;
exception when others then
  begin
    insert into shelf_stock_errors (context, message) values ('trigger ' || TG_TABLE_NAME, SQLERRM);
  exception when others then null;
  end;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.unlink_chat_psid_from_customer(p_customer_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_target public.customers%ROWTYPE;
  v_psid text;
  v_merge public.customer_merges%ROWTYPE;
  v_has_merge boolean := false;
  tb public.customers%ROWTYPE;
  sb public.customers%ROWTYPE;
  v_log_ids uuid[];
  v_credit numeric := 0;
  v_legacy numeric := 0;
  v_source_id uuid;
  v_source_name text;
BEGIN
  SELECT * INTO v_target FROM public.customers WHERE id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer account % not found', p_customer_id;
  END IF;
  IF v_target.psid IS NULL OR TRIM(v_target.psid) = '' THEN
    RAISE EXCEPTION 'NOT_LINKED: This account is not connected to a Messenger chat';
  END IF;
  v_psid := v_target.psid;

  SELECT * INTO v_merge FROM public.customer_merges
  WHERE psid = v_psid AND target_customer_id = p_customer_id AND undone_at IS NULL
  ORDER BY created_at DESC LIMIT 1;
  v_has_merge := FOUND;

  SELECT COALESCE(ARRAY_AGG(id), '{}') INTO v_log_ids FROM public.conversation_logs WHERE customer_psid = v_psid;
  UPDATE public.conversation_logs SET customer_psid = NULL WHERE id = ANY(v_log_ids);

  IF v_has_merge AND v_merge.target_before IS NOT NULL THEN
    tb := jsonb_populate_record(NULL::public.customers, v_merge.target_before);
    IF v_merge.source_before IS NOT NULL THEN
      sb := jsonb_populate_record(NULL::public.customers, v_merge.source_before);
    END IF;
    v_credit := COALESCE((v_merge.moved->>'store_credit')::numeric, 0);
    v_legacy := COALESCE((v_merge.moved->>'legacy_spend')::numeric, 0);

    UPDATE public.customers c SET
      psid = NULL,
      full_name = CASE WHEN NULLIF(TRIM(tb.full_name), '') IS NULL AND c.full_name IS NOT DISTINCT FROM sb.full_name THEN tb.full_name ELSE c.full_name END,
      mobile_number = CASE WHEN NULLIF(TRIM(tb.mobile_number), '') IS NULL AND c.mobile_number IS NOT DISTINCT FROM sb.mobile_number THEN tb.mobile_number ELSE c.mobile_number END,
      email = CASE WHEN NULLIF(TRIM(tb.email), '') IS NULL AND c.email IS NOT DISTINCT FROM sb.email THEN tb.email ELSE c.email END,
      facebook_profile_link = CASE WHEN NULLIF(TRIM(tb.facebook_profile_link), '') IS NULL AND c.facebook_profile_link IS NOT DISTINCT FROM sb.facebook_profile_link THEN tb.facebook_profile_link ELSE c.facebook_profile_link END,
      birthday_month = CASE WHEN tb.birthday_month IS NULL AND c.birthday_month IS NOT DISTINCT FROM sb.birthday_month THEN NULL ELSE c.birthday_month END,
      birthday_day = CASE WHEN tb.birthday_month IS NULL AND c.birthday_day IS NOT DISTINCT FROM sb.birthday_day THEN tb.birthday_day ELSE c.birthday_day END,
      stove_type = CASE WHEN tb.stove_type IS NULL AND c.stove_type IS NOT DISTINCT FROM sb.stove_type THEN NULL ELSE c.stove_type END,
      family_size = CASE WHEN tb.family_size IS NULL AND c.family_size IS NOT DISTINCT FROM sb.family_size THEN NULL ELSE c.family_size END,
      specialty_cuisine = CASE WHEN tb.specialty_cuisine IS NULL AND c.specialty_cuisine IS NOT DISTINCT FROM sb.specialty_cuisine THEN NULL ELSE c.specialty_cuisine END,
      preferred_payment = CASE WHEN tb.preferred_payment IS NULL AND c.preferred_payment IS NOT DISTINCT FROM sb.preferred_payment THEN NULL ELSE c.preferred_payment END,
      preferred_honorific = CASE WHEN tb.preferred_honorific IS NULL AND c.preferred_honorific IS NOT DISTINCT FROM sb.preferred_honorific THEN NULL ELSE c.preferred_honorific END,
      location_city = CASE WHEN tb.location_city IS NULL AND c.location_city IS NOT DISTINCT FROM sb.location_city THEN NULL ELSE c.location_city END,
      location_barangay = CASE WHEN tb.location_barangay IS NULL AND c.location_barangay IS NOT DISTINCT FROM sb.location_barangay THEN NULL ELSE c.location_barangay END,
      pain_points = CASE WHEN tb.pain_points IS NULL AND c.pain_points IS NOT DISTINCT FROM sb.pain_points THEN NULL ELSE c.pain_points END,
      ai_summary_notes = CASE
        WHEN tb.ai_summary_notes IS NOT NULL AND sb.ai_summary_notes IS NOT NULL
             AND c.ai_summary_notes = tb.ai_summary_notes || E'\n' || sb.ai_summary_notes THEN tb.ai_summary_notes
        WHEN tb.ai_summary_notes IS NULL AND c.ai_summary_notes IS NOT DISTINCT FROM sb.ai_summary_notes THEN NULL
        ELSE c.ai_summary_notes END,
      address_line = CASE WHEN NULLIF(TRIM(tb.address_line), '') IS NULL AND NULLIF(TRIM(tb.city), '') IS NULL
                          AND c.address_line IS NOT DISTINCT FROM sb.address_line AND c.city IS NOT DISTINCT FROM sb.city
                          THEN tb.address_line ELSE c.address_line END,
      city = CASE WHEN NULLIF(TRIM(tb.address_line), '') IS NULL AND NULLIF(TRIM(tb.city), '') IS NULL
                  AND c.address_line IS NOT DISTINCT FROM sb.address_line AND c.city IS NOT DISTINCT FROM sb.city
                  THEN tb.city ELSE c.city END,
      store_credit = COALESCE(c.store_credit, 0) - v_credit,
      legacy_spend = CASE WHEN c.legacy_spend IS NULL THEN NULL ELSE c.legacy_spend - v_legacy END
    WHERE c.id = p_customer_id
    RETURNING * INTO v_target;
  ELSE
    UPDATE public.customers SET psid = NULL WHERE id = p_customer_id RETURNING * INTO v_target;
  END IF;

  -- Give the chat its own record back
  IF v_has_merge AND v_merge.source_before IS NOT NULL THEN
    v_source_id := sb.id;
    v_source_name := sb.full_name;
    IF sb.mobile_number IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.customers x WHERE x.mobile_number = sb.mobile_number AND x.id <> sb.id) THEN
      sb.mobile_number := NULL;
    END IF;
    sb.psid := v_psid;
    IF EXISTS (SELECT 1 FROM public.customers WHERE id = sb.id) THEN
      UPDATE public.customers
      SET psid = v_psid, full_name = sb.full_name, address_line = sb.address_line,
          store_credit = sb.store_credit, mobile_number = sb.mobile_number
      WHERE id = sb.id;
    ELSE
      INSERT INTO public.customers VALUES (sb.*);
    END IF;

    UPDATE public.orders SET customer_id = sb.id
      WHERE customer_id = p_customer_id AND id IN (SELECT jsonb_array_elements_text(v_merge.moved->'orders')::uuid);
    UPDATE public.store_credit_entries SET customer_id = sb.id
      WHERE customer_id = p_customer_id AND id IN (SELECT jsonb_array_elements_text(v_merge.moved->'store_credit_entries')::uuid);
    UPDATE public.customer_carryovers SET customer_id = sb.id
      WHERE customer_id = p_customer_id AND id IN (SELECT jsonb_array_elements_text(v_merge.moved->'customer_carryovers')::uuid);
    UPDATE public.customer_email_logs SET customer_id = sb.id
      WHERE customer_id = p_customer_id AND id IN (SELECT jsonb_array_elements_text(v_merge.moved->'customer_email_logs')::uuid);
    UPDATE public.bus_shipments SET customer_id = sb.id
      WHERE customer_id = p_customer_id AND id IN (SELECT jsonb_array_elements_text(v_merge.moved->'bus_shipments')::uuid);
    UPDATE public.bus_ship_requests SET customer_id = sb.id
      WHERE customer_id = p_customer_id AND order_id IN (SELECT jsonb_array_elements_text(v_merge.moved->'bus_ship_requests')::uuid);

    IF ABS(v_credit) > 0.009 THEN
      INSERT INTO public.store_credit_entries (customer_id, amount, balance_after, reason, created_by_name)
      VALUES (p_customer_id, 0, v_target.store_credit, 'account_merge_undo', 'Undo merge: credit moved back'),
             (sb.id, 0, sb.store_credit, 'account_merge_undo', 'Undo merge: credit moved back');
    END IF;
  ELSE
    v_source_name := v_target.full_name;
    INSERT INTO public.customers (psid, full_name) VALUES (v_psid, v_target.full_name)
    RETURNING id INTO v_source_id;
  END IF;

  UPDATE public.customers c SET total_lifetime_spend = COALESCE((
    SELECT SUM(o.total_amount) FROM public.orders o
    WHERE o.customer_id = c.id AND COALESCE(o.status, '') NOT IN ('Cancelled', 'Returned')), 0)
  WHERE c.id IN (p_customer_id, v_source_id);

  UPDATE public.conversation_logs
  SET customer_psid = v_psid, customer_name = COALESCE(v_source_name, customer_name)
  WHERE id = ANY(v_log_ids);

  IF v_has_merge THEN
    UPDATE public.customer_merges SET undone_at = now(), undone_by = auth.uid() WHERE id = v_merge.id;
  END IF;

  RETURN jsonb_build_object('customer_id', p_customer_id, 'psid', v_psid, 'chat_customer_id', v_source_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_modified_column()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_payment_terms(payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_order_id uuid := (payload->>'orderId')::uuid;
  v_payment_type text := payload->>'paymentType';
  v_installment_months integer := (payload->>'installmentMonths')::integer;
  v_monthly_payment numeric := (payload->>'monthlyPayment')::numeric;
  v_payment_now numeric := COALESCE((payload->>'paymentNow')::numeric, 0);
  v_payment_date timestamptz := COALESCE((payload->>'paymentDate')::timestamptz, now());
  v_proof_url text := payload->>'proofUrl';
  v_payment_notes text := COALESCE(NULLIF(trim(payload->>'paymentNotes'), ''), 'Payment collected via Edit Payment Terms');

  v_order RECORD;
  v_paid_before numeric;
  v_cash_basis numeric;
  v_total numeric;
  v_amount_paid numeric;
  v_balance numeric;
  v_payment_id uuid;
BEGIN
  IF v_order_id IS NULL OR v_payment_type IS NULL THEN
    RAISE EXCEPTION 'Invalid payment terms payload';
  END IF;
  IF v_payment_type NOT IN ('Full Payment', 'Lay-away', 'Installment', 'COD', 'Pending') THEN
    RAISE EXCEPTION 'Unknown payment type: %', v_payment_type;
  END IF;
  IF v_payment_type = 'Installment' AND (COALESCE(v_installment_months, 0) <= 0 OR COALESCE(v_monthly_payment, 0) <= 0) THEN
    RAISE EXCEPTION 'Installment terms require months and monthly payment';
  END IF;
  IF v_payment_now < 0 THEN
    RAISE EXCEPTION 'Payment amount cannot be negative';
  END IF;

  SELECT * INTO v_order FROM orders WHERE id = v_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', v_order_id;
  END IF;

  v_paid_before := COALESCE(v_order.amount_paid, 0);
  v_cash_basis := COALESCE(v_order.subtotal, 0) - COALESCE(v_order.total_discount, 0)
    + COALESCE(v_order.insurance_fee, 0) + COALESCE(v_order.shipping_fee, 0);

  -- Installment has no interest: the total is the order's price (items - discount +
  -- insurance + shipping); months x monthly is only a guide for what to collect.
  -- (Fixed 2026-11-05: it used to be paid so far + payment now + months x monthly,
  -- which counted money paid before the terms were set twice, e.g. #9BD7150.)
  -- Moving away from installment: also the cash price.
  v_total := COALESCE(v_order.total_amount, 0);
  IF v_payment_type = 'Installment' THEN
    v_total := CASE WHEN v_cash_basis > 0 THEN v_cash_basis
                    ELSE v_paid_before + v_payment_now + (v_monthly_payment * v_installment_months) END;
  ELSIF v_order.payment_method = 'Installment' THEN
    v_total := v_cash_basis;
  END IF;

  v_amount_paid := v_paid_before + v_payment_now;
  v_balance := GREATEST(0, v_total - v_amount_paid);

  UPDATE orders SET
    payment_method = v_payment_type,
    installment_months = CASE WHEN v_payment_type = 'Installment' THEN v_installment_months ELSE NULL END,
    monthly_payment = CASE WHEN v_payment_type = 'Installment' THEN v_monthly_payment ELSE NULL END,
    total_amount = v_total,
    amount_paid = v_amount_paid,
    balance_due = v_balance
  WHERE id = v_order_id;

  -- Log only when proof was uploaded, to avoid duplicate rows across repeated edits.
  IF v_payment_now > 0 AND v_proof_url IS NOT NULL THEN
    INSERT INTO payments (order_id, payment_date, amount, payment_method, proof_url, notes)
    VALUES (v_order_id, v_payment_date, v_payment_now,
      CASE WHEN v_payment_type = 'Full Payment' THEN 'Full Payment' ELSE 'Downpayment' END,
      v_proof_url, v_payment_notes)
    RETURNING id INTO v_payment_id;
  END IF;

  RETURN jsonb_build_object(
    'paymentId', v_payment_id,
    'totalAmount', v_total,
    'balanceDue', v_balance
  );
END;
$function$;

-- 9. Triggers (20)
DROP TRIGGER IF EXISTS "trg_auto_assign_customer_from_meta" ON public."conversation_logs";
CREATE TRIGGER trg_auto_assign_customer_from_meta AFTER INSERT ON conversation_logs FOR EACH ROW EXECUTE FUNCTION trg_fn_auto_assign_customer_from_meta();
DROP TRIGGER IF EXISTS "trg_customer_profile_refresh_chat" ON public."conversation_logs";
CREATE TRIGGER trg_customer_profile_refresh_chat AFTER INSERT ON conversation_logs FOR EACH ROW WHEN (new.sender_type = 'customer'::text AND new.customer_psid IS NOT NULL) EXECUTE FUNCTION mark_customer_profile_refresh_on_chat();
DROP TRIGGER IF EXISTS "trg_index_messenger_chat_phones" ON public."conversation_logs";
CREATE TRIGGER trg_index_messenger_chat_phones AFTER INSERT ON conversation_logs FOR EACH ROW EXECUTE FUNCTION index_messenger_chat_phones_from_log();
DROP TRIGGER IF EXISTS "trg_auto_assign_new_chat_customer" ON public."customers";
CREATE TRIGGER trg_auto_assign_new_chat_customer BEFORE INSERT ON customers FOR EACH ROW EXECUTE FUNCTION trg_fn_auto_assign_new_chat_customer();
DROP TRIGGER IF EXISTS "trg_customer_profile_refresh_psid" ON public."customers";
CREATE TRIGGER trg_customer_profile_refresh_psid AFTER UPDATE OF psid ON customers FOR EACH ROW EXECUTE FUNCTION mark_customer_profile_refresh_on_psid_link();
DROP TRIGGER IF EXISTS "update_food_spots_modtime" ON public."food_spots";
CREATE TRIGGER update_food_spots_modtime BEFORE UPDATE ON food_spots FOR EACH ROW EXECUTE FUNCTION update_modified_column();
DROP TRIGGER IF EXISTS "trg_shelf_from_movements" ON public."inventory_movements";
CREATE TRIGGER trg_shelf_from_movements AFTER INSERT OR DELETE OR UPDATE ON inventory_movements FOR EACH ROW EXECUTE FUNCTION trg_shelf_from_movement();
DROP TRIGGER IF EXISTS "trg_shelf_sync_order_issues" ON public."order_issues";
CREATE TRIGGER trg_shelf_sync_order_issues AFTER INSERT OR DELETE OR UPDATE ON order_issues FOR EACH ROW EXECUTE FUNCTION trg_shelf_sync_order();
DROP TRIGGER IF EXISTS "trg_shelf_sync_order_items" ON public."order_items";
CREATE TRIGGER trg_shelf_sync_order_items AFTER INSERT OR DELETE OR UPDATE ON order_items FOR EACH ROW EXECUTE FUNCTION trg_shelf_sync_order();
DROP TRIGGER IF EXISTS "trg_customer_profile_refresh_order" ON public."orders";
CREATE TRIGGER trg_customer_profile_refresh_order AFTER INSERT OR UPDATE OF status, balance_due, total_amount ON orders FOR EACH ROW EXECUTE FUNCTION mark_customer_profile_refresh_on_order();
DROP TRIGGER IF EXISTS "trg_release_ship_hold" ON public."orders";
CREATE TRIGGER trg_release_ship_hold AFTER UPDATE OF not_for_shipping_reason, status ON orders FOR EACH ROW WHEN (old.not_for_shipping_reason IS DISTINCT FROM new.not_for_shipping_reason OR old.status IS DISTINCT FROM new.status) EXECUTE FUNCTION release_ship_hold_on_order_change();
DROP TRIGGER IF EXISTS "trg_shelf_sync_orders" ON public."orders";
CREATE TRIGGER trg_shelf_sync_orders AFTER UPDATE OF status ON orders FOR EACH ROW WHEN (old.status IS DISTINCT FROM new.status) EXECUTE FUNCTION trg_shelf_sync_order();
DROP TRIGGER IF EXISTS "trg_shelf_sync_orders_put_back" ON public."orders";
CREATE TRIGGER trg_shelf_sync_orders_put_back AFTER UPDATE OF status ON orders FOR EACH ROW WHEN (old.status IS DISTINCT FROM new.status) EXECUTE FUNCTION trg_put_back_task();
DROP TRIGGER IF EXISTS "trg_zz_order_auto_complete_tasks" ON public."orders";
CREATE TRIGGER trg_zz_order_auto_complete_tasks AFTER UPDATE OF status ON orders FOR EACH ROW WHEN (old.status IS DISTINCT FROM new.status AND (new.status = ANY (ARRAY['For Pick-up'::text, 'Shipped'::text, 'Delivered'::text, 'Completed'::text, 'Payment Received (COD)'::text, 'Returned'::text]))) EXECUTE FUNCTION trg_order_auto_complete_tasks();
DROP TRIGGER IF EXISTS "trg_zz_order_cancel_cleanup" ON public."orders";
CREATE TRIGGER trg_zz_order_cancel_cleanup AFTER UPDATE OF status ON orders FOR EACH ROW WHEN (old.status IS DISTINCT FROM new.status AND new.status = 'Cancelled'::text) EXECUTE FUNCTION trg_order_cancel_cleanup();
DROP TRIGGER IF EXISTS "trg_customer_profile_refresh_payment" ON public."payments";
CREATE TRIGGER trg_customer_profile_refresh_payment AFTER INSERT ON payments FOR EACH ROW EXECUTE FUNCTION mark_customer_profile_refresh_on_payment();
DROP TRIGGER IF EXISTS "trg_sync_product_warehouse_totals" ON public."product_warehouse_stock";
CREATE TRIGGER trg_sync_product_warehouse_totals AFTER INSERT OR DELETE OR UPDATE ON product_warehouse_stock FOR EACH ROW EXECUTE FUNCTION sync_product_warehouse_totals();
DROP TRIGGER IF EXISTS "reset_acknowledged_oos_trigger" ON public."products";
CREATE TRIGGER reset_acknowledged_oos_trigger BEFORE UPDATE ON products FOR EACH ROW WHEN (new.stock_level >= 0 AND old.stock_level < 0) EXECUTE FUNCTION reset_acknowledged_oos();
DROP TRIGGER IF EXISTS "trg_sync_product_direct_update" ON public."products";
CREATE TRIGGER trg_sync_product_direct_update AFTER UPDATE OF stock_level, shelf_location ON products FOR EACH ROW EXECUTE FUNCTION sync_product_direct_update_to_hub();
DROP TRIGGER IF EXISTS "staff_tasks_live_ping" ON public."staff_tasks";
CREATE TRIGGER staff_tasks_live_ping AFTER INSERT OR UPDATE ON staff_tasks FOR EACH ROW EXECUTE FUNCTION staff_tasks_live_ping();

-- 10. Row Level Security & Policies
ALTER TABLE public."agent_daily_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."bus_ship_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."bus_shipment_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."bus_shipments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."chat_followups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."chat_handover_watch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."chat_match_dismissals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."chatbot_past_answers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."chatbot_replies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."chatbot_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."chatbot_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."chatbot_topic_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."conversation_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."customer_assignment_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."customer_carryovers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."customer_email_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."customer_merges" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."customer_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."customer_return_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."customer_return_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."customer_returns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."customer_sms_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."customers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."expenses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."gold_standard_knowledge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."inbound_packages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."inbound_parcel_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."inbound_parcels" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."inventory_movements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."irregular_count_reviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."messenger_ad_referrals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."messenger_ai_action_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."messenger_ai_actions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."messenger_ai_feedback_lessons" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."messenger_chat_phones" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."messenger_link_suggestions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."messenger_product_aliases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."messenger_shop_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."meta_agent_aliases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."office_cash_counts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."office_cash_ledger" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."office_cash_turnovers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."order_borrows" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."order_change_alerts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."order_issue_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."order_issues" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."order_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."order_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."order_pick_skips" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."order_priority_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."order_ship_holds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."owner_alerts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."owner_uploads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."pancake_ad_post_cache" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."pancake_post_comments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."payment_discrepancies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."payment_discrepancies_removed" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."pdd_box_scan_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."pdd_dispute_claims" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."pdd_product_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."pdd_sync_price_reviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."pdd_sync_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."pending_faqs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."procurement_issue_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."procurement_issues" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."procurement_receipt_scans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."product_image_embeddings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."product_warehouse_stock" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."products" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."purchase_order_tracking_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."purchase_receipt_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."purchase_receipt_photos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."purchase_receipts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."receipt_line_aliases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."recount_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."recurring_expenses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."shelf_stock_errors" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."shelf_stock_movements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."shelf_stock_order_picks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."shelf_stock_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."sms_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."staff_task_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."staff_tasks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."stock_transfer_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."stock_transfers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."store_credit_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."supplier_flag_answers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."supplier_return_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."supplier_returns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."supplier_stock_flags" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."suppliers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."warehouses" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Agents can manage their own logs" ON public."agent_daily_logs";
CREATE POLICY "Agents can manage their own logs" ON public."agent_daily_logs" AS PERMISSIVE FOR ALL TO "authenticated" USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Management can read all logs" ON public."agent_daily_logs";
CREATE POLICY "Management can read all logs" ON public."agent_daily_logs" AS PERMISSIVE FOR SELECT TO "authenticated" USING ((COALESCE(((auth.jwt() -> 'app_metadata'::text))::text, ''::text) ~* '"(owner|admin)"'::text));
DROP POLICY IF EXISTS "Service role can update logs" ON public."agent_daily_logs";
CREATE POLICY "Service role can update logs" ON public."agent_daily_logs" AS PERMISSIVE FOR UPDATE TO "service_role" USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Enable insert for authenticated users" ON public."audit_logs";
CREATE POLICY "Enable insert for authenticated users" ON public."audit_logs" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (true);
DROP POLICY IF EXISTS "Enable read for authenticated users" ON public."audit_logs";
CREATE POLICY "Enable read for authenticated users" ON public."audit_logs" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
DROP POLICY IF EXISTS "Staff can add chat match dismissals" ON public."chat_match_dismissals";
CREATE POLICY "Staff can add chat match dismissals" ON public."chat_match_dismissals" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (true);
DROP POLICY IF EXISTS "Staff can view chat match dismissals" ON public."chat_match_dismissals";
CREATE POLICY "Staff can view chat match dismissals" ON public."chat_match_dismissals" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
DROP POLICY IF EXISTS "Authenticated staff access chatbot_replies" ON public."chatbot_replies";
CREATE POLICY "Authenticated staff access chatbot_replies" ON public."chatbot_replies" AS PERMISSIVE FOR ALL TO "authenticated" USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Authenticated staff access chatbot_sessions" ON public."chatbot_sessions";
CREATE POLICY "Authenticated staff access chatbot_sessions" ON public."chatbot_sessions" AS PERMISSIVE FOR ALL TO "authenticated" USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Authenticated staff access chatbot_settings" ON public."chatbot_settings";
CREATE POLICY "Authenticated staff access chatbot_settings" ON public."chatbot_settings" AS PERMISSIVE FOR ALL TO "authenticated" USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Authenticated staff access chatbot_topic_rules" ON public."chatbot_topic_rules";
CREATE POLICY "Authenticated staff access chatbot_topic_rules" ON public."chatbot_topic_rules" AS PERMISSIVE FOR ALL TO "authenticated" USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Enable all access for authenticated" ON public."conversation_logs";
CREATE POLICY "Enable all access for authenticated" ON public."conversation_logs" AS PERMISSIVE FOR ALL TO PUBLIC USING (((auth.role() = 'authenticated'::text) OR (auth.role() = 'anon'::text)));
DROP POLICY IF EXISTS "allow_all_conversation_logs" ON public."conversation_logs";
CREATE POLICY "allow_all_conversation_logs" ON public."conversation_logs" AS PERMISSIVE FOR ALL TO PUBLIC USING (true);
DROP POLICY IF EXISTS "anon_select_conversation_logs" ON public."conversation_logs";
CREATE POLICY "anon_select_conversation_logs" ON public."conversation_logs" AS PERMISSIVE FOR SELECT TO "anon", "authenticated" USING (true);
DROP POLICY IF EXISTS "service_role_insert_conversation_logs" ON public."conversation_logs";
CREATE POLICY "service_role_insert_conversation_logs" ON public."conversation_logs" AS PERMISSIVE FOR INSERT TO "service_role" WITH CHECK (true);
DROP POLICY IF EXISTS "Authenticated users can read customer_assignment_logs" ON public."customer_assignment_logs";
CREATE POLICY "Authenticated users can read customer_assignment_logs" ON public."customer_assignment_logs" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
DROP POLICY IF EXISTS "Allow authenticated users to insert customer email logs" ON public."customer_email_logs";
CREATE POLICY "Allow authenticated users to insert customer email logs" ON public."customer_email_logs" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (true);
DROP POLICY IF EXISTS "Allow authenticated users to read customer email logs" ON public."customer_email_logs";
CREATE POLICY "Allow authenticated users to read customer email logs" ON public."customer_email_logs" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
DROP POLICY IF EXISTS "Allow service role full access to customer email logs" ON public."customer_email_logs";
CREATE POLICY "Allow service role full access to customer email logs" ON public."customer_email_logs" AS PERMISSIVE FOR ALL TO "service_role" USING (true);
DROP POLICY IF EXISTS "Staff can view customer merges" ON public."customer_merges";
CREATE POLICY "Staff can view customer merges" ON public."customer_merges" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
DROP POLICY IF EXISTS "Enable ALL for authenticated users only on customers" ON public."customers";
CREATE POLICY "Enable ALL for authenticated users only on customers" ON public."customers" AS PERMISSIVE FOR ALL TO "authenticated" USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Enable all access for authenticated" ON public."customers";
CREATE POLICY "Enable all access for authenticated" ON public."customers" AS PERMISSIVE FOR ALL TO PUBLIC USING (((auth.role() = 'authenticated'::text) OR (auth.role() = 'anon'::text)));
DROP POLICY IF EXISTS "allow_all_customers" ON public."customers";
CREATE POLICY "allow_all_customers" ON public."customers" AS PERMISSIVE FOR ALL TO PUBLIC USING (true);
DROP POLICY IF EXISTS "allow_all_documents" ON public."documents";
CREATE POLICY "allow_all_documents" ON public."documents" AS PERMISSIVE FOR ALL TO PUBLIC USING (true);
DROP POLICY IF EXISTS "Enable all for authenticated users" ON public."expenses";
CREATE POLICY "Enable all for authenticated users" ON public."expenses" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.role() = 'authenticated'::text));
DROP POLICY IF EXISTS "Enable all access for authenticated" ON public."gold_standard_knowledge";
CREATE POLICY "Enable all access for authenticated" ON public."gold_standard_knowledge" AS PERMISSIVE FOR ALL TO PUBLIC USING (((auth.role() = 'authenticated'::text) OR (auth.role() = 'anon'::text)));
DROP POLICY IF EXISTS "allow_all_gold_standard_faq" ON public."gold_standard_knowledge";
CREATE POLICY "allow_all_gold_standard_faq" ON public."gold_standard_knowledge" AS PERMISSIVE FOR ALL TO PUBLIC USING (true);
DROP POLICY IF EXISTS "inbound_packages_mgmt_del" ON public."inbound_packages";
CREATE POLICY "inbound_packages_mgmt_del" ON public."inbound_packages" AS PERMISSIVE FOR DELETE TO "authenticated" USING (is_management_jwt());
DROP POLICY IF EXISTS "inbound_packages_staff_rw" ON public."inbound_packages";
CREATE POLICY "inbound_packages_staff_rw" ON public."inbound_packages" AS PERMISSIVE FOR ALL TO "authenticated" USING (is_inventory_or_management_jwt()) WITH CHECK (is_inventory_or_management_jwt());
DROP POLICY IF EXISTS "inbound_parcel_items_mgmt_del" ON public."inbound_parcel_items";
CREATE POLICY "inbound_parcel_items_mgmt_del" ON public."inbound_parcel_items" AS PERMISSIVE FOR DELETE TO "authenticated" USING (is_management_jwt());
DROP POLICY IF EXISTS "inbound_parcel_items_staff_rw" ON public."inbound_parcel_items";
CREATE POLICY "inbound_parcel_items_staff_rw" ON public."inbound_parcel_items" AS PERMISSIVE FOR ALL TO "authenticated" USING (is_inventory_or_management_jwt()) WITH CHECK (is_inventory_or_management_jwt());
DROP POLICY IF EXISTS "inbound_parcels_mgmt_del" ON public."inbound_parcels";
CREATE POLICY "inbound_parcels_mgmt_del" ON public."inbound_parcels" AS PERMISSIVE FOR DELETE TO "authenticated" USING (is_management_jwt());
DROP POLICY IF EXISTS "inbound_parcels_staff_rw" ON public."inbound_parcels";
CREATE POLICY "inbound_parcels_staff_rw" ON public."inbound_parcels" AS PERMISSIVE FOR ALL TO "authenticated" USING (is_inventory_or_management_jwt()) WITH CHECK (is_inventory_or_management_jwt());
DROP POLICY IF EXISTS "Enable ALL for authenticated users only on inventory_movements" ON public."inventory_movements";
CREATE POLICY "Enable ALL for authenticated users only on inventory_movements" ON public."inventory_movements" AS PERMISSIVE FOR ALL TO "authenticated" USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Staff can view messenger chat phones" ON public."messenger_chat_phones";
CREATE POLICY "Staff can view messenger chat phones" ON public."messenger_chat_phones" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
DROP POLICY IF EXISTS "Staff can update messenger link suggestions" ON public."messenger_link_suggestions";
CREATE POLICY "Staff can update messenger link suggestions" ON public."messenger_link_suggestions" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Staff can view messenger link suggestions" ON public."messenger_link_suggestions";
CREATE POLICY "Staff can view messenger link suggestions" ON public."messenger_link_suggestions" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
DROP POLICY IF EXISTS "Authenticated users can read meta_agent_aliases" ON public."meta_agent_aliases";
CREATE POLICY "Authenticated users can read meta_agent_aliases" ON public."meta_agent_aliases" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
DROP POLICY IF EXISTS "Users can insert notifications" ON public."notifications";
CREATE POLICY "Users can insert notifications" ON public."notifications" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK (true);
DROP POLICY IF EXISTS "Users can update notifications" ON public."notifications";
CREATE POLICY "Users can update notifications" ON public."notifications" AS PERMISSIVE FOR UPDATE TO PUBLIC USING (true);
DROP POLICY IF EXISTS "Users can view their own notifications or all notifications" ON public."notifications";
CREATE POLICY "Users can view their own notifications or all notifications" ON public."notifications" AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);
DROP POLICY IF EXISTS "Allow all insert on order_issue_messages" ON public."order_issue_messages";
CREATE POLICY "Allow all insert on order_issue_messages" ON public."order_issue_messages" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK (true);
DROP POLICY IF EXISTS "Allow all read on order_issue_messages" ON public."order_issue_messages";
CREATE POLICY "Allow all read on order_issue_messages" ON public."order_issue_messages" AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);
DROP POLICY IF EXISTS "Allow all insert on order_issues" ON public."order_issues";
CREATE POLICY "Allow all insert on order_issues" ON public."order_issues" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK (true);
DROP POLICY IF EXISTS "Allow all read on order_issues" ON public."order_issues";
CREATE POLICY "Allow all read on order_issues" ON public."order_issues" AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);
DROP POLICY IF EXISTS "Allow all update on order_issues" ON public."order_issues";
CREATE POLICY "Allow all update on order_issues" ON public."order_issues" AS PERMISSIVE FOR UPDATE TO PUBLIC USING (true);
DROP POLICY IF EXISTS "Enable all access for authenticated" ON public."order_items";
CREATE POLICY "Enable all access for authenticated" ON public."order_items" AS PERMISSIVE FOR ALL TO PUBLIC USING (((auth.role() = 'authenticated'::text) OR (auth.role() = 'anon'::text)));
DROP POLICY IF EXISTS "Enable all for authenticated users" ON public."order_items";
CREATE POLICY "Enable all for authenticated users" ON public."order_items" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.role() = 'authenticated'::text));
DROP POLICY IF EXISTS "Allow all insert on order_logs" ON public."order_logs";
CREATE POLICY "Allow all insert on order_logs" ON public."order_logs" AS PERMISSIVE FOR INSERT TO PUBLIC WITH CHECK (true);
DROP POLICY IF EXISTS "Allow all read on order_logs" ON public."order_logs";
CREATE POLICY "Allow all read on order_logs" ON public."order_logs" AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);
DROP POLICY IF EXISTS "Enable all access for authenticated" ON public."orders";
CREATE POLICY "Enable all access for authenticated" ON public."orders" AS PERMISSIVE FOR ALL TO PUBLIC USING (((auth.role() = 'authenticated'::text) OR (auth.role() = 'anon'::text)));
DROP POLICY IF EXISTS "Enable all for authenticated users" ON public."orders";
CREATE POLICY "Enable all for authenticated users" ON public."orders" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.role() = 'authenticated'::text));
DROP POLICY IF EXISTS "Service role manages alerts" ON public."owner_alerts";
CREATE POLICY "Service role manages alerts" ON public."owner_alerts" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.role() = 'service_role'::text));
DROP POLICY IF EXISTS "Enable all for authenticated users" ON public."payments";
CREATE POLICY "Enable all for authenticated users" ON public."payments" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.role() = 'authenticated'::text));
DROP POLICY IF EXISTS "pdd_dispute_claims_mgmt_only" ON public."pdd_dispute_claims";
CREATE POLICY "pdd_dispute_claims_mgmt_only" ON public."pdd_dispute_claims" AS PERMISSIVE FOR ALL TO "authenticated" USING (is_management_jwt()) WITH CHECK (is_management_jwt());
DROP POLICY IF EXISTS "pdd_product_links_mgmt_all" ON public."pdd_product_links";
CREATE POLICY "pdd_product_links_mgmt_all" ON public."pdd_product_links" AS PERMISSIVE FOR ALL TO "authenticated" USING (is_management_jwt()) WITH CHECK (is_management_jwt());
DROP POLICY IF EXISTS "pdd_sync_price_reviews_mgmt_all" ON public."pdd_sync_price_reviews";
CREATE POLICY "pdd_sync_price_reviews_mgmt_all" ON public."pdd_sync_price_reviews" AS PERMISSIVE FOR ALL TO "authenticated" USING (is_management_jwt()) WITH CHECK (is_management_jwt());
DROP POLICY IF EXISTS "pdd_sync_settings_mgmt_all" ON public."pdd_sync_settings";
CREATE POLICY "pdd_sync_settings_mgmt_all" ON public."pdd_sync_settings" AS PERMISSIVE FOR ALL TO "authenticated" USING (is_management_jwt()) WITH CHECK (is_management_jwt());
DROP POLICY IF EXISTS "allow_all_pending_faqs" ON public."pending_faqs";
CREATE POLICY "allow_all_pending_faqs" ON public."pending_faqs" AS PERMISSIVE FOR ALL TO PUBLIC USING (true);
DROP POLICY IF EXISTS "Allow all on procurement_issue_messages" ON public."procurement_issue_messages";
CREATE POLICY "Allow all on procurement_issue_messages" ON public."procurement_issue_messages" AS PERMISSIVE FOR ALL TO PUBLIC USING (true);
DROP POLICY IF EXISTS "Allow all on procurement_issues" ON public."procurement_issues";
CREATE POLICY "Allow all on procurement_issues" ON public."procurement_issues" AS PERMISSIVE FOR ALL TO PUBLIC USING (true);
DROP POLICY IF EXISTS "Allow anon delete receipt scans" ON public."procurement_receipt_scans";
CREATE POLICY "Allow anon delete receipt scans" ON public."procurement_receipt_scans" AS PERMISSIVE FOR DELETE TO "anon" USING (true);
DROP POLICY IF EXISTS "Allow anon insert receipt scans" ON public."procurement_receipt_scans";
CREATE POLICY "Allow anon insert receipt scans" ON public."procurement_receipt_scans" AS PERMISSIVE FOR INSERT TO "anon" WITH CHECK (true);
DROP POLICY IF EXISTS "Allow anon read receipt scans" ON public."procurement_receipt_scans";
CREATE POLICY "Allow anon read receipt scans" ON public."procurement_receipt_scans" AS PERMISSIVE FOR SELECT TO "anon" USING (true);
DROP POLICY IF EXISTS "Allow anon update receipt scans" ON public."procurement_receipt_scans";
CREATE POLICY "Allow anon update receipt scans" ON public."procurement_receipt_scans" AS PERMISSIVE FOR UPDATE TO "anon" USING (true);
DROP POLICY IF EXISTS "Allow authenticated delete receipt scans" ON public."procurement_receipt_scans";
CREATE POLICY "Allow authenticated delete receipt scans" ON public."procurement_receipt_scans" AS PERMISSIVE FOR DELETE TO "authenticated" USING (true);
DROP POLICY IF EXISTS "Allow authenticated insert receipt scans" ON public."procurement_receipt_scans";
CREATE POLICY "Allow authenticated insert receipt scans" ON public."procurement_receipt_scans" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (true);
DROP POLICY IF EXISTS "Allow authenticated read receipt scans" ON public."procurement_receipt_scans";
CREATE POLICY "Allow authenticated read receipt scans" ON public."procurement_receipt_scans" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
DROP POLICY IF EXISTS "Allow authenticated update receipt scans" ON public."procurement_receipt_scans";
CREATE POLICY "Allow authenticated update receipt scans" ON public."procurement_receipt_scans" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (true);
DROP POLICY IF EXISTS "Authenticated staff can manage product image embeddings" ON public."product_image_embeddings";
CREATE POLICY "Authenticated staff can manage product image embeddings" ON public."product_image_embeddings" AS PERMISSIVE FOR ALL TO "authenticated" USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Allow read stock to authenticated users" ON public."product_warehouse_stock";
CREATE POLICY "Allow read stock to authenticated users" ON public."product_warehouse_stock" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
DROP POLICY IF EXISTS "Allow write stock to authenticated users" ON public."product_warehouse_stock";
CREATE POLICY "Allow write stock to authenticated users" ON public."product_warehouse_stock" AS PERMISSIVE FOR ALL TO "authenticated" USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Enable ALL for authenticated users only on products" ON public."products";
CREATE POLICY "Enable ALL for authenticated users only on products" ON public."products" AS PERMISSIVE FOR ALL TO "authenticated" USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Enable insert for authenticated users only" ON public."products";
CREATE POLICY "Enable insert for authenticated users only" ON public."products" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (true);
DROP POLICY IF EXISTS "Public can read products" ON public."products";
CREATE POLICY "Public can read products" ON public."products" AS PERMISSIVE FOR SELECT TO PUBLIC USING (true);
DROP POLICY IF EXISTS "Service role can manage products" ON public."products";
CREATE POLICY "Service role can manage products" ON public."products" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.role() = 'service_role'::text));
DROP POLICY IF EXISTS "Enable all for authenticated users" ON public."recurring_expenses";
CREATE POLICY "Enable all for authenticated users" ON public."recurring_expenses" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.role() = 'authenticated'::text));
DROP POLICY IF EXISTS "Allow read transfer items to authenticated" ON public."stock_transfer_items";
CREATE POLICY "Allow read transfer items to authenticated" ON public."stock_transfer_items" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
DROP POLICY IF EXISTS "Allow write transfer items to authenticated" ON public."stock_transfer_items";
CREATE POLICY "Allow write transfer items to authenticated" ON public."stock_transfer_items" AS PERMISSIVE FOR ALL TO "authenticated" USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Allow read transfers to authenticated" ON public."stock_transfers";
CREATE POLICY "Allow read transfers to authenticated" ON public."stock_transfers" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
DROP POLICY IF EXISTS "Allow write transfers to authenticated" ON public."stock_transfers";
CREATE POLICY "Allow write transfers to authenticated" ON public."stock_transfers" AS PERMISSIVE FOR ALL TO "authenticated" USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "Staff can view store credit entries" ON public."store_credit_entries";
CREATE POLICY "Staff can view store credit entries" ON public."store_credit_entries" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
DROP POLICY IF EXISTS "Enable all for authenticated users" ON public."suppliers";
CREATE POLICY "Enable all for authenticated users" ON public."suppliers" AS PERMISSIVE FOR ALL TO PUBLIC USING ((auth.role() = 'authenticated'::text));
DROP POLICY IF EXISTS "Allow read access to authenticated users" ON public."warehouses";
CREATE POLICY "Allow read access to authenticated users" ON public."warehouses" AS PERMISSIVE FOR SELECT TO "authenticated" USING (true);
DROP POLICY IF EXISTS "Allow write access to authenticated users" ON public."warehouses";
CREATE POLICY "Allow write access to authenticated users" ON public."warehouses" AS PERMISSIVE FOR ALL TO "authenticated" USING (true) WITH CHECK (true);

-- 11. Security Grants (matches 2026-11-01_lock_public_access.sql)
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated, service_role;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM public, anon;
GRANT SELECT ON public.categories, public.regions, public.provinces, public.cities, public.barangays TO anon;
GRANT SELECT (id, name, category, description, sku, stock_level, images, selling_price, parent_id, variant_name, installment_price, is_on_sale, sale_price, ads_price, live_price, is_induction_ready) ON public.products TO anon;

-- 12. Storage Buckets (9)
INSERT INTO storage.buckets (id, name, public) VALUES ('admin-dashboard', 'admin-dashboard', true) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public) VALUES ('agent-proofs', 'agent-proofs', true) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public) VALUES ('bus-receipts', 'bus-receipts', true) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public) VALUES ('customer-returns', 'customer-returns', true) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public) VALUES ('products', 'products', true) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public) VALUES ('proof_of_payment', 'proof_of_payment', true) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public) VALUES ('purchase-receipts', 'purchase-receipts', false) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public) VALUES ('staff-tasks', 'staff-tasks', true) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public) VALUES ('unboxing-proofs', 'unboxing-proofs', false) ON CONFLICT (id) DO NOTHING;
