import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { remindUnfinishedRecounts } from '@/lib/services/inventory/recount-request-service';
import { getTelegramConfig } from '@/lib/services/inventory/inventory-guardian-telegram-service';
import { wakeDueHeldReturns } from '@/lib/services/customer-returns/customer-return-hold';
import { refreshStaleCustomerProfiles } from '@/lib/services/customers/customer-profile-refresh';
import { updateAnswerLibrary } from '@/lib/services/chatbot/chatbot-answer-library-builder';
import { runThrottledChatbotScan } from '@/lib/services/chatbot/chatbot-auto-scan';
import { runThrottledHandoverWatchScan } from '@/lib/services/chatbot/handover-watch-service';
import { runThrottledAutoScan } from '@/lib/services/messenger-ai/messenger-copilot-service';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

/**
 * Vercel cron, every day 04:00 UTC = 12:00 PM Philippine time (vercel.json).
 * Telegrams the owner about recount batches Jas hasn't finished by their due
 * date. Safe to call again: each batch is reminded at most once a day.
 * `?check=1` only reports (Telegram configured? how many would be reminded?).
 */
export async function GET(req: Request) {
  try {
    const secret = process.env.CRON_SECRET;
    if (secret && req.headers.get('authorization') !== `Bearer ${secret}`) {
      return NextResponse.json({ error: 'Not allowed' }, { status: 401 });
    }
    if (new URL(req.url).searchParams.get('check')) {
      const cfg = getTelegramConfig();
      const result = await remindUnfinishedRecounts(supabase, new Date(), true);
      return NextResponse.json({ telegramConfigured: !!(cfg.botToken && cfg.chatId), ...result });
    }
    const [recounts, heldReturns, profilesRefreshed, answerLibrary, copilotAutoScan, chatbotAutoScan, handoverWatch] = await Promise.all([
      remindUnfinishedRecounts(supabase),
      wakeDueHeldReturns(supabase),
      process.env.CUSTOMER_PROFILE_CRON_AI === 'on'
        ? refreshStaleCustomerProfiles(supabase, { limit: 35, concurrency: 5, timeBudgetMs: 42_000 }).catch((err) => ({
            error: err instanceof Error ? err.message : String(err),
          }))
        : Promise.resolve({ skipped: true, reason: 'offloaded_to_antigravity_automation' }),
      // Chatbot: add yesterday's Messenger question -> sales reply pairs to the library.
      updateAnswerLibrary(supabase, { timeBudgetMs: 40_000 }).catch((err) => ({
        error: err instanceof Error ? err.message : String(err),
      })),
      runThrottledAutoScan(supabase).catch((err) => ({
        error: err instanceof Error ? err.message : String(err),
      })),
      runThrottledChatbotScan(supabase).catch((err) => ({
        error: err instanceof Error ? err.message : String(err),
      })),
      runThrottledHandoverWatchScan(supabase).catch((err) => ({
        error: err instanceof Error ? err.message : String(err),
      })),
    ]);
    return NextResponse.json({
      ...recounts,
      heldReturnsWoke: heldReturns.woke,
      profilesRefreshed,
      answerLibrary,
      copilotAutoScan,
      chatbotAutoScan,
      handoverWatch,
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
