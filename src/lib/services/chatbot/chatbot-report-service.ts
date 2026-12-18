import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { validateReceiptImageBase64 } from '@/lib/receipt-image-validation';
import {
  categoryLabel,
  isValidReportCategory,
  isValidReportStatus,
  summarizeReportCategories,
} from '@/lib/chatbot/chatbot-report-rules';
import { buildChatSnapshot } from './chatbot-report-chats';
import type {
  ChatbotIssueReport,
  ChatbotReportCategory,
  ChatbotReportMessageSnap,
  ChatbotReportReplySnap,
  ChatbotReportsSummary,
  ChatbotReportSource,
  ChatbotReportStatus,
  MyChatbotReport,
} from '@/types/chatbot-reports.types';

export const CHATBOT_REPORT_BUCKET = 'chatbot-report-screenshots';

const VALID_SOURCES = new Set<ChatbotReportSource>(['header', 'live_chat', 'handoff_card', 'followup', 'simulator']);

function mapReplySnap(row: Record<string, unknown>): ChatbotReportReplySnap {
  const products = Array.isArray(row.matched_products_json)
    ? (row.matched_products_json as Array<{ name?: string; variantName?: string }>)
    : [];
  const matchedProductNames = products
    .map((p) => [p.name, p.variantName].filter(Boolean).join(' - ').trim())
    .filter(Boolean)
    .slice(0, 6);

  return {
    id: String(row.id),
    topic: String(row.topic || 'general_greeting'),
    confidence: Number(row.confidence ?? 0.5),
    draftReply: String(row.edited_reply || row.draft_reply || ''),
    shouldEscalate: Boolean(row.should_escalate),
    escalationReason: row.escalation_reason ? String(row.escalation_reason) : null,
    checkerVerdict: row.checker_verdict ? String(row.checker_verdict) : null,
    checkerProblems: Array.isArray(row.checker_problems)
      ? (row.checker_problems as Array<{ code?: string; detail?: string }>)
      : null,
    matchedProductNames,
    createdAt: String(row.created_at),
  };
}

function mapReportRow(row: Record<string, unknown>, signedUrl: string | null): ChatbotIssueReport {
  return {
    id: String(row.id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    status: String(row.status) as ChatbotReportStatus,
    category: String(row.category) as ChatbotReportCategory,
    note: row.note ? String(row.note) : null,
    psid: row.psid ? String(row.psid) : null,
    customerId: row.customer_id ? String(row.customer_id) : null,
    customerName: row.customer_name ? String(row.customer_name) : null,
    chatbotReplyId: row.chatbot_reply_id ? String(row.chatbot_reply_id) : null,
    source: (VALID_SOURCES.has(String(row.source) as ChatbotReportSource)
      ? String(row.source)
      : 'header') as ChatbotReportSource,
    reporterId: row.reporter_id ? String(row.reporter_id) : null,
    reporterName: String(row.reporter_name || 'Staff'),
    chatSnapshot: Array.isArray(row.chat_snapshot_json)
      ? (row.chat_snapshot_json as ChatbotReportMessageSnap[])
      : [],
    botReplySnapshot: row.bot_reply_snapshot_json
      ? (row.bot_reply_snapshot_json as ChatbotReportReplySnap)
      : null,
    screenshotPath: row.screenshot_path ? String(row.screenshot_path) : null,
    screenshotSignedUrl: signedUrl,
    resolutionNote: row.resolution_note ? String(row.resolution_note) : null,
    resolvedByName: row.resolved_by_name ? String(row.resolved_by_name) : null,
    resolvedAt: row.resolved_at ? String(row.resolved_at) : null,
  };
}

export { listRecentBotChats } from './chatbot-report-chats';

const DEDUPE_WINDOW_MS = 3 * 60_000;

async function signedUrlFor(supabase: SupabaseClient, path: string | null): Promise<string | null> {
  if (!path) return null;
  const { data } = await supabase.storage.from(CHATBOT_REPORT_BUCKET).createSignedUrl(path, 900);
  return data?.signedUrl ?? null;
}

/** The report's category: a tapped chip, else "Other" when the staff only pasted a screenshot or typed a note. */
export function resolveReportCategory(
  category: unknown,
  hasNote: boolean,
  hasScreenshot: boolean
): ChatbotReportCategory {
  if (isValidReportCategory(category)) return category;
  if (hasNote || hasScreenshot) return 'other';
  throw new Error('Tap what went wrong, or add a screenshot or a note.');
}

/** Creates a chatbot issue report, auto-attaching chat context, bot reply, and optional screenshot. */
export async function createChatbotIssueReport(
  supabase: SupabaseClient,
  input: {
    category: unknown;
    note?: string | null;
    psid?: string | null;
    customerId?: string | null;
    customerName?: string | null;
    chatbotReplyId?: string | null;
    botDraftText?: string | null;
    source?: unknown;
    screenshotBase64?: unknown;
    reporterId: string | null;
    reporterName: string;
  }
): Promise<ChatbotIssueReport> {
  const cleanNote = input.note ? String(input.note).trim().slice(0, 2000) || null : null;
  const hasScreenshot = typeof input.screenshotBase64 === 'string' && input.screenshotBase64.trim().length > 0;
  const category = resolveReportCategory(input.category, Boolean(cleanNote), hasScreenshot);
  const cleanPsid = input.psid ? String(input.psid).trim() || null : null;
  const source: ChatbotReportSource = VALID_SOURCES.has(input.source as ChatbotReportSource)
    ? (input.source as ChatbotReportSource)
    : 'header';
  const botDraftText = input.botDraftText ? String(input.botDraftText).trim().slice(0, 2000) || null : null;

  // A double tap (or two of Jas's accounts) shouldn't file the same report twice.
  if (input.reporterId && cleanPsid) {
    const { data: dup } = await supabase
      .from('chatbot_issue_reports')
      .select('*')
      .eq('reporter_id', input.reporterId)
      .eq('psid', cleanPsid)
      .eq('category', category)
      .gte('created_at', new Date(Date.now() - DEDUPE_WINDOW_MS).toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (dup) {
      const row = dup as Record<string, unknown>;
      return mapReportRow(row, await signedUrlFor(supabase, row.screenshot_path ? String(row.screenshot_path) : null));
    }
  }

  const reportId = crypto.randomUUID();
  let screenshotPath: string | null = null;

  if (hasScreenshot) {
    const validated = validateReceiptImageBase64(input.screenshotBase64);
    if (!validated.ok) {
      throw new Error(validated.error);
    }
    const path = `${reportId}.${validated.ext}`;
    const { error: upErr } = await supabase.storage
      .from(CHATBOT_REPORT_BUCKET)
      .upload(path, validated.bytes, { contentType: validated.mimeType, upsert: false });
    if (upErr) {
      throw new Error(`Could not save screenshot: ${upErr.message}`);
    }
    screenshotPath = path;
  }

  let chatSnapshot: ChatbotReportMessageSnap[] = [];
  let botReplySnap: ChatbotReportReplySnap | null = null;
  let resolvedCustomerId = input.customerId ? String(input.customerId).trim() || null : null;
  let resolvedCustomerName = input.customerName ? String(input.customerName).trim() || null : null;
  let resolvedReplyId = input.chatbotReplyId ? String(input.chatbotReplyId).trim() || null : null;

  if (cleanPsid) {
    const replyCols =
      'id, customer_id, customer_name, topic, confidence, draft_reply, edited_reply, should_escalate, escalation_reason, checker_verdict, checker_problems, matched_products_json, created_at';
    // The reply the staff flagged; else the chat's latest bot reply from the last 3 days
    // (not for a follow-up message, which isn't a chatbot reply).
    const replyQuery = resolvedReplyId
      ? supabase.from('chatbot_replies').select(replyCols).eq('id', resolvedReplyId).eq('psid', cleanPsid).maybeSingle()
      : botDraftText
        ? null
        : supabase
            .from('chatbot_replies')
            .select(replyCols)
            .eq('psid', cleanPsid)
            .gte('created_at', new Date(Date.now() - 3 * 86_400_000).toISOString())
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();

    resolvedReplyId = null;
    const replyRow = replyQuery ? (await replyQuery).data : null;
    if (replyRow) {
      const rr = replyRow as Record<string, unknown>;
      botReplySnap = mapReplySnap(rr);
      resolvedReplyId = String(rr.id);
      if (!resolvedCustomerId && rr.customer_id) resolvedCustomerId = String(rr.customer_id);
      if (!resolvedCustomerName && rr.customer_name) resolvedCustomerName = String(rr.customer_name);
    }

    chatSnapshot = await buildChatSnapshot(supabase, cleanPsid, botReplySnap?.createdAt ?? null);

    if (!resolvedCustomerId || !resolvedCustomerName) {
      const { data: custRow } = await supabase
        .from('customers')
        .select('id, full_name')
        .eq('psid', cleanPsid)
        .limit(1)
        .maybeSingle();
      if (custRow) {
        const cr = custRow as { id: string; full_name: string | null };
        if (!resolvedCustomerId) resolvedCustomerId = cr.id;
        if (!resolvedCustomerName && cr.full_name) resolvedCustomerName = cr.full_name;
      }
    }
  }

  if (!botReplySnap && botDraftText) {
    botReplySnap = {
      id: 'followup',
      topic: 'follow_up',
      confidence: 1,
      draftReply: botDraftText,
      shouldEscalate: false,
      escalationReason: null,
      checkerVerdict: null,
      checkerProblems: null,
      matchedProductNames: [],
      createdAt: new Date().toISOString(),
    };
  }

  const { data: inserted, error: insErr } = await supabase
    .from('chatbot_issue_reports')
    .insert({
      id: reportId,
      status: 'open',
      category,
      note: cleanNote,
      psid: cleanPsid,
      customer_id: resolvedCustomerId,
      customer_name: resolvedCustomerName,
      chatbot_reply_id: resolvedReplyId,
      source,
      reporter_id: input.reporterId,
      reporter_name: input.reporterName,
      chat_snapshot_json: chatSnapshot,
      bot_reply_snapshot_json: botReplySnap,
      screenshot_path: screenshotPath,
    })
    .select('*')
    .single();

  if (insErr) throw insErr;
  return mapReportRow(inserted as Record<string, unknown>, await signedUrlFor(supabase, screenshotPath));
}

/** The reporter's own last reports (all their accounts share a name), newest first. */
export async function listMyChatbotReports(
  supabase: SupabaseClient,
  reporter: { id: string; name: string }
): Promise<MyChatbotReport[]> {
  const { data, error } = await supabase
    .from('chatbot_issue_reports')
    .select('id, created_at, status, category, customer_name, note, resolution_note, resolved_by_name, resolved_at')
    .or(`reporter_id.eq.${reporter.id},reporter_name.eq."${reporter.name.replace(/"/g, '')}"`)
    .order('created_at', { ascending: false })
    .limit(8);
  if (error) throw error;
  return ((data || []) as Array<Record<string, unknown>>).map((r) => ({
    id: String(r.id),
    createdAt: String(r.created_at),
    status: String(r.status) as ChatbotReportStatus,
    category: String(r.category) as ChatbotReportCategory,
    customerName: r.customer_name ? String(r.customer_name) : null,
    note: r.note ? String(r.note) : null,
    resolutionNote: r.resolution_note ? String(r.resolution_note) : null,
    resolvedByName: r.resolved_by_name ? String(r.resolved_by_name) : null,
    resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
  }));
}

/** Lists chatbot issue reports for the Owner inbox, with signed screenshot URLs and summary counts. */
export async function listChatbotIssueReports(
  supabase: SupabaseClient,
  opts: { status?: string | null; category?: string | null } = {}
): Promise<{ reports: ChatbotIssueReport[]; summary: ChatbotReportsSummary }> {
  let query = supabase
    .from('chatbot_issue_reports')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);

  if (opts.status === 'open') {
    query = query.in('status', ['open', 'in_progress']);
  } else if (opts.status && opts.status !== 'all' && isValidReportStatus(opts.status)) {
    query = query.eq('status', opts.status);
  }

  if (opts.category && opts.category !== 'all' && isValidReportCategory(opts.category)) {
    query = query.eq('category', opts.category);
  }

  const weekAgoIso = new Date(Date.now() - 7 * 86400_000).toISOString();
  const [listRes, openRes, fixedRes] = await Promise.all([
    query,
    supabase.from('chatbot_issue_reports').select('category').in('status', ['open', 'in_progress']),
    supabase
      .from('chatbot_issue_reports')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'fixed')
      .gte('resolved_at', weekAgoIso),
  ]);

  if (listRes.error) throw listRes.error;
  if (openRes.error) throw openRes.error;

  const rawRows = (listRes.data || []) as Array<Record<string, unknown>>;
  const paths = rawRows.map((r) => (r.screenshot_path ? String(r.screenshot_path) : null)).filter(Boolean) as string[];
  const urlByPath = new Map<string, string>();
  if (paths.length > 0) {
    const { data: signed } = await supabase.storage.from(CHATBOT_REPORT_BUCKET).createSignedUrls(paths, 900);
    for (const s of signed || []) {
      if (s.path && s.signedUrl) urlByPath.set(s.path, s.signedUrl);
    }
  }
  const reports = rawRows.map((row) =>
    mapReportRow(row, row.screenshot_path ? urlByPath.get(String(row.screenshot_path)) ?? null : null)
  );

  const openRows = (openRes.data || []) as Array<{ category: ChatbotReportCategory }>;
  const summary: ChatbotReportsSummary = {
    openCount: openRows.length,
    fixed7dCount: fixedRes.count ?? 0,
    topCategories: summarizeReportCategories(openRows),
  };

  return { reports, summary };
}

/** Updates a report's status and optional resolution note (owner/admin only). */
export async function updateChatbotIssueReport(
  supabase: SupabaseClient,
  input: {
    id: string;
    status: unknown;
    resolutionNote?: string | null;
    callerName: string;
  }
): Promise<ChatbotIssueReport> {
  if (!input.id) throw new Error('Report ID is required.');
  if (!isValidReportStatus(input.status)) {
    throw new Error('Invalid status.');
  }
  const nowIso = new Date().toISOString();
  const isResolved = input.status === 'fixed' || input.status === 'dismissed';

  const { data: before } = await supabase
    .from('chatbot_issue_reports')
    .select('status')
    .eq('id', input.id)
    .maybeSingle();
  const wasResolved = before ? ['fixed', 'dismissed'].includes(String((before as { status: string }).status)) : false;

  const patch: Record<string, unknown> = {
    status: input.status,
    updated_at: nowIso,
    resolved_at: isResolved ? nowIso : null,
    resolved_by_name: isResolved ? input.callerName : null,
  };
  if (input.resolutionNote !== undefined) {
    patch.resolution_note = input.resolutionNote ? String(input.resolutionNote).trim().slice(0, 1000) || null : null;
  }

  const { data, error } = await supabase
    .from('chatbot_issue_reports')
    .update(patch)
    .eq('id', input.id)
    .select('*')
    .single();

  if (error) throw error;
  const row = data as Record<string, unknown>;
  const report = mapReportRow(row, await signedUrlFor(supabase, row.screenshot_path ? String(row.screenshot_path) : null));
  if (isResolved && !wasResolved) await notifyReporter(supabase, report);
  return report;
}

/** Tells the staff member who reported it what happened, so nobody has to ask the owners. */
async function notifyReporter(supabase: SupabaseClient, r: ChatbotIssueReport): Promise<void> {
  if (!r.reporterName || r.reporterName === r.resolvedByName) return;
  const what = `${categoryLabel(r.category)}${r.customerName ? ` (${r.customerName})` : ''}`;
  const outcome = r.status === 'fixed' ? 'fixed' : 'reviewed (no change needed)';
  const message = `${r.resolvedByName || 'The owners'} ${outcome} your report: ${what}.${r.resolutionNote ? ` ${r.resolutionNote}` : ''} Thank you!`;
  // Best effort: the report is already saved.
  await supabase.from('notifications').insert({
    sales_person_name: r.reporterName,
    title: r.status === 'fixed' ? 'Bot report fixed' : 'Bot report reviewed',
    message: message.length > 240 ? `${message.slice(0, 237)}...` : message,
    link: '/dashboard',
    is_read: false,
  });
}
