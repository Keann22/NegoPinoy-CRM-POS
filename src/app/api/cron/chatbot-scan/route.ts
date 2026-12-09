import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { scanTransferredInquiries } from '@/lib/services/chatbot/chatbot-burst-worker';
import { loadChatbotSettingsAndRules } from '@/lib/services/chatbot/chatbot-settings-service';
import { runThrottledHandoverWatchScan } from '@/lib/services/chatbot/handover-watch-service';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/**
 * Scheduled scan for Meta-transferred customer inquiries.
 * Protected by CRON_SECRET (listed under OPEN_PATHS in src/middleware.ts).
 * Only executes when `chatbot_settings.shadow_scan_enabled` is true.
 */
export async function GET(req: Request) {
  try {
    const secret = process.env.CRON_SECRET;
    if (secret && req.headers.get('authorization') !== `Bearer ${secret}`) {
      return NextResponse.json({ error: 'Not allowed' }, { status: 401 });
    }

    const params = new URL(req.url).searchParams;
    const { settings } = await loadChatbotSettingsAndRules(supabase);

    if (params.get('check') === '1') {
      return NextResponse.json({
        shadowScanEnabled: settings.shadowScanEnabled,
        autoSendEnabled: settings.autoSendEnabled,
        onlyAfterMetaTransfer: settings.onlyAfterMetaTransfer,
      });
    }

    if (!settings.shadowScanEnabled) {
      return NextResponse.json({ skipped: true, reason: 'shadow_scan_enabled is false' });
    }

    const result = await scanTransferredInquiries(supabase, {
      maxThreads: Math.min(15, Math.max(1, Number(params.get('max')) || 8)),
      lookbackHours: Math.min(168, Math.max(1, Number(params.get('hours')) || 48)),
    });
    await runThrottledHandoverWatchScan(supabase).catch(() => undefined);

    await supabase
      .from('chatbot_settings')
      .update({ last_auto_scan_at: new Date().toISOString() })
      .eq('id', 1);

    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
