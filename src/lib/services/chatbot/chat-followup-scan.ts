import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChatFollowupStage } from '@/types/chat-followups.types';
import { people } from '@/lib/services/staff-tasks/task-people';
import { closeStaleFollowups } from './chat-followup-cleanup';
import { writeFollowupDraft } from './chat-followup-draft';
import {
  checkFollowupSafetyBlock,
  draftMentionsRecommendedProduct,
  hasRealPageReplyAfter,
  stripMissingPhotoNote,
} from './chat-followup-guards';
import { pickTailoredFollowupProduct } from './chat-followup-recommender';
import {
  followupDueAt,
  followupReason,
  isFollowupSeriesClosed,
  matchMetaAgent,
  nextFollowupStage,
  WINDOW_MS,
} from './chat-followup-rules';
import { customerOrderedSince } from './chat-followup-order-check';
import { sendFollowupViaPancake } from './chat-followup-sender';
import { countTodayAiCalls } from './chatbot-dashboard-service';
import { loadChatbotSettingsAndRules } from './chatbot-settings-service';
import {
  chatContextForSearchWithMeta,
  classifyMetaThread,
  earlierTranscriptText,
  isMetaSystemOrNoise,
  type ThreadLogRow,
} from './meta-thread-state';

export { closeStaleFollowups };

async function latestMetaAssignee(supabase: SupabaseClient, psid: string): Promise<string | null> {
  const { data } = await supabase
    .from('conversation_logs')
    .select('message_text')
    .eq('customer_psid', psid)
    .or('message_text.ilike.This chat was assigned to % through an automation%,message_text.ilike.% assigned this conversation to %')
    .order('created_at', { ascending: false })
    .limit(1);
  const txt = data?.[0]?.message_text || '';
  const mAuto = txt.match(/This chat was assigned to (.+?) through an automation/i);
  if (mAuto) return mAuto[1].trim();
  const mManual = txt.match(/^.+? assigned this conversation to (.+?)\.?$/i);
  return mManual ? mManual[1].trim() : null;
}

/**
 * Option A 3-stage follow-up scanner:
 * - Stage 1 (~2h high-intent / ~3h standard): check-in on exact item asked.
 * - Stage 2 (~10h high-intent / ~20h standard): tailored in-stock product pick + photo.
 * - Stage 3 (~21.5h, high-intent ONLY, >=6h after Stage 2): gentle zero-pressure close.
 * Never sends links; auto-send runs only when both Master Auto-Send & Follow-Up Auto-Send are ON.
 */

interface Candidate {
  customer_psid: string;
  customer_name: string | null;
  last_customer_at: string;
}

interface ExistingRow {
  id: string;
  customer_psid: string;
  customer_last_at: string;
  stage: ChatFollowupStage;
  status: string;
  due_at: string;
  sent_at: string | null;
}

const PHT_MS = 8 * 3600_000;
const isNightNow = () => {
  const h = new Date(Date.now() + PHT_MS).getUTCHours();
  return h < 8 || h >= 21;
};

export async function runFollowupScan(
  supabase: SupabaseClient,
  opts: { maxDrafts?: number; maxAutoSends?: number; timeBudgetMs?: number; dryRun?: boolean; useAi?: boolean } = {}
): Promise<{
  closed: { replied: number; expired: number; recovered: number };
  created: number;
  autoSent: number;
  skipped: number;
  errors: string[];
  previews: Array<{ name: string | null; stage: ChatFollowupStage; reason: string; customerSaid: string; draft: string; recommendedProduct: string | null; metaAgent: string | null; assignedTo: string | null }>;
}> {
  const deadline = Date.now() + (opts.timeBudgetMs ?? 35_000);
  const maxDrafts = opts.maxDrafts ?? 5;
  const maxAutoSends = opts.maxAutoSends ?? 5;
  const closed = opts.dryRun ? { replied: 0, expired: 0, recovered: 0 } : await closeStaleFollowups(supabase);
  const result = {
    closed,
    created: 0,
    autoSent: 0,
    skipped: 0,
    errors: [] as string[],
    previews: [] as Awaited<ReturnType<typeof runFollowupScan>>['previews'],
  };
  if (isNightNow() && !opts.dryRun) return result;

  const [{ settings }, { data: cands, error }, todayAiCalls] = await Promise.all([
    loadChatbotSettingsAndRules(supabase),
    supabase.rpc('chat_followup_candidates', { min_age: '02:00:00', max_age: '24:00:00' }),
    opts.dryRun ? Promise.resolve(0) : countTodayAiCalls(supabase).catch(() => 0),
  ]);
  if (error) throw error;
  const useAiForDrafts = opts.useAi ?? (settings.autoSendEnabled && settings.followupAutoSendEnabled);
  const autoSendActive = !opts.dryRun && settings.autoSendEnabled && settings.followupAutoSendEnabled;
  const remainingAiBudget = opts.dryRun || !useAiForDrafts ? maxDrafts : Math.max(0, settings.maxDailyAiCalls - todayAiCalls);
  const candidates = ((cands ?? []) as Candidate[]).sort((a, b) => a.last_customer_at.localeCompare(b.last_customer_at));

  const autoSendDueOpenFollowups = async (limitCount: number) => {
    if (!autoSendActive || limitCount <= 0 || Date.now() >= deadline - 1_500) return;
    const nowIso = new Date().toISOString();
    const sendableCutoffIso = new Date(Date.now() + 30 * 60_000).toISOString();
    const { data: dueOpen } = await supabase
      .from('chat_followups')
      .select('id')
      .eq('status', 'open')
      .is('delivery_error', null)
      .lte('due_at', nowIso)
      .gt('window_closes_at', sendableCutoffIso)
      .order('due_at', { ascending: true })
      .limit(limitCount);
    for (const row of dueOpen ?? []) {
      if (Date.now() > deadline - 1_500) break;
      const sendRes = await sendFollowupViaPancake(supabase, {
        followupId: String(row.id),
        isAuto: true,
        includePhoto: settings.followupIncludeProductPhoto,
      }).catch((e) => ({ ok: false, error: e instanceof Error ? e.message : String(e) }));
      if (sendRes.ok) result.autoSent++;
      else if (sendRes.error && !('skippedReason' in sendRes && sendRes.skippedReason)) {
        result.errors.push(`auto-send: ${sendRes.error}`);
      }
    }
  };

  // Phase A: send existing due rows first so AI draft generation never starves auto-send
  if (autoSendActive && Date.now() < deadline - 2_000) {
    await autoSendDueOpenFollowups(maxAutoSends);
  }

  const draftDeadline = autoSendActive ? deadline - 3_500 : deadline;

  if (candidates.length && remainingAiBudget > 0 && Date.now() <= draftDeadline) {
    const existing: ExistingRow[] = [];
    const candPsids = candidates.map((c) => c.customer_psid);
    const minExistingAtIso = new Date(Date.now() - WINDOW_MS - 3600_000).toISOString();
    for (let i = 0; i < candPsids.length; i += 50) {
      const { data: existingChunk } = await supabase
        .from('chat_followups')
        .select('id, customer_psid, customer_last_at, stage, status, due_at, sent_at')
        .in('customer_psid', candPsids.slice(i, i + 50))
        .gte('customer_last_at', minExistingAtIso)
        .limit(1000);
      if (existingChunk?.length) existing.push(...(existingChunk as ExistingRow[]));
    }
    const salesPeople = (await people(supabase)).filter((p) => p.roles.some((r) => r.toLowerCase() === 'sales'));

    for (const c of candidates) {
      if (result.created >= Math.min(maxDrafts, remainingAiBudget) || Date.now() > draftDeadline) break;
      const lastMs = new Date(c.last_customer_at).getTime();
      const rows = existing.filter((r) => r.customer_psid === c.customer_psid && new Date(r.customer_last_at).getTime() === lastMs);
      if (isFollowupSeriesClosed(rows, settings.followupStage3Enabled)) continue;

      try {
        const { data: logs } = await supabase
          .from('conversation_logs')
          .select('id, sender_type, message_text, created_at, metadata')
          .eq('customer_psid', c.customer_psid)
          .lte('created_at', new Date().toISOString())
          .order('created_at', { ascending: false })
          .limit(45);
        const chron = ((logs ?? []) as ThreadLogRow[]).reverse();
        if (!hasRealPageReplyAfter(chron, lastMs).ok) continue;
        const windowStart = lastMs - WINDOW_MS;
        const customerMsgs = chron
          .filter((l) => l.sender_type === 'customer' && !isMetaSystemOrNoise(l.message_text) && new Date(l.created_at).getTime() >= windowStart)
          .map((l) => String(l.message_text));
        const pageMsgs = chron
          .filter((l) => l.sender_type !== 'customer' && !isMetaSystemOrNoise(l.message_text) && new Date(l.created_at).getTime() >= windowStart)
          .map((l) => String(l.message_text));
        const reason = followupReason(customerMsgs, pageMsgs);
        const nextStage = reason ? nextFollowupStage(rows, reason, settings.followupStage3Enabled) : null;
        if (!reason || !nextStage) continue;

        let useStage = nextStage.stage;
        let due = followupDueAt(useStage, lastMs, { reason, prevStageAtMs: nextStage.prevStageAtMs });
        if (useStage === 1 && due == null) {
          useStage = 2;
          due = followupDueAt(2, lastMs, { reason });
        }
        if (due == null || (due > Date.now() && !opts.dryRun)) continue;

        const base = {
          customer_psid: c.customer_psid,
          customer_name: c.customer_name,
          stage: useStage,
          customer_last_at: c.last_customer_at,
          window_closes_at: new Date(lastMs + WINDOW_MS).toISOString(),
          due_at: new Date(due).toISOString(),
        };
        if (await customerOrderedSince(supabase, c.customer_psid, new Date(lastMs - 2 * 3600_000).toISOString())) {
          if (!opts.dryRun) {
            await supabase.from('chat_followups').upsert({ ...base, status: 'skipped' }, { onConflict: 'customer_psid,customer_last_at,stage', ignoreDuplicates: true });
          }
          result.skipped++;
          continue;
        }

        const safety = await checkFollowupSafetyBlock(supabase, c.customer_psid);
        if (safety.blocked) continue;

        const cls = classifyMetaThread(chron);
        const transcript = earlierTranscriptText(cls.cleanTranscript, null, { maxLines: 20, maxChars: 3000 });
        const customerText = customerMsgs.slice(-4).join('\n');
        const searchCtx = chatContextForSearchWithMeta(cls.cleanTranscript, customerText, {
          referenceAt: c.last_customer_at,
        });
        const recRes = useStage === 2
          ? await pickTailoredFollowupProduct(supabase, {
              psid: c.customer_psid,
              reason,
              customerText,
              transcript,
              contextText: searchCtx.text,
              contextLatestAt: searchCtx.latestAt,
            }).catch(() => null)
          : null;
        const recProduct = recRes?.product ?? null;
        const willAttachPhoto = Boolean(settings.followupIncludeProductPhoto && recProduct?.imageUrl);

        let draft: string;
        try {
          draft = await writeFollowupDraft(supabase, {
            psid: c.customer_psid,
            stage: useStage,
            reason,
            transcript,
            customerText,
            customerName: c.customer_name,
            contextText: searchCtx.text,
            contextLatestAt: searchCtx.latestAt,
            recommendedProduct: recProduct,
            preloadedContext: recRes?.context,
            willAttachPhoto,
            useAi: useAiForDrafts,
          });
        } catch (e) {
          if (String(e).includes('overdue lay-away')) {
            if (!opts.dryRun) {
              await supabase.from('chat_followups').upsert({ ...base, status: 'skipped' }, { onConflict: 'customer_psid,customer_last_at,stage', ignoreDuplicates: true });
            }
            result.skipped++;
            continue;
          }
          throw e;
        }

        let effectiveRecProduct = recProduct;
        if (useStage === 2 && effectiveRecProduct && !draftMentionsRecommendedProduct(draft, effectiveRecProduct.name)) {
          effectiveRecProduct = null;
          draft = stripMissingPhotoNote(draft, false);
        }

        const { data: custOwner } = await supabase
          .from('customers')
          .select('id, assigned_agent_id, assigned_agent_name')
          .eq('psid', c.customer_psid)
          .maybeSingle();
        const metaAgent = await latestMetaAssignee(supabase, c.customer_psid);
        let agent = null as (typeof salesPeople)[number] | null;
        let assignedIds: string[] = [];
        let assignedName: string | null = null;

        if (custOwner?.assigned_agent_id) {
          agent = salesPeople.find((p) => p.ids.includes(String(custOwner.assigned_agent_id))) ?? null;
          assignedIds = agent ? agent.ids : [String(custOwner.assigned_agent_id)];
          assignedName = agent?.name ?? (custOwner.assigned_agent_name ? String(custOwner.assigned_agent_name) : null);
        } else {
          agent = matchMetaAgent(metaAgent, salesPeople);
          assignedIds = agent?.ids ?? [];
          assignedName = agent?.name ?? null;
          if (!opts.dryRun && custOwner?.id && agent) {
            await supabase
              .from('customers')
              .update({
                assigned_agent_id: agent.ids[0],
                assigned_agent_name: agent.name,
                assigned_source: 'meta_auto',
                assigned_at: new Date().toISOString(),
              })
              .eq('id', custOwner.id)
              .is('assigned_agent_id', null);
          }
        }

        if (opts.dryRun) {
          result.previews.push({
            name: c.customer_name,
            stage: useStage,
            reason,
            customerSaid: customerText,
            draft,
            recommendedProduct: effectiveRecProduct?.name ?? null,
            metaAgent,
            assignedTo: assignedName,
          });
          result.created++;
          continue;
        }

        const prevOpen = rows.find((r) => r.stage === useStage - 1 && r.status === 'open');
        if (prevOpen) {
          await supabase.from('chat_followups').update({ status: 'expired' }).eq('id', prevOpen.id);
        }

        const { error: insErr } = await supabase.from('chat_followups').upsert(
          {
            ...base,
            meta_agent_name: metaAgent,
            assigned_user_ids: assignedIds,
            reason,
            customer_said: customerText.slice(0, 600),
            draft,
            recommended_product_id: effectiveRecProduct?.productId ?? null,
            recommended_product_name: effectiveRecProduct?.name ?? null,
            recommended_product_price: effectiveRecProduct?.price ?? null,
            recommended_image_url: effectiveRecProduct?.imageUrl ?? null,
            recommendation_angle: effectiveRecProduct?.angle ?? null,
            status: 'open',
          },
          { onConflict: 'customer_psid,customer_last_at,stage', ignoreDuplicates: true }
        );
        if (insErr) throw insErr;
        result.created++;
      } catch (e) {
        result.errors.push(`${c.customer_psid.slice(-4)}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  // Phase C: immediately send newly created due follow-ups in the same scan
  if (autoSendActive && result.autoSent < maxAutoSends && Date.now() < deadline - 1_500) {
    await autoSendDueOpenFollowups(maxAutoSends - result.autoSent);
  }

  return result;
}
