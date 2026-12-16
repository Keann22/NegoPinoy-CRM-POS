import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import type { ChatThreadPancakeBadge } from '@/types';
import { getCustomerPancakeContext } from '@/lib/services/pancake/pancake-ad-context-service';
import { getTaskCaller } from '@/lib/services/staff-tasks/task-caller';

export const dynamic = 'force-dynamic';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function GET(req: Request) {
  try {
    const caller = await getTaskCaller();
    if (!caller || (!caller.isManagement && !caller.isSales)) {
      return NextResponse.json({ error: 'Not allowed' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const batchRaw = searchParams.get('batchPsids');
    if (batchRaw !== null) {
      const psids = Array.from(
        new Set(
          batchRaw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        )
      ).slice(0, 100);

      if (psids.length === 0) {
        return NextResponse.json({ badges: {} });
      }

      const adSinceMs = Date.now() - 14 * 86400_000;
      const adSince = new Date(adSinceMs).toISOString();
      const commentSince = new Date(Date.now() - 30 * 86400_000).toISOString();

      const [refsRes, commentsRes] = await Promise.all([
        supabase
          .from('messenger_ad_referrals')
          .select('customer_psid, campaign_name, ad_title, clicked_at, created_at')
          .in('customer_psid', psids)
          .or(`clicked_at.gte.${adSince},and(clicked_at.is.null,created_at.gte.${adSince})`)
          .order('created_at', { ascending: false }),
        supabase
          .from('pancake_post_comments')
          .select('customer_psid')
          .in('customer_psid', psids)
          .gte('commented_at', commentSince),
      ]);

      const badges: Record<string, ChatThreadPancakeBadge> = {};
      const newestAdMsByPsid = new Map<string, number>();
      for (const p of psids) {
        badges[p] = { fromAd: false, adCampaignName: null, commentCount: 0 };
      }

      for (const r of refsRes.data || []) {
        const p = String(r.customer_psid);
        const entry = badges[p];
        if (!entry) continue;
        const clickMs = Date.parse(String(r.clicked_at || r.created_at));
        if (!Number.isFinite(clickMs) || clickMs < adSinceMs) continue;
        entry.fromAd = true;
        const prevMs = newestAdMsByPsid.get(p) ?? -Infinity;
        if (clickMs >= prevMs) {
          const label = r.campaign_name
            ? String(r.campaign_name)
            : r.ad_title
            ? String(r.ad_title)
            : null;
          if (label) {
            entry.adCampaignName = label;
            newestAdMsByPsid.set(p, clickMs);
          }
        }
      }

      for (const c of commentsRes.data || []) {
        const p = String(c.customer_psid);
        if (badges[p]) {
          badges[p].commentCount += 1;
        }
      }

      return NextResponse.json({ badges });
    }

    const psid = searchParams.get('psid')?.trim();
    if (!psid) {
      return NextResponse.json({ error: 'Specify psid or batchPsids.' }, { status: 400 });
    }

    const refresh = searchParams.get('refresh') === '1';
    const context = await getCustomerPancakeContext(supabase, psid, { refresh });
    return NextResponse.json({ context });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
