import type { SupabaseClient } from '@supabase/supabase-js';
import type { Editor } from '@/lib/services/receipt-correction-service';
import { classifyTrackingCode } from '@/lib/pdd-tracking-classifier';
import { runGoogleVisionBase64, runTesseractBase64 } from '@/lib/receipt-ocr';
import { scanInnerParcelInPackage, uploadUnboxPhoto } from './pdd-photo-and-po-helpers';

export interface OuterStickerScanResult {
  outerPhotoPath: string;
  detectedCodes: string[];
  linkedCount: number;
  alreadyInBagCount: number;
  unmatchedCodes: string[];
  skippedMessages: string[];
}

export function extractChinaCodesFromStickerText(
  rawText: string,
  outerPhTrackingNo: string
): { exactCodes: string[]; partialFragments: string[] } {
  const outerClean = (outerPhTrackingNo || '').trim().toUpperCase();
  const sanitized = (rawText || '')
    .replace(/\b20\d{2}[/-]\d{1,2}[/-]\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ')
    .replace(/pdd\d{8,}/gi, ' ');

  const tokens = sanitized
    .split(/[\s|,;/\\()[\]{}<>"']+/)
    .map((t) => t.trim().replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, ''))
    .filter(Boolean);

  const exactSet = new Set<string>();
  const partialSet = new Set<string>();

  for (const tok of tokens) {
    const upper = tok.toUpperCase();
    if (!upper || upper === outerClean) continue;
    if (/^203-?A\d+/.test(upper)) continue;

    const cls = classifyTrackingCode(upper);
    if (cls.kind === 'china_express') {
      exactSet.add(cls.normalized);
      continue;
    }
    if (cls.kind === 'ph_waybill' || cls.kind === 'pdd_order') continue;

    const digits = upper.replace(/\D/g, '');
    if (digits.length >= 6 && /^[A-Z0-9]{6,22}$/.test(upper)) {
      if (outerClean && outerClean.includes(digits)) continue;
      partialSet.add(upper);
      // OCR often reads a marker-crossed "JT" prefix as "1" (e.g. 15543242498955 -> 5543242498955)
      if (/^\d{13,15}$/.test(upper)) {
        partialSet.add(upper.slice(1));
      }
    }
  }

  const partialFragments = Array.from(partialSet).filter(
    (frag) => !Array.from(exactSet).some((ex) => ex.includes(frag))
  );

  return {
    exactCodes: Array.from(exactSet),
    partialFragments,
  };
}

async function resolveUniquePartialTracking(
  supabase: SupabaseClient,
  fragment: string
): Promise<string | null> {
  const clean = fragment.replace(/[^A-Za-z0-9]/g, '');
  if (clean.length < 6) return null;

  const patterns = [`${clean}%`, `%${clean}`];
  if (clean.length >= 10) {
    patterns.push(`%${clean.slice(-8)}`);
  }
  if (clean.length >= 8) {
    patterns.push(`%${clean.slice(-6)}`);
  }
  // J&T stickers separate tracking #s with "|", which OCR often reads as a trailing "1".
  if (clean.endsWith('1') && clean.length >= 9) {
    const trimmedPipe = clean.slice(0, -1);
    patterns.push(`%${trimmedPipe.slice(-6)}`);
  }

  const orExpr = patterns.map((p) => `china_tracking_no.ilike.${p}`).join(',');
  const { data, error } = await supabase
    .from('inbound_parcels')
    .select('china_tracking_no, package_id, inbound_packages(status)')
    .or(orExpr)
    .not('china_tracking_no', 'is', null)
    .limit(12);

  if (error || !data) return null;

  const candidates = new Set<string>();
  for (const row of data as any[]) {
    const pkg = Array.isArray(row.inbound_packages) ? row.inbound_packages[0] : row.inbound_packages;
    const pkgStatus = pkg?.status;
    if (row.package_id && pkgStatus && !['in_transit', 'delivered'].includes(pkgStatus)) {
      continue;
    }
    const cn = String(row.china_tracking_no || '').trim();
    if (cn) candidates.add(cn);
  }

  return candidates.size === 1 ? Array.from(candidates)[0] : null;
}

async function linkCodeIntoBag(
  supabase: SupabaseClient,
  packageId: string,
  code: string,
  editor: Editor
): Promise<'linked' | 'already' | 'not_found' | { skipped: string }> {
  try {
    const res = await scanInnerParcelInPackage(supabase, { packageId, chinaTrackingNo: code }, editor);
    if (res.outcome === 'not_found') return 'not_found';
    // Sticker pre-linking is NOT a physical inner-box scan: keep scanned_at null until physical box scan
    if (res.outcome === 'auto_bound' && res.parcelId) {
      await supabase
        .from('inbound_parcels')
        .update({ scanned_at: null, updated_at: new Date().toISOString() })
        .eq('id', res.parcelId);
      return 'linked';
    }
    return 'already';
  } catch (e: unknown) {
    return { skipped: e instanceof Error ? e.message : `Could not link ${code}` };
  }
}

export async function scanOuterBagStickerAndLink(
  supabase: SupabaseClient,
  input: { packageId: string; imageBase64: string },
  editor: Editor
): Promise<OuterStickerScanResult> {
  const { data: pkg, error: pkgErr } = await supabase
    .from('inbound_packages')
    .select('id, ph_tracking_no, platform')
    .eq('id', input.packageId)
    .single();

  if (pkgErr || !pkg) throw new Error('Package not found.');
  if (pkg.platform === 'Shopee') {
    throw new Error('Outer sticker China-box OCR is only for PDD consolidated bags.');
  }

  const uploaded = await uploadUnboxPhoto(supabase, {
    base64: input.imageBase64,
    folder: `bag-${pkg.id}`,
  });

  await supabase
    .from('inbound_packages')
    .update({ outer_photo_path: uploaded.path, updated_at: new Date().toISOString() })
    .eq('id', pkg.id);

  let ocrText = await runGoogleVisionBase64(input.imageBase64);
  if (!ocrText || ocrText.trim().length < 8) {
    ocrText = await runTesseractBase64(input.imageBase64).catch(() => '');
  }

  const { exactCodes, partialFragments } = extractChinaCodesFromStickerText(
    ocrText || '',
    pkg.ph_tracking_no
  );

  let linkedCount = 0;
  let alreadyInBagCount = 0;
  const detectedCodes = [...exactCodes];
  const unmatchedCodes: string[] = [];
  const skippedMessages: string[] = [];
  const handledCodes = new Set<string>();

  for (const code of exactCodes) {
    handledCodes.add(code.toUpperCase());
    const outcome = await linkCodeIntoBag(supabase, pkg.id, code, editor);
    if (outcome === 'linked') linkedCount += 1;
    else if (outcome === 'already') alreadyInBagCount += 1;
    else if (outcome === 'not_found') unmatchedCodes.push(code);
    else skippedMessages.push(`${code}: ${outcome.skipped}`);
  }

  for (const frag of partialFragments) {
    const resolved = await resolveUniquePartialTracking(supabase, frag);
    if (!resolved || handledCodes.has(resolved.toUpperCase())) continue;
    handledCodes.add(resolved.toUpperCase());
    detectedCodes.push(resolved);
    const outcome = await linkCodeIntoBag(supabase, pkg.id, resolved, editor);
    if (outcome === 'linked') linkedCount += 1;
    else if (outcome === 'already') alreadyInBagCount += 1;
    else if (outcome === 'not_found') unmatchedCodes.push(resolved);
    else skippedMessages.push(`${resolved}: ${outcome.skipped}`);
  }

  return {
    outerPhotoPath: uploaded.path,
    detectedCodes,
    linkedCount,
    alreadyInBagCount,
    unmatchedCodes,
    skippedMessages,
  };
}
