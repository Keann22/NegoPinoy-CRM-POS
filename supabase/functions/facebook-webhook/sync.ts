import { SupabaseClient } from "jsr:@supabase/supabase-js@2";

const PAGE_ID = "101058226004061";
const OWN_GCASH = new Set(["9171869554", "9232902128"]);

export function normalizePhMobile(raw: string | null | undefined): string {
  if (!raw) return "";
  const digits = raw.replace(/\D/g, "");
  let norm = "";
  if (/^00639\d{9}$/.test(digits)) norm = digits.slice(4);
  else if (/^639\d{9}$/.test(digits)) norm = digits.slice(2);
  else if (/^09\d{9}$/.test(digits)) norm = digits.slice(1);
  else if (/^9\d{9}$/.test(digits)) norm = digits;
  else return "";
  return OWN_GCASH.has(norm) ? "" : norm;
}

export function extractPhMobiles(text: string | null | undefined): string[] {
  if (!text) return [];
  const re = /(?<!\d)(?:\+?63|0063|0)?[\s\-.\(]*9\d{2}[\s\-.\)]*\d{3}[\s\-.\)]*\d{4}(?!\d)/g;
  const found = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const norm = normalizePhMobile(m[0]);
    if (norm) found.add(norm);
  }
  return Array.from(found);
}

function normChatText(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\bbrgy\.?\b/g, "barangay")
    .replace(/\bprk\.?\b/g, "purok")
    .replace(/\bsta\.?\b/g, "santa")
    .replace(/\bsto\.?\b/g, "santo")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Connect a Messenger contact to a customer account automatically ONLY when:
 * 1) A canonical PH mobile in chat matches exactly ONE unlinked CRM buyer,
 * 2) That buyer's name OR structured address (city/barangay) also appears in chat
 *    (so OFW/receiver-only phones without corroboration go to Owner Review instead), and
 * 3) The Messenger record has no orders / store credit of its own.
 */
export async function autoLinkChatCustomerIfExactMatch(
  supabase: SupabaseClient,
  psid: string,
  fullName: string | null,
  mobileNumber?: string | null
): Promise<boolean> {
  try {
    const { data: currentCust } = await supabase
      .from("customers")
      .select("id, address_line, city, mobile_number, full_name, store_credit, orders(count)")
      .eq("psid", psid)
      .maybeSingle();

    const orderCount = Number((currentCust as any)?.orders?.[0]?.count ?? 0);
    if (
      currentCust?.address_line || currentCust?.city || orderCount > 0 ||
      Math.abs(Number(currentCust?.store_credit ?? 0)) > 0.009
    ) {
      return false;
    }

    const normPhone = normalizePhMobile(mobileNumber || currentCust?.mobile_number || null);
    if (!normPhone) return false;

    const { data: candidates } = await supabase
      .from("customers")
      .select("id, full_name, mobile_number, city, barangay, province")
      .is("psid", null)
      .ilike("mobile_number", `%${normPhone.slice(-7)}%`)
      .limit(10);

    const phoneMatches = (candidates ?? []).filter(
      (c: any) => normalizePhMobile(c.mobile_number) === normPhone
    );
    if (phoneMatches.length === 0) return false;

    // Exclude dismissed pairs
    const { data: dismissals } = await supabase
      .from("chat_match_dismissals")
      .select("customer_id")
      .eq("psid", psid);
    const dismissedIds = new Set((dismissals ?? []).map((d: any) => d.customer_id));
    const eligible = phoneMatches.filter((c: any) => !dismissedIds.has(c.id));
    if (eligible.length === 0) return false;

    if (eligible.length > 1) {
      // Multiple unlinked CRM buyers share this phone -> route to Owner Review Queue
      for (const b of eligible.slice(0, 3)) {
        await supabase.from("messenger_link_suggestions").upsert({
          customer_id: b.id,
          psid,
          score: 50,
          tier: "conflict_multi_buyer",
          signals: { phoneInChat: true },
          evidence: [{ signal: "phone", snippet: `Phone 0${normPhone} matched multiple CRM buyers` }],
          status: "pending",
          updated_at: new Date().toISOString(),
        }, { onConflict: "customer_id,psid" });
      }
      return false;
    }

    const buyer = eligible[0];
    const { data: logs } = await supabase
      .from("conversation_logs")
      .select("message_text")
      .eq("customer_psid", psid)
      .order("created_at", { ascending: false })
      .limit(50);

    const chatBlob = normChatText((logs ?? []).map((l: any) => l.message_text || "").join(" "));
    const buyerName = normChatText(buyer.full_name || "");
    const nameParts = buyerName.split(" ").filter((w) => w.length >= 3);
    const surname = nameParts.length >= 2 ? nameParts[nameParts.length - 1] : "";
    const first = nameParts[0] || "";
    const nameInChat = Boolean(
      (surname && chatBlob.includes(surname)) || (first && chatBlob.includes(first))
    );

    const cityClean = normChatText(buyer.city || "").replace(/\b(city of|city)\b/g, "").trim();
    const brgyClean = normChatText(buyer.barangay || "").replace(/\bbarangay\b/g, "").trim();
    const addrInChat = Boolean(
      (cityClean.length >= 3 && chatBlob.includes(cityClean)) ||
      (brgyClean.length >= 3 && chatBlob.includes(brgyClean))
    );

    const fbNameNorm = normChatText(fullName || currentCust?.full_name || "");
    const fbMatches = Boolean(surname && fbNameNorm.includes(surname) && first && fbNameNorm.includes(first));

    if (nameInChat || addrInChat || fbMatches) {
      const { error } = await supabase.rpc("link_chat_psid_to_customer", {
        p_psid: psid,
        p_customer_id: buyer.id,
        p_merge_accounts: false,
        p_method: "auto_phone_chat",
      });
      if (error) {
        console.warn("Auto-link skipped:", error.message);
        return false;
      }
      return true;
    }

    // Phone matched 1 buyer, but no name/address corroboration in chat yet -> Owner Review
    await supabase.from("messenger_link_suggestions").upsert({
      customer_id: buyer.id,
      psid,
      score: 50,
      tier: "review",
      signals: { phoneInChat: true },
      evidence: [{ signal: "phone", snippet: `Phone 0${normPhone} found in chat` }],
      status: "pending",
      updated_at: new Date().toISOString(),
    }, { onConflict: "customer_id,psid" });
    return false;
  } catch (err) {
    console.warn("Non-fatal autoLinkChatCustomerIfExactMatch warning:", err);
    return false;
  }
}

/**
 * Make sure a customers row exists for this PSID. The Facebook name only fills an
 * empty or placeholder name: once a chat is linked to an account, the account's
 * real name (used on shipping labels) must not be replaced by the Facebook name.
 */
export async function ensureChatCustomer(supabase: SupabaseClient, psid: string, fullName: string | null) {
  const { data: existing } = await supabase
    .from("customers")
    .select("id, full_name")
    .eq("psid", psid)
    .maybeSingle();

  if (!existing) {
    await supabase
      .from("customers")
      .upsert(fullName ? { psid, full_name: fullName } : { psid }, { onConflict: "psid", ignoreDuplicates: true });
    return;
  }
  const current = (existing.full_name || "").trim();
  if (fullName && (!current || current.startsWith("Customer-"))) {
    await supabase.from("customers").update({ full_name: fullName }).eq("id", existing.id);
  }
}

/**
 * Phone and city read from a chat message only fill EMPTY fields. A number typed in chat is
 * often the receiver's (OFWs), so it must never replace the number on an account.
 */
export async function fillMissingCustomerDetails(
  supabase: SupabaseClient,
  psid: string,
  updates: Record<string, string>
): Promise<Record<string, string>> {
  if (Object.keys(updates).length === 0) return {};
  const { data: current } = await supabase
    .from("customers")
    .select("mobile_number, location_city")
    .eq("psid", psid)
    .maybeSingle();
  const fillOnly = new Set(["mobile_number", "location_city"]);
  const toApply: Record<string, string> = {};
  for (const [key, value] of Object.entries(updates)) {
    const existing = (current as Record<string, unknown> | null)?.[key];
    if (!fillOnly.has(key) || existing === null || existing === undefined || String(existing).trim() === "") {
      toApply[key] = value;
    }
  }
  if (Object.keys(toApply).length > 0) {
    const { error } = await supabase.from("customers").update(toApply).eq("psid", psid);
    if (error) {
      console.warn("fillMissingCustomerDetails skipped:", error.message);
      return {};
    }
  }
  return toApply;
}

export interface SyncedCustomerEvent {
  psid: string;
  messageId: string | null;
  createdAt: string;
}

export async function syncRecentConversations(
  supabase: SupabaseClient,
  pageToken: string,
  targetPsid?: string,
  convLimit?: number
) {
  // Background sync is a backstop for the webhook: keep it small (8-20 chats x 6 messages,
  // the sizes that worked before 2026-11-12). Asking for 15 x 50 with attachment fields
  // made every background sync fail. So no attachment fields here: photo-only messages
  // are fetched one at a time in processConversations.
  const msgLimit = targetPsid ? 100 : 6;
  const effectiveConvLimit = Math.min(
    25,
    Math.max(1, Math.floor(Number.isFinite(convLimit) ? Number(convLimit) : 8))
  );
  const userFilter = targetPsid ? `user_id=${encodeURIComponent(targetPsid)}&` : `limit=${effectiveConvLimit}&`;
  const url = `https://graph.facebook.com/v19.0/me/conversations?${userFilter}fields=participants,messages.limit(${msgLimit}){message,from,created_time,id}&access_token=${encodeURIComponent(pageToken)}`;
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok || data.error) {
    console.error("Graph API conversations error:", JSON.stringify(data.error ?? { status: res.status }));
    throw new Error(data.error?.message || "Failed to fetch conversations from Graph API");
  }

  const conversations = data.data ?? [];
  // Photo-only customer messages (GCash screenshots) are fetched one by one; the
  // Messenger AI Copilot reads them (2026-11-28). Backfill stays text-only.
  const syncRes = await processConversations(supabase, conversations, Boolean(targetPsid), pageToken);
  return {
    syncedConversations: conversations.length,
    insertedCount: syncRes.insertedCount,
    insertedCustomerEvents: syncRes.insertedCustomerEvents,
  };
}

export interface BackfillOptions {
  nextUrl?: string;
  convLimit?: number;
  msgLimit?: number;
  maxPages?: number;
  minDate?: string;
  maxDate?: string;
  paginateMessages?: boolean;
  fastSkip?: boolean;
}

/**
 * Paginates Graph API conversations backwards from most-recently-updated until
 * `minDate` (default 2026-08-01) or `maxPages` per invocation, inserting any missing messages.
 * When `fastSkip` is true, pages whose conversations are all newer than `maxDate` are
 * scanned with `fields=updated_time&limit=100` (~5-10x faster) until `maxDate` is reached.
 */
export async function backfillConversations(
  supabase: SupabaseClient,
  pageToken: string,
  opts: BackfillOptions = {}
) {
  const convLimit = opts.convLimit ?? 15;
  const msgLimit = opts.msgLimit ?? 30;
  const maxPages = opts.maxPages ?? 2;
  const minDateMs = new Date(opts.minDate ?? "2026-08-01T00:00:00Z").getTime();
  const maxDateMs = opts.maxDate ? new Date(opts.maxDate).getTime() : null;
  const fullFields = `participants,updated_time,messages.limit(${msgLimit}){message,from,created_time,id}`;

  let currentUrl: string | null =
    opts.nextUrl ||
    `https://graph.facebook.com/v19.0/me/conversations?limit=${convLimit}&fields=${fullFields}&access_token=${encodeURIComponent(pageToken)}`;

  if (opts.fastSkip && maxDateMs !== null && currentUrl) {
    const u = new URL(currentUrl);
    u.searchParams.set("fields", "updated_time");
    u.searchParams.set("limit", "100");
    currentUrl = u.toString();
  }

  let syncedConversations = 0;
  let insertedCount = 0;
  let oldestUpdatedTime: string | null = null;
  let reachedMinDate = false;
  let reachedMaxDate = false;
  let page = 0;

  while (currentUrl && page < maxPages && !reachedMinDate) {
    page++;
    const pageStartUrl = currentUrl;
    const res = await fetch(currentUrl);
    const data = await res.json();
    if (!res.ok || data.error) {
      console.error("Graph API backfill error:", JSON.stringify(data.error ?? { status: res.status }));
      throw new Error(data.error?.message || "Failed to fetch conversations from Graph API");
    }

    const conversations = data.data ?? [];
    if (conversations.length === 0) {
      currentUrl = null;
      break;
    }

    if (opts.fastSkip && maxDateMs !== null) {
      let pageHasTarget = false;
      for (const c of conversations) {
        if (c.updated_time) {
          oldestUpdatedTime = c.updated_time;
          if (new Date(c.updated_time).getTime() <= maxDateMs) {
            pageHasTarget = true;
            break;
          }
        }
      }
      syncedConversations += conversations.length;
      if (pageHasTarget) {
        // Rewind to pageStartUrl with full fields so the next call fetches messages for this page
        const u = new URL(pageStartUrl);
        u.searchParams.set("fields", fullFields);
        u.searchParams.set("limit", String(convLimit));
        currentUrl = u.toString();
        reachedMaxDate = true;
        break;
      }
      currentUrl = data.paging?.next ?? null;
      continue;
    }

    const toProcess: any[] = [];
    for (const c of conversations) {
      if (c.updated_time) {
        oldestUpdatedTime = c.updated_time;
        const ts = new Date(c.updated_time).getTime();
        if (ts < minDateMs) {
          reachedMinDate = true;
          continue;
        }
        if (maxDateMs !== null && ts > maxDateMs) {
          continue;
        }
      }
      toProcess.push(c);
    }

    if (toProcess.length > 0) {
      insertedCount += (await processConversations(supabase, toProcess, Boolean(opts.paginateMessages))).insertedCount;
    }
    syncedConversations += conversations.length;
    currentUrl = reachedMinDate ? null : (data.paging?.next ?? null);
  }

  return {
    syncedConversations,
    insertedCount,
    oldestUpdatedTime,
    nextUrl: currentUrl,
    reachedMaxDate,
    done: !currentUrl || reachedMinDate,
  };
}

/**
 * Image link of one photo-only message. The conversations list is asked for text only
 * (asking it for attachments made every background sync fail, 2026-11-12), so photos are
 * fetched one message at a time. Null on any error: the photo is skipped, as before.
 */
const PHOTO_MAX_AGE_MS = 48 * 3600 * 1000;

async function fetchMessageAttachment(
  messageId: string,
  pageToken: string,
): Promise<{ type: string; imageUrl: string | null } | null> {
  try {
    const res = await fetch(
      `https://graph.facebook.com/v19.0/${encodeURIComponent(messageId)}?fields=attachments&access_token=${encodeURIComponent(pageToken)}`,
    );
    const data = await res.json();
    if (!res.ok || data.error) {
      console.warn("Graph API attachment error:", JSON.stringify(data.error ?? { status: res.status }));
      return null;
    }
    const att = data.attachments?.data?.[0];
    if (!att) return null;
    const rawImageUrl: string | null = att.image_data?.url ?? null;
    const isSticker =
      Boolean(att.image_data?.render_as_sticker) ||
      Boolean(rawImageUrl && /\/t39\.1997-6\//.test(rawImageUrl));
    if (isSticker) {
      return { type: "sticker", imageUrl: null };
    }
    const mime = String(att.mime_type || "");
    return {
      type: rawImageUrl || mime.startsWith("image/") ? "image" : mime.split("/")[0] || "file",
      imageUrl: rawImageUrl,
    };
  } catch (err) {
    console.warn("Graph API attachment fetch failed:", err);
    return null;
  }
}

async function processConversations(
  supabase: SupabaseClient,
  conversations: any[],
  paginateMessages: boolean,
  photoToken: string | null = null,
): Promise<{ insertedCount: number; insertedCustomerEvents: SyncedCustomerEvent[] }> {
  let insertedCount = 0;
  const recentCustomerByPsid = new Map<string, SyncedCustomerEvent>();

  for (const conv of conversations) {
    const participants = conv.participants?.data ?? [];
    const customer = participants.find((p: any) => p.id && p.id !== PAGE_ID);
    if (!customer) continue;

    const psid: string = customer.id;
    const fullName: string | null = customer.name ?? null;

    // 1. Check existing recent messages for this PSID first to avoid redundant customer/PATCH writes on unchanged threads
    const { data: existingLogs } = await supabase
      .from("conversation_logs")
      .select("id, sender_type, message_text, created_at, metadata, customer_name")
      .eq("customer_psid", psid)
      .order("created_at", { ascending: false })
      .limit(200);

    const existingList = existingLogs ?? [];
    const needsNameBackfill =
      Boolean(fullName) &&
      existingList.some((log: any) => !log.customer_name || String(log.customer_name).startsWith("Customer-"));

    // 2. Only ensure/backfill customer when thread is new to conversation_logs or has missing/placeholder names
    if (existingList.length === 0 || needsNameBackfill) {
      await ensureChatCustomer(supabase, psid, fullName);
    }
    if (existingList.length === 0) {
      await autoLinkChatCustomerIfExactMatch(supabase, psid, fullName, null);
    }
    if (needsNameBackfill && fullName) {
      await supabase
        .from("conversation_logs")
        .update({ customer_name: fullName })
        .eq("customer_psid", psid)
        .or("customer_name.is.null,customer_name.like.Customer-%");
    }
    const allRawMessages = [...(conv.messages?.data ?? [])];

    // If syncing a specific customer thread, paginate up to 3 pages (300 messages) from the start
    let nextUrl: string | undefined = paginateMessages ? conv.messages?.paging?.next : undefined;
    let pageCount = 0;
    while (nextUrl && pageCount < 3) {
      pageCount++;
      const nextRes = await fetch(nextUrl);
      const nextData = await nextRes.json();
      if (nextData?.data?.length) {
        allRawMessages.push(...nextData.data);
        nextUrl = nextData.paging?.next;
      } else {
        break;
      }
    }

    const messages = allRawMessages.reverse();
    const consumedLogIds = new Set<string>();

    for (const msg of messages) {
      let text: string | undefined = msg.message?.trim();
      const fbMid = msg.id;
      const msgTimeMs = new Date(msg.created_time).getTime();
      const isFromPage = msg.from?.id === PAGE_ID;
      const senderType = isFromPage ? "agent" : "customer";
      let imageUrl: string | null = null;
      let alreadyExists = false;

      if (!text) {
        // Photo-only customer message (e.g. a GCash screenshot). Only the live sync asks for it,
        // one small request per photo (see syncRecentConversations).
        // Recent ones only: opening an old thread shouldn't fetch dozens of old photos.
        if (!photoToken || isFromPage || Date.now() - msgTimeMs > PHOTO_MAX_AGE_MS) continue;
        if (existingList.some((log: any) => log.metadata?.fb_mid === fbMid)) continue;
        const att = await fetchMessageAttachment(fbMid, photoToken);
        if (!att) continue;
        text = att.type === "sticker"
          ? "[Sent a sticker]"
          : att.imageUrl
            ? "[Sent a photo]"
            : `[Sent an attachment: ${att.type}]`;
        imageUrl = att.imageUrl;
        // The webhook may have logged this photo already (no fb_mid). Match each webhook row
        // once, so 3 screenshots sent together aren't collapsed into one.
        const webhookRow = existingList.find(
          (log: any) =>
            (!log.metadata?.fb_mid || log.metadata?.source === "pancake_webhook") &&
            log.sender_type === senderType &&
            !consumedLogIds.has(log.id) &&
            log.message_text === text &&
            Math.abs(new Date(log.created_at).getTime() - msgTimeMs) < 120000,
        );
        if (webhookRow) {
          consumedLogIds.add(webhookRow.id);
          alreadyExists = true;
        }
      } else {
        alreadyExists = existingList.some((log: any) => {
          if (log.metadata?.fb_mid && log.metadata.fb_mid === fbMid) return true;
          if (log.sender_type === senderType && log.metadata?.delivery !== "failed" && log.message_text === text) {
            const logTimeMs = new Date(log.created_at).getTime();
            if (Math.abs(logTimeMs - msgTimeMs) < 120000) return true;
          }
          return false;
        });
      }

      if (!alreadyExists) {
        const { data: inserted } = await supabase
          .from("conversation_logs")
          .insert([
            {
              customer_psid: psid,
              customer_name: fullName,
              message_text: text,
              sender_type: senderType,
              created_at: msg.created_time,
              metadata: imageUrl ? { fb_mid: fbMid, image_url: imageUrl } : { fb_mid: fbMid },
            },
          ])
          .select("id, sender_type, message_text, created_at, metadata")
          .single();

        if (inserted) {
          existingList.push(inserted);
          insertedCount++;
          if (senderType === "customer") {
            if (Number.isFinite(msgTimeMs) && Date.now() - msgTimeMs <= 24 * 3600 * 1000) {
              recentCustomerByPsid.set(psid, {
                psid,
                messageId: fbMid || null,
                createdAt: msg.created_time,
              });
            }
            await extractCustomerDetailsFromSync(supabase, psid, fullName, text);
          }
        }
      }
    }
  }

  return {
    insertedCount,
    insertedCustomerEvents: Array.from(recentCustomerByPsid.values()),
  };
}

async function extractCustomerDetailsFromSync(
  supabase: SupabaseClient,
  psid: string,
  fullName: string | null,
  message: string
) {
  try {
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

    await fillMissingCustomerDetails(supabase, psid, updates);
    for (const phone of extractedPhones) {
      const linked = await autoLinkChatCustomerIfExactMatch(supabase, psid, fullName, phone);
      if (linked) break;
    }
  } catch {
    // Non-fatal
  }
}

/**
 * Dig backward through a single unlinked Messenger thread 100 messages per page
 * until a phone number or #XXXXXXX order ID is found (or auto-linked), stopping early
 * as soon as a match signal appears or skipping immediately if already linked.
 */
export async function digConversationUntilMatch(
  supabase: SupabaseClient,
  pageToken: string,
  psid: string,
  maxPages = 10
): Promise<{
  skipped?: string;
  linked: boolean;
  foundPhone: boolean;
  foundOrderId: boolean;
  pagesFetched: number;
  insertedCount: number;
}> {
  const { data: existingCust } = await supabase
    .from("customers")
    .select("id, full_name, orders(count)")
    .eq("psid", psid)
    .maybeSingle();

  const orderCount = Number((existingCust as any)?.orders?.[0]?.count ?? 0);
  if (orderCount > 0) {
    return { skipped: "already_linked", linked: true, foundPhone: false, foundOrderId: false, pagesFetched: 0, insertedCount: 0 };
  }

  const firstUrl = `https://graph.facebook.com/v19.0/me/conversations?user_id=${encodeURIComponent(psid)}&fields=participants,messages.limit(100){message,from,created_time,id}&access_token=${encodeURIComponent(pageToken)}`;
  const firstRes = await fetch(firstUrl);
  const firstData = await firstRes.json();
  if (!firstRes.ok || firstData.error) {
    throw new Error(firstData.error?.message || "Failed to fetch conversation");
  }

  const conv = firstData.data?.[0];
  if (!conv) {
    return { skipped: "no_conversation", linked: false, foundPhone: false, foundOrderId: false, pagesFetched: 0, insertedCount: 0 };
  }

  const participants = conv.participants?.data ?? [];
  const customer = participants.find((p: any) => p.id && p.id !== PAGE_ID);
  const fullName: string | null = customer?.name ?? existingCust?.full_name ?? null;
  await ensureChatCustomer(supabase, psid, fullName);

  const { data: existingLogs } = await supabase
    .from("conversation_logs")
    .select("message_text, created_at, metadata")
    .eq("customer_psid", psid)
    .order("created_at", { ascending: false })
    .limit(1000);

  const existingMids = new Set<string>();
  const existingKeys = new Set<string>();
  for (const log of existingLogs ?? []) {
    if (log.metadata?.fb_mid) existingMids.add(String(log.metadata.fb_mid));
    if (log.message_text && log.created_at) {
      const bucket = Math.floor(new Date(log.created_at).getTime() / 60000);
      existingKeys.add(`${bucket}:${log.message_text}`);
    }
  }

  let pagesFetched = 0;
  let insertedCount = 0;
  let linked = false;
  let foundPhone = false;
  let foundOrderId = false;
  let rawMessages: any[] = conv.messages?.data ?? [];
  let nextUrl: string | undefined = conv.messages?.paging?.next;

  while (pagesFetched < maxPages) {
    pagesFetched++;
    const toInsert: Record<string, unknown>[] = [];
    const pagePhones = new Set<string>();

    for (const msg of rawMessages) {
      const text = msg.message?.trim();
      if (!text) continue;
      const fbMid = msg.id ? String(msg.id) : "";
      const msgTimeMs = new Date(msg.created_time).getTime();
      const bucket = Math.floor(msgTimeMs / 60000);

      if (/#[0-9a-f]{7}\b/i.test(text)) foundOrderId = true;
      for (const ph of extractPhMobiles(text)) {
        foundPhone = true;
        pagePhones.add(ph);
      }

      const dup = (fbMid && existingMids.has(fbMid)) || existingKeys.has(`${bucket}:${text}`) || existingKeys.has(`${bucket - 1}:${text}`) || existingKeys.has(`${bucket + 1}:${text}`);
      if (!dup) {
        if (fbMid) existingMids.add(fbMid);
        existingKeys.add(`${bucket}:${text}`);
        toInsert.push({
          customer_psid: psid,
          customer_name: fullName,
          message_text: text,
          sender_type: msg.from?.id === PAGE_ID ? "agent" : "customer",
          created_at: msg.created_time,
          metadata: fbMid ? { fb_mid: fbMid } : null,
        });
      }
    }

    if (toInsert.length > 0) {
      const { error: insErr } = await supabase.from("conversation_logs").insert(toInsert);
      if (insErr) {
        // Fallback 1-by-1 if a duplicate fb_mid raced
        for (const row of toInsert) {
          const { error: e1 } = await supabase.from("conversation_logs").insert([row]);
          if (!e1) insertedCount++;
        }
      } else {
        insertedCount += toInsert.length;
      }
    }

    for (const ph of pagePhones) {
      if (await autoLinkChatCustomerIfExactMatch(supabase, psid, fullName, ph)) {
        linked = true;
        break;
      }
    }

    if (linked || foundPhone || foundOrderId || !nextUrl) break;

    const nextRes = await fetch(nextUrl);
    const nextData = await nextRes.json();
    if (!nextRes.ok || nextData.error) {
      throw new Error(nextData.error?.message || "Failed to paginate messages");
    }
    rawMessages = nextData.data ?? [];
    nextUrl = nextData.paging?.next;
    if (rawMessages.length === 0) break;
  }

  return { linked, foundPhone, foundOrderId, pagesFetched, insertedCount };
}
