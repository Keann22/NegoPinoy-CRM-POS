import type { SupabaseClient } from '@supabase/supabase-js';
import type { UnboxSearchProduct } from '@/types';

export async function searchReceivableProducts(
  supabase: SupabaseClient,
  query: string
): Promise<UnboxSearchProduct[]> {
  // Characters that break PostgREST's or=(...) filter (e.g. "rice cooker, 1.8L") are dropped.
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/[,()*%\\:"']/g, ''))
    .filter(Boolean);
  let req = supabase
    .from('products')
    .select('id, name, variant_name, sku, images, assembly_recipe')
    .not('name', 'ilike', '[DELETED]%')
    .order('name', { ascending: true });

  if (tokens.length > 0) {
    const longest = [...tokens].sort((a, b) => b.length - a.length)[0];
    req = req.or(`name.ilike.%${longest}%,variant_name.ilike.%${longest}%,sku.ilike.%${longest}%`).limit(120);
  } else {
    req = req.limit(40);
  }

  const { data: rows, error } = await req;
  if (error) throw error;

  const matched = (rows || []).filter((r: any) => {
    if (tokens.length === 0) return true;
    const hay = `${r.name || ''} ${r.variant_name || ''} ${r.sku || ''}`.toLowerCase();
    return tokens.every((t) => hay.includes(t));
  });

  if (matched.length === 0) return [];
  const candidateIds = matched.map((r: any) => r.id);
  const { data: childRows, error: childErr } = await supabase
    .from('products')
    .select('parent_id')
    .in('parent_id', candidateIds)
    .not('name', 'ilike', '[DELETED]%');
  if (childErr) throw childErr;

  const parentIds = new Set((childRows || []).map((c: any) => c.parent_id).filter(Boolean));
  return matched
    .filter((r: any) => !parentIds.has(r.id) && !(Array.isArray(r.assembly_recipe) && r.assembly_recipe.length > 0))
    .slice(0, 25)
    .map((r: any) => ({
      id: r.id,
      name: r.name,
      variantName: r.variant_name || null,
      sku: r.sku || null,
      imageUrl: Array.isArray(r.images) && r.images[0] ? r.images[0] : null,
    }));
}
