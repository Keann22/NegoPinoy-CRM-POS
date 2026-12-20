import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { syncRecentConversations, backfillConversations, digConversationUntilMatch, autoLinkChatCustomerIfExactMatch, fillMissingCustomerDetails, extractPhMobiles } from "./sync.ts";
import { handleFeedChanges, syncMetaPostComments, replyMetaComment, privateReplyMetaComment, setMetaCommentHidden } from "./comments.ts";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
);

const GEMINI_API_KEY = () => Deno.env.get("GEMINI_API_KEY")!;
const PAGE_TOKEN = () => Deno.env.get("META_PAGE_ACCESS_TOKEN")!;
const VERIFY_TOKEN = () => Deno.env.get("META_VERIFY_TOKEN")!;
const OWNER_PSID = () => Deno.env.get("OWNER_PSID") ?? "";
const APP_SECRET = () => Deno.env.get("META_APP_SECRET") ?? "";

let cachedCronConfig: { baseUrl: string; cronSecret: string; expiresAt: number } | null = null;
let warnedMissingCronConfig = false;

async function getCronTriggerConfig(): Promise<{ baseUrl: string; cronSecret: string } | null> {
  const envUrl = Deno.env.get("CRM_APP_URL")?.trim() ?? "";
  const envSecret = Deno.env.get("CRON_SECRET")?.trim() ?? "";
  if (envUrl && envSecret) {
    return { baseUrl: envUrl, cronSecret: envSecret };
  }
  const now = Date.now();
  if (cachedCronConfig && cachedCronConfig.expiresAt > now) {
    return { baseUrl: cachedCronConfig.baseUrl, cronSecret: cachedCronConfig.cronSecret };
  }
  try {
    const { data, error } = await supabase.rpc("get_cron_trigger_config");
    if (error) {
      console.warn("get_cron_trigger_config RPC error:", error.message);
      return null;
    }
    const row = Array.isArray(data) ? data[0] : data;
    const baseUrl = String(envUrl || row?.base_url || "").trim();
    const cronSecret = String(envSecret || row?.cron_secret || "").trim();
    if (!baseUrl || !cronSecret) return null;
    cachedCronConfig = { baseUrl, cronSecret, expiresAt: now + 5 * 60_000 };
    return { baseUrl, cronSecret };
  } catch (err) {
    console.warn("getCronTriggerConfig failed:", err);
    return null;
  }
}

async function triggerVercelChatbotScan(
  psid: string,
  messageId: string | null,
  createdAt: string
): Promise<void> {
  const cfg = await getCronTriggerConfig();
  if (!cfg) {
    if (!warnedMissingCronConfig) {
      warnedMissingCronConfig = true;
      console.warn("Cron trigger config missing (app_base_url / cron_secret); skipping Vercel ping.");
    }
    return;
  }
  try {
    const endpoint = `${cfg.baseUrl.replace(/\/+$/, "")}/api/cron/chatbot-scan`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${cfg.cronSecret}`,
      },
      body: JSON.stringify({ psid, messageId, createdAt, source: "meta_webhook" }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.warn(`Vercel chatbot-scan trigger returned ${res.status}: ${body.slice(0, 200)}`);
    } else {
      await res.body?.cancel().catch(() => undefined);
    }
  } catch (err) {
    console.warn(`Vercel chatbot-scan trigger failed for PSID ${psid}:`, err);
  }
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

// Facebook signs every webhook POST with the app secret (X-Hub-Signature-256).
// Without this check anyone could post fake messages here, and this function writes to
// the database with the service-role key. Added 2026-11-01. Until the META_APP_SECRET
// secret is set, messages are accepted as before (with a warning in the logs).
async function hasValidSignature(rawBody: Uint8Array, header: string | null): Promise<boolean> {
  const secret = APP_SECRET();
  if (!secret) {
    console.warn("META_APP_SECRET is not set: webhook signature NOT checked.");
    return true;
  }
  if (!header || !header.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, rawBody));
  const expected = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  const given = header.slice("sha256=".length).toLowerCase();
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const url = new URL(req.url);

  if (req.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    if (mode === "subscribe" && token === VERIFY_TOKEN()) {
      console.log("Webhook verified successfully!");
      return new Response(challenge!, { status: 200 });
    }
    return new Response("Forbidden", { status: 403 });
  }

  if (req.method === "POST") {
    try {
      const rawBody = new Uint8Array(await req.arrayBuffer());
      const bodyText = new TextDecoder().decode(rawBody);
      const body = JSON.parse(bodyText);

      // --- 1. CRM ACTIONS (send_reply / send_image / sync_messages / backfill_conversations / comments) ---
      if (
        body.action === "send_reply" ||
        body.action === "send_image" ||
        body.action === "sync_messages" ||
        body.action === "backfill_conversations" ||
        body.action === "dig_until_match" ||
        body.action === "comments_check" ||
        body.action === "sync_comments" ||
        body.action === "reply_comment" ||
        body.action === "private_reply_comment" ||
        body.action === "hide_comment"
      ) {
        // Require a valid logged-in staff JWT or service role key
        const authHeader = req.headers.get("Authorization");
        if (!authHeader) {
          return new Response(JSON.stringify({ error: "Missing authorization header" }), {
            status: 401,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        const token = authHeader.replace(/^Bearer\s+/i, "").trim();
        const serviceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
        let authorized = Boolean(serviceKey && token === serviceKey);
        if (!authorized && token) {
          const { data: userData, error: authErr } = await supabase.auth.getUser(token);
          if (!authErr && userData?.user) {
            authorized = true;
          } else {
            // Legacy JWT service_role keys differ from rotated/sb_secret_ env keys; verify cryptographically via GoTrue admin endpoint.
            const supabaseUrl = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
            if (supabaseUrl) {
              const adminCheck = await fetch(`${supabaseUrl}/auth/v1/admin/users?per_page=1&page=1`, {
                headers: { apikey: token, Authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(5_000),
              }).catch(() => null);
              if (adminCheck?.ok) {
                await adminCheck.body?.cancel().catch(() => {});
                authorized = true;
              }
            }
          }
        }
        if (!authorized) {
          return new Response(JSON.stringify({ error: "Unauthorized user" }), {
            status: 401,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const pageToken = PAGE_TOKEN();
        if (!pageToken) {
          return new Response(JSON.stringify({ error: "META_PAGE_ACCESS_TOKEN not configured" }), {
            status: 500,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        if (body.action === "comments_check") {
          const result = await checkCommentAccess(pageToken);
          return new Response(JSON.stringify(result), {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        if (body.action === "sync_comments") {
          const result = await syncMetaPostComments(supabase, pageToken, {
            postLimit: body.postLimit,
            commentLimit: body.commentLimit,
            maxAgeHours: body.maxAgeHours,
          });
          return new Response(JSON.stringify(result), {
            status: result.ok ? 200 : 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        if (body.action === "reply_comment") {
          if (!body.commentId || !String(body.text || "").trim()) {
            return new Response(JSON.stringify({ ok: false, error: "Missing commentId or text" }), {
              status: 400,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
          }
          const result = await replyMetaComment(pageToken, String(body.commentId), String(body.text));
          return new Response(JSON.stringify(result), {
            status: result.ok ? 200 : 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        if (body.action === "private_reply_comment") {
          if (!body.commentId || !String(body.text || "").trim()) {
            return new Response(JSON.stringify({ ok: false, error: "Missing commentId or text" }), {
              status: 400,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
          }
          const result = await privateReplyMetaComment(pageToken, String(body.commentId), String(body.text));
          return new Response(JSON.stringify(result), {
            status: result.ok ? 200 : 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        if (body.action === "hide_comment") {
          if (!body.commentId) {
            return new Response(JSON.stringify({ ok: false, error: "Missing commentId" }), {
              status: 400,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
          }
          const result = await setMetaCommentHidden(pageToken, String(body.commentId), Boolean(body.isHidden));
          return new Response(JSON.stringify(result), {
            status: result.ok ? 200 : 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        if (body.action === "backfill_conversations") {
          try {
            const result = await backfillConversations(supabase, pageToken, {
              nextUrl: body.nextUrl,
              convLimit: body.convLimit,
              msgLimit: body.msgLimit,
              maxPages: body.maxPages,
              minDate: body.minDate,
              maxDate: body.maxDate,
              paginateMessages: body.paginateMessages,
              fastSkip: body.fastSkip,
            });
            return new Response(JSON.stringify({ success: true, ...result }), {
              status: 200,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
          } catch (bfErr) {
            const message = bfErr instanceof Error ? bfErr.message : String(bfErr);
            console.error("backfill_conversations failed:", message);
            return new Response(JSON.stringify({ success: false, error: message }), {
              status: 502,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
          }
        }

        if (body.action === "dig_until_match") {
          if (!body.psid) {
            return new Response(JSON.stringify({ success: false, error: "Missing psid" }), {
              status: 400,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
          }
          try {
            const digResult = await digConversationUntilMatch(supabase, pageToken, body.psid, body.maxPages ?? 10);
            return new Response(JSON.stringify({ success: true, ...digResult }), {
              status: 200,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
          } catch (digErr) {
            const message = digErr instanceof Error ? digErr.message : String(digErr);
            return new Response(JSON.stringify({ success: false, error: message }), {
              status: 502,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
          }
        }

        if (body.action === "sync_messages") {
          try {
            const convLimit = typeof body.convLimit === "number" && Number.isFinite(body.convLimit)
              ? body.convLimit
              : undefined;
            const syncResult = await syncRecentConversations(supabase, pageToken, body.psid, convLimit);
            return new Response(JSON.stringify({ success: true, ...syncResult }), {
              status: 200,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
          } catch (syncErr) {
            // Return the real reason (with CORS headers) instead of a bare 400 the browser can't read
            const message = syncErr instanceof Error ? syncErr.message : String(syncErr);
            console.error("sync_messages failed:", message);
            return new Response(JSON.stringify({ success: false, error: message }), {
              status: 502,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
          }
        }

        if (body.action === "send_image") {
          const { psid, imageUrl, isAutomated } = body;
          if (!psid || !String(imageUrl || "").trim()) {
            return new Response(JSON.stringify({ error: "Missing psid or imageUrl" }), {
              status: 400,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
          }
          const graphUrl = `https://graph.facebook.com/v19.0/me/messages?access_token=${encodeURIComponent(pageToken)}`;
          const imageMessage = {
            attachment: {
              type: "image",
              payload: { url: String(imageUrl).trim(), is_reusable: true },
            },
          };
          let fbRes = await fetch(graphUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              recipient: { id: psid },
              messaging_type: "RESPONSE",
              message: imageMessage,
            }),
          });
          let fbData = await fbRes.json();

          if ((!fbRes.ok || fbData.error) && isAutomated !== true) {
            console.log("Retrying send_image with HUMAN_AGENT tag after RESPONSE error:", fbData.error?.message);
            fbRes = await fetch(graphUrl, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                recipient: { id: psid },
                messaging_type: "MESSAGE_TAG",
                tag: "HUMAN_AGENT",
                message: imageMessage,
              }),
            });
            fbData = await fbRes.json();
          }

          if (!fbRes.ok || fbData.error) {
            console.error("Facebook Send Image API error:", fbData);
            return new Response(
              JSON.stringify({
                error: fbData.error?.message || "Failed to send image via Facebook Graph API",
                fbError: fbData.error,
              }),
              {
                status: 400,
                headers: { ...corsHeaders, "Content-Type": "application/json" },
              }
            );
          }

          return new Response(JSON.stringify({ success: true, fbData }), {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const { psid, text, isAutomated } = body;
        if (!psid || !text?.trim()) {
          return new Response(JSON.stringify({ error: "Missing psid or text" }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const graphUrl = `https://graph.facebook.com/v19.0/me/messages?access_token=${encodeURIComponent(pageToken)}`;
        let fbRes = await fetch(graphUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            recipient: { id: psid },
            messaging_type: "RESPONSE",
            message: { text: text.trim() },
          }),
        });
        let fbData = await fbRes.json();

        // If Meta Business Suite AI Agent owns the thread (code 10 / subcode 2018300), send with HUMAN_AGENT tag
        // only for manual staff replies; Meta forbids HUMAN_AGENT on automated bot messages.
        if ((!fbRes.ok || fbData.error) && isAutomated !== true) {
          console.log("Retrying send_reply with HUMAN_AGENT tag after RESPONSE error:", fbData.error?.message);
          fbRes = await fetch(graphUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              recipient: { id: psid },
              messaging_type: "MESSAGE_TAG",
              tag: "HUMAN_AGENT",
              message: { text: text.trim() },
            }),
          });
          fbData = await fbRes.json();
        }

        if (!fbRes.ok || fbData.error) {
          console.error("Facebook Send API error:", fbData);
          return new Response(
            JSON.stringify({
              error: fbData.error?.message || "Failed to send via Facebook Graph API",
              fbError: fbData.error,
            }),
            {
              status: 400,
              headers: { ...corsHeaders, "Content-Type": "application/json" },
            }
          );
        }

        return new Response(JSON.stringify({ success: true, fbData }), {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // --- 2. INCOMING FACEBOOK WEBHOOK ---
      // Read the exact bytes Facebook signed, check the signature, then process.
      if (!(await hasValidSignature(rawBody, req.headers.get("x-hub-signature-256")))) {
        console.warn("Rejected webhook POST with a missing or wrong signature.");
        return new Response("Forbidden", { status: 403 });
      }
      console.log("Incoming Webhook Payload:", JSON.stringify(body, null, 2));
      
      if (body.object !== "page") {
        return new Response("Not a page event", { status: 400 });
      }
      
      // Process payload and ensure runtime execution errors are caught and logged
      EdgeRuntime.waitUntil(processWebhookBody(body).catch(err => {
        console.error("Fatal error in processWebhookBody:", err);
      }));
      
      return new Response("EVENT_RECEIVED", { status: 200 });
    } catch (err) {
      console.error("Error parsing webhook POST body:", err);
      return new Response("Bad Request", { status: 400, headers: corsHeaders });
    }
  }

  return new Response("Method Not Allowed", { status: 405 });
});

async function processWebhookBody(body: any) {
  const entries = body.entry ?? [];
  let totalMessagingEvents = 0;
  const triggeredPsids = new Map<string, { messageId: string | null; createdAt: string }>();

  for (const entry of entries) {
    if (Array.isArray(entry.changes) && entry.changes.length > 0) {
      try {
        await handleFeedChanges(supabase, PAGE_TOKEN(), entry.changes);
      } catch (feedErr) {
        console.error("Feed changes handling error:", feedErr);
      }
    }

    const events = [
      ...(entry.messaging ?? []),
      ...(entry.standby ?? [])
    ];
    totalMessagingEvents += events.length;
    
    console.log(`Processing entry ${entry.id}, found ${events.length} messaging/standby events.`);
    
    for (const event of events) {
      // Which ad / m.me link brought the customer (saved before anything else; never blocks).
      try {
        await saveAdReferral(event);
      } catch (refErr) {
        console.error("Ad referral save warning:", refErr);
      }

      if (!event.message) {
        console.log("Skipping non-message event.");
        continue;
      }
      
      let text = event.message.text;
      let imageUrl: string | null = null;
      if (event.message.attachments?.length > 0) {
        const att = event.message.attachments[0];
        const attUrl = typeof att.payload?.url === "string" ? att.payload.url : null;
        const isSticker =
          Boolean(event.message.sticker_id || att.payload?.sticker_id) ||
          Boolean(attUrl && /\/t39\.1997-6\//.test(attUrl));
        if (att.type === "image" && attUrl && !isSticker) {
          imageUrl = attUrl;
        }
        if (!text) {
          text = isSticker
            ? "[Sent a sticker]"
            : att.type === "image"
              ? "[Sent a photo]"
              : `[Sent an attachment: ${att.type}]`;
        }
      }
      if (!text && event.message.admin_text) {
        text = `[System] ${event.message.admin_text}`;
      }
      
      if (!text) {
        console.log("Skipping event with no text/attachment content.");
        continue;
      }
      
      const isEcho = event.message.is_echo === true;
      // If echo, the sender is the Page and the recipient is the customer
      const psid: string = isEcho ? event.recipient?.id : event.sender?.id;
      if (!psid) {
        console.log("Could not resolve customer PSID from event.");
        continue;
      }
      
      const senderName: string | null = isEcho ? null : (event.sender?.name ?? null);
      const fbMid: string | null =
        typeof event.message.mid === "string" && event.message.mid.trim()
          ? event.message.mid.trim()
          : null;

      try {
        console.log(`Handling message for PSID: ${psid}, isEcho: ${isEcho}, text: "${text}"`);
        const msgRes = await handleMessage(psid, text, senderName, isEcho, imageUrl, fbMid);
        if (msgRes.shouldTrigger) {
          triggeredPsids.set(psid, {
            messageId: isEcho ? null : fbMid,
            createdAt: msgRes.createdAt ?? new Date().toISOString(),
          });
        }
        console.log(`Successfully processed message for PSID: ${psid}`);
      } catch (err) {
        console.error(`handleMessage execution error for PSID ${psid}:`, err);
      }
    }
  }

  // Trigger Vercel real-time chatbot/Copilot scan immediately before Graph API sync pagination
  if (triggeredPsids.size > 0) {
    await Promise.allSettled(
      Array.from(triggeredPsids.entries()).map(([psid, info]) =>
        triggerVercelChatbotScan(psid, info.messageId, info.createdAt)
      )
    );
  }

  // Also sync recent conversations from Graph API whenever messaging webhook fires (skip for feed-only webhooks)
  if (totalMessagingEvents > 0) {
    try {
      const syncRes = await syncRecentConversations(supabase, PAGE_TOKEN());
      const syncedToTrigger = (syncRes.insertedCustomerEvents ?? [])
        .filter((ev) => !triggeredPsids.has(ev.psid))
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .slice(0, 4);
      if (syncedToTrigger.length > 0) {
        await Promise.allSettled(
          syncedToTrigger.map((ev) => triggerVercelChatbotScan(ev.psid, ev.messageId, ev.createdAt))
        );
      }
    } catch (syncErr) {
      console.error("Background conversation sync warning:", syncErr);
    }
  }
}

/**
 * Meta attaches `referral` when a customer comes from a Click-to-Messenger ad or an m.me
 * link: on the first message, on the Get Started postback, or as its own messaging_referral
 * event (existing threads). Saved to messenger_ad_referrals so the chatbot knows which
 * product "Hm po" is about (2026-12-01). Echoes (our own messages) never carry one.
 */
async function saveAdReferral(event: any) {
  const referral = event.referral ?? event.message?.referral ?? event.postback?.referral ?? null;
  if (!referral || event.message?.is_echo === true) return;
  const psid: string | undefined = event.sender?.id;
  if (!psid) return;
  const ctx = referral.ads_context_data ?? {};
  const kind = event.message ? "message" : event.postback ? "postback" : "referral";
  await supabase.from("messenger_ad_referrals").insert({
    customer_psid: psid,
    event_kind: kind,
    source: referral.source ?? null,
    referral_type: referral.type ?? null,
    ref: referral.ref ?? null,
    ad_id: referral.ad_id ?? null,
    ad_title: ctx.ad_title ?? null,
    photo_url: ctx.photo_url ?? null,
    video_url: ctx.video_url ?? null,
    post_id: ctx.post_id ?? null,
    ads_product_id: ctx.product_id ?? referral.product?.id ?? null,
    raw: referral,
  }).throwOnError();
  console.log(`Saved ${kind} referral for PSID ${psid} (source ${referral.source ?? "?"}, ad ${referral.ad_id ?? "-"}).`);
}

/**
 * Can the page token read post comments, and who wrote them? (Diagnostic for the
 * comments-in-Live-Chat feature.) Returns the token's permissions, the page's webhook
 * fields, and a few recent comments with whether the commenter is a known Messenger PSID.
 */
async function checkCommentAccess(pageToken: string) {
  const g = async (path: string) => {
    const sep = path.includes("?") ? "&" : "?";
    const r = await fetch(`https://graph.facebook.com/v19.0/${path}${sep}access_token=${encodeURIComponent(pageToken)}`);
    return await r.json();
  };
  const debug = await g(`debug_token?input_token=${encodeURIComponent(pageToken)}`);
  const subscribed = await g(`me/subscribed_apps`);
  const posts = await g(`me/posts?limit=5&fields=id,created_time,message,comments.limit(5).summary(true){id,from,message,created_time}`);
  const fromIds: string[] = [];
  for (const p of posts?.data ?? []) {
    for (const c of p.comments?.data ?? []) if (c.from?.id) fromIds.push(c.from.id);
  }
  let knownPsids: string[] = [];
  if (fromIds.length) {
    const { data } = await supabase.from("customers").select("psid").in("psid", fromIds);
    knownPsids = (data ?? []).map((r: any) => r.psid);
  }
  return {
    scopes: debug?.data?.scopes ?? null,
    token_type: debug?.data?.type ?? null,
    debug_error: debug?.error?.message ?? null,
    subscribed_fields: subscribed?.data?.map((a: any) => ({ name: a.name, fields: a.subscribed_fields })) ?? subscribed?.error?.message,
    posts_error: posts?.error?.message ?? null,
    posts: (posts?.data ?? []).map((p: any) => ({
      id: p.id,
      created_time: p.created_time,
      message: (p.message ?? "").slice(0, 60),
      comment_total: p.comments?.summary?.total_count ?? null,
      comments: (p.comments?.data ?? []).map((c: any) => ({
        has_from: !!c.from,
        from_name: c.from?.name ?? null,
        from_is_known_psid: c.from?.id ? knownPsids.includes(c.from.id) : null,
        message: (c.message ?? "").slice(0, 60),
      })),
    })),
  };
}

/**
 * Fetches the user's Facebook name via the Graph API.
 */
async function fetchFacebookName(psid: string): Promise<string | null> {
  try {
    const pageToken = PAGE_TOKEN();
    if (!pageToken) return null;
    
    const res = await fetch(
      `https://graph.facebook.com/v19.0/${psid}?fields=name&access_token=${pageToken}`
    );
    const data = await res.json();
    if (!data.error && data.name) return data.name;

    const res2 = await fetch(
      `https://graph.facebook.com/v19.0/me/conversations?user_id=${psid}&fields=participants&access_token=${pageToken}`
    );
    const data2 = await res2.json();
    if (!data2.error && data2.data?.[0]?.participants?.data) {
      const participant = data2.data[0].participants.data.find((p: any) => p.id === psid);
      if (participant?.name) return participant.name;
    }

    return null;
  } catch (err) {
    console.error("fetchFacebookName error:", err);
    return null;
  }
}

async function handleMessage(
  psid: string,
  messageText: string,
  senderName: string | null,
  isEcho: boolean = false,
  imageUrl: string | null = null,
  fbMid: string | null = null
): Promise<{ shouldTrigger: boolean; createdAt: string | null }> {
  const noTrigger = { shouldTrigger: false, createdAt: null };
  if (fbMid) {
    const { data: existingMid } = await supabase
      .from("conversation_logs")
      .select("id")
      .eq("metadata->>fb_mid", fbMid)
      .limit(1);
    if (existingMid && existingMid.length > 0) {
      console.log(`Skipping duplicate fb_mid=${fbMid} for PSID ${psid}.`);
      return noTrigger;
    }
  }

  // 1. ALWAYS ensure the customer record exists first to satisfy foreign key constraints!
  const { data: existingCust, error: fetchErr } = await supabase
    .from("customers")
    .select("*")
    .eq("psid", psid)
    .maybeSingle();

  if (fetchErr) {
    console.error("Error fetching existing customer:", fetchErr);
  }

  // Resolve the best available customer name
  let customerName: string | null = existingCust?.full_name ?? null;
  if (!customerName) {
    if (senderName) {
      customerName = senderName;
    } else {
      customerName = await fetchFacebookName(psid);
    }
  }

  // Upsert the customer record immediately so that fk_conversation_logs_customer is guaranteed to pass
  const upsertPayload: Record<string, any> = { psid };
  if (customerName) upsertPayload.full_name = customerName;
  if (existingCust) {
    upsertPayload.suki_tier = existingCust.suki_tier ?? "Newbie";
    upsertPayload.total_lifetime_spend = existingCust.total_lifetime_spend ?? 0;
  }

  console.log(`Upserting customer record for PSID ${psid}...`);
  await supabase
    .from("customers")
    .upsert(upsertPayload, { onConflict: "psid", ignoreDuplicates: false })
    .throwOnError();

  await autoLinkChatCustomerIfExactMatch(supabase, psid, customerName, existingCust?.mobile_number ?? null);

  // --- ADMIN/AGENT REPLIES ---
  if (isEcho) {
    // Dedup check: if an agent/bot already inserted this reply from CRM or Pancake within ±45s, skip duplicate
    const echoCutoff = new Date(Date.now() - 45000).toISOString();
    const { data: recentReply } = await supabase
      .from("conversation_logs")
      .select("id, metadata")
      .eq("customer_psid", psid)
      .eq("sender_type", "agent")
      .eq("message_text", messageText)
      .gte("created_at", echoCutoff)
      .limit(5);

    const hasNonFailedOtherSource = (recentReply ?? []).some(
      (row: any) => row.metadata?.delivery !== "failed" && row.metadata?.source !== "meta_webhook"
    );
    if (hasNonFailedOtherSource) {
      console.log(`Skipping duplicate echo for CRM-sent reply to PSID ${psid}.`);
      return noTrigger;
    }

    console.log(`Logging Admin/Agent reply to conversation_logs for PSID ${psid}...`);
    const echoMetadata: Record<string, unknown> = {
      source: "meta_webhook",
      ...(fbMid ? { fb_mid: fbMid } : {}),
      ...(imageUrl ? { image_url: imageUrl } : {}),
    };
    const { data: echoInserted, error: echoInsErr } = await supabase
      .from("conversation_logs")
      .insert([
        {
          customer_psid: psid,
          customer_name: customerName ?? existingCust?.full_name ?? null,
          message_text: messageText,
          sender_type: "agent",
          metadata: echoMetadata,
        },
      ])
      .select("created_at")
      .single();
    if (echoInsErr) {
      if (echoInsErr.code === "23505") return noTrigger;
      throw echoInsErr;
    }
    const isMetaTransferEcho = /^(?:\[system\]\s*)?your ai agent transferred this chat to you\b/i.test(
      messageText.trim()
    );
    if (isMetaTransferEcho) {
      return { shouldTrigger: true, createdAt: echoInserted?.created_at ?? new Date().toISOString() };
    }
    return noTrigger; // Stop processing further AI/CRM extraction for admin outgoing messages
  }

  // Cross-source customer dedup when Pancake webhook already ingested this message
  const isPlaceholder =
    messageText === "[Sent a photo]" ||
    messageText === "[Sent a sticker]" ||
    messageText.startsWith("[Sent an attachment:");
  if (!isPlaceholder) {
    const custCutoff = new Date(Date.now() - 45000).toISOString();
    const { data: recentCust } = await supabase
      .from("conversation_logs")
      .select("id, metadata")
      .eq("customer_psid", psid)
      .eq("sender_type", "customer")
      .eq("message_text", messageText)
      .gte("created_at", custCutoff)
      .limit(5);
    const hasPancakeOrOtherMid = (recentCust ?? []).some(
      (row: any) => row.metadata?.source === "pancake_webhook"
    );
    if (hasPancakeOrOtherMid) {
      console.log(`Skipping cross-source duplicate customer message for PSID ${psid}.`);
      return noTrigger;
    }
  }

  // Log incoming customer message FIRST so that even if FTS or CRM extraction fails, the message is ALWAYS saved!
  const resolvedName = customerName ?? existingCust?.full_name ?? null;
  console.log(`Inserting incoming customer message into conversation_logs for ${resolvedName ?? psid}...`);
  const custMetadata: Record<string, unknown> = {
    source: "meta_webhook",
    ...(fbMid ? { fb_mid: fbMid } : {}),
    ...(imageUrl ? { image_url: imageUrl } : {}),
  };
  const { data: custInserted, error: custInsErr } = await supabase
    .from("conversation_logs")
    .insert([
      {
        customer_psid: psid,
        customer_name: resolvedName,
        message_text: messageText,
        sender_type: "customer",
        metadata: custMetadata,
      },
    ])
    .select("created_at")
    .single();
  if (custInsErr) {
    if (custInsErr.code === "23505") return noTrigger;
    throw custInsErr;
  }

  // Extract CRM context dynamically (non-blocking)
  try {
    await extractAndUpdateCRM(psid, messageText);
  } catch (crmErr) {
    console.error(`Non-fatal CRM extraction error for PSID ${psid}:`, crmErr);
  }

  // Run Product FTS Search & Price Alert (non-blocking)
  try {
    const searchTerm = messageText.trim().replace(/[^a-zA-Z0-9\u00C0-\u024F\s]/g, " ");
    const { data: products } = await supabase
      .from("products")
      .select("name, price, description, category, is_induction_ready")
      .textSearch("search_vector", searchTerm, { type: "websearch", config: "english" })
      .limit(5);

    const priceKeywords = ["magkano", "hm", "presyo", "price", "how much", "halaga", "cost", "bayad"];
    const isPriceQuery = priceKeywords.some(k => messageText.toLowerCase().includes(k));
    const noProductFound = !products || products.length === 0;

    if (isPriceQuery && noProductFound) {
      console.log(`Triggering Price Not Found owner alert for query: "${messageText}"`);
      await supabase.from("owner_alerts").insert({
        alert_type: "price_not_found",
        customer_psid: psid,
        original_query: messageText,
      });
    }
  } catch (searchErr) {
    console.error(`Non-fatal product search error for PSID ${psid}:`, searchErr);
  }
  return { shouldTrigger: true, createdAt: custInserted?.created_at ?? new Date().toISOString() };
}

async function extractAndUpdateCRM(psid: string, message: string) {
  const updates: Record<string, string> = {};

  const extractedPhones = extractPhMobiles(message);
  if (extractedPhones.length > 0) updates.mobile_number = `0${extractedPhones[0]}`;

  const stoveMap: Record<string, string> = {
    induction: "Induction", gas: "Gas", electric: "Electric",
    lutuan: "Traditional", kalan: "Traditional",
  };
  for (const [kw, val] of Object.entries(stoveMap)) {
    if (message.toLowerCase().includes(kw)) { updates.stove_type = val; break; }
  }

  const cities = ["Manila", "Cebu", "Davao", "Quezon City", "Makati", "Pasig", "Taguig",
    "Marikina", "Caloocan", "Mandaluyong", "Paranaque", "Las Pinas", "Muntinlupa",
    "Valenzuela", "Malabon", "Navotas", "Pasay", "Pateros", "San Juan", "Cavite",
    "Laguna", "Batangas", "Rizal", "Bulacan", "Pampanga", "Bataan", "Zambales"];
  for (const city of cities) {
    if (message.toLowerCase().includes(city.toLowerCase())) { updates.location_city = city; break; }
  }

  // Only fills empty fields: a number typed in chat may be the receiver's (OFWs)
  const applied = await fillMissingCustomerDetails(supabase, psid, updates);
  if (Object.keys(applied).length > 0) {
    console.log(`Applied CRM auto-updates for PSID ${psid}:`, JSON.stringify(applied));
  }
  // Always attempt auto-link with extracted phone(s), even if customers.mobile_number UNIQUE rejected the stub update
  for (const phone of extractedPhones) {
    const linked = await autoLinkChatCustomerIfExactMatch(supabase, psid, null, phone);
    if (linked) break;
  }
}
