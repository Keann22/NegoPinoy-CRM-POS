export type ValidatedRasterImage = {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  ext: 'jpg' | 'png' | 'webp';
};

export const MAX_RECEIPT_IMAGE_BYTES = 5 * 1024 * 1024;

const ALLOWED_DATA_URI_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

/**
 * Inspect magic bytes to verify a decoded buffer is a real JPEG, PNG, or WebP raster image.
 */
export function detectRasterImageMagic(bytes: Uint8Array): ValidatedRasterImage | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: 'jpg' };
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mimeType: 'image/png', ext: 'png' };
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mimeType: 'image/webp', ext: 'webp' };
  }
  return null;
}

export type ValidateReceiptImageResult =
  | {
      ok: true;
      mimeType: ValidatedRasterImage['mimeType'];
      ext: ValidatedRasterImage['ext'];
      bytes: Buffer;
      normalizedDataUri: string;
    }
  | { ok: false; error: string };

/**
 * Validate a base64 or data-URI receipt image payload for size, declared MIME, and raster magic bytes.
 */
export function validateReceiptImageBase64(
  imageBase64: unknown,
  maxBytes = MAX_RECEIPT_IMAGE_BYTES
): ValidateReceiptImageResult {
  if (typeof imageBase64 !== 'string' || !imageBase64.trim()) {
    return { ok: false, error: 'Missing photo' };
  }

  const trimmed = imageBase64.trim();
  let rawBase64 = trimmed;
  if (trimmed.startsWith('data:')) {
    const match = /^data:([^;]+);base64,([\s\S]*)$/i.exec(trimmed);
    if (!match) {
      return { ok: false, error: 'Unsupported or invalid image file. Please choose a JPG, PNG, or WebP photo.' };
    }
    const declaredMime = match[1].trim().toLowerCase();
    if (!ALLOWED_DATA_URI_MIMES.has(declaredMime)) {
      return { ok: false, error: 'Unsupported or invalid image file. Please choose a JPG, PNG, or WebP photo.' };
    }
    rawBase64 = match[2];
  }

  const bytes = Buffer.from(rawBase64, 'base64');
  if (bytes.length === 0) {
    return { ok: false, error: 'Empty or unreadable image file.' };
  }
  if (bytes.length > maxBytes) {
    return { ok: false, error: 'Photo is too large to upload. Please choose a smaller image.' };
  }

  const magic = detectRasterImageMagic(bytes);
  if (!magic) {
    return { ok: false, error: 'Unsupported or invalid image file. Please choose a JPG, PNG, or WebP photo.' };
  }

  return {
    ok: true,
    mimeType: magic.mimeType,
    ext: magic.ext,
    bytes,
    normalizedDataUri: `data:${magic.mimeType};base64,${bytes.toString('base64')}`,
  };
}
