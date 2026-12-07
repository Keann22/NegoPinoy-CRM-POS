import type { SupabaseClient } from '@supabase/supabase-js';
import type { Editor } from '@/lib/services/receipt-correction-service';
import { classifyTrackingCode } from '@/lib/pdd-tracking-classifier';
import { runGoogleVisionBase64, runTesseractBase64 } from '@/lib/receipt-ocr';
import { scanInnerParcelInPackage, uploadUnboxPhoto } from './pdd-photo-and-po-helpers';
import {
  findKnownCodesInText,
  loadBoxCandidates,
  matchScannedCode,
  normalizeBoxCode,
} from './pdd-box-code-matcher';

export interface OuterStickerScanResult {
  outerPhotoPath: string;
  detectedCodes: string[];
  linkedCount: number;
  alreadyInBagCount: number;
  unmatchedCodes: string[];
  /** Box numbers printed on the sticker that no open PO has yet (to link by hand). */
  unknownCodes: string[];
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

const PRINTED_BOX_RE = /(?:JT|YT|SF|ZT|ST|YD|JD)\d{11,16}|98\d{11}|\d{14,15}/g;

/**
 * China box numbers printed on the sticker that aren't known yet. OCR glues them
 * together, so known numbers are cut out first and the rest is read greedily.
 */
export function extractUnknownPrintedCodes(
  rawText: string,
  knownFound: string[],
  outerPhTrackingNo: string
): string[] {
  const outer = normalizeBoxCode(outerPhTrackingNo);
  const known = knownFound.map(normalizeBoxCode);
  const out = new Set<string>();
  for (const line of (rawText || '').toUpperCase().split(/\r?\n/)) {
    let compact = normalizeBoxCode(line.replace(/pdd\d{8,}/gi, ' '));
    if (!compact || compact.includes(outer)) continue;
    for (const k of known) compact = compact.split(k).join('|');
    for (const m of compact.match(PRINTED_BOX_RE) || []) {
      // Skip a printed number that is a known box read with one slip.
      if (classifyTrackingCode(m).kind === 'china_express' && !matchScannedCode(m, knownFound)) out.add(m);
    }
  }
  return Array.from(out);
}

async function linkCodeIntoBag(
  supabase: SupabaseClient,
  packageId: string,
  code: string,
  editor: Editor
): Promise<'linked' | 'already' | 'not_found' | { skipped: string }> {
  try {
    const res = await scanInnerParcelInPackage(
      supabase,
      { packageId, chinaTrackingNo: code, source: 'sticker' },
      editor
    );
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

  const { exactCodes } = extractChinaCodesFromStickerText(ocrText || '', pkg.ph_tracking_no);
  // OCR drops the "|" between printed numbers and glues them together, so also look
  // for every box number we know inside the text (allowing one misread character).
  const candidates = await loadBoxCandidates(supabase, pkg.id);
  const knownInText = findKnownCodesInText(ocrText || '', candidates);
  const toLink = Array.from(
    new Map([...knownInText, ...exactCodes].map((c) => [normalizeBoxCode(c), c])).values()
  );

  let linkedCount = 0;
  let alreadyInBagCount = 0;
  const detectedCodes = [...toLink];
  const unmatchedCodes: string[] = [];
  const skippedMessages: string[] = [];

  for (const code of toLink) {
    const outcome = await linkCodeIntoBag(supabase, pkg.id, code, editor);
    if (outcome === 'linked') linkedCount += 1;
    else if (outcome === 'already') alreadyInBagCount += 1;
    else if (outcome === 'not_found') unmatchedCodes.push(code);
    else skippedMessages.push(`${code}: ${outcome.skipped}`);
  }

  const unknownCodes = Array.from(
    new Set([
      ...unmatchedCodes,
      ...extractUnknownPrintedCodes(ocrText || '', knownInText, pkg.ph_tracking_no),
    ])
  ).filter((c) => !knownInText.some((k) => normalizeBoxCode(k) === normalizeBoxCode(c)));

  return {
    outerPhotoPath: uploaded.path,
    detectedCodes,
    linkedCount,
    alreadyInBagCount,
    unmatchedCodes,
    unknownCodes,
    skippedMessages,
  };
}
