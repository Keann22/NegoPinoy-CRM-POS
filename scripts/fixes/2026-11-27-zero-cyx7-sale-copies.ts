import fs from 'fs';
import { createClient } from '@supabase/supabase-js';
import { applyPhysicalShelfCount } from '@/lib/services/inventory/inventory-guardian-action-service';

const env = Object.fromEntries(fs.readFileSync('.env.local', 'utf8').split(/\r?\n/).filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]; }));
const sb = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const IDS = ['958f2537-ac26-4649-bd62-f232f0916c3e', '8e784cb7-289f-4106-8d53-ac4c61ee7160', '98522bfb-eaca-4abb-85f5-de93bd612c15', 'c376e29d-1ca7-45e2-96f3-abdc3700d7b7', 'c7b1486b-99f0-4113-ad98-bd8b6e2059fa'];
const DRY = process.argv.includes('--dry');

async function snap() {
  const { data: products } = await sb.from('products').select('id, name, stock_level, shelf_stock').in('id', IDS);
  const { data: units } = await sb.from('product_warehouse_stock').select('product_id, warehouse_id, stock_level').in('product_id', IDS);
  return { products, units };
}

(async () => {
  const before = await snap();
  if (before.products?.some((p) => !p.name.startsWith('[DELETED] CYX7 STRAINER'))) throw new Error('unexpected product');
  console.log(JSON.stringify(before.products));
  if (DRY) return;
  fs.writeFileSync('scripts/reports/2026-11-27-cyx7-sale-copies-zero-backup.json', JSON.stringify({ at: new Date().toISOString(), before }, null, 2));
  for (const id of IDS) {
    await applyPhysicalShelfCount(sb, { productId: id, physicalShelfCount: 0, actorName: 'Keneth Ornos', notes: 'Cleared: deleted duplicate SALE variant (the pieces are counted on the live CYX7 STRAINER size). Owner 2026-11-27.' });
  }
  const after = await snap();
  console.log(JSON.stringify(after));
})();
