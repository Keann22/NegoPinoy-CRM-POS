import assert from 'node:assert/strict';
import {
  GALLERY_IMAGE_ACCEPT,
  isLikelyReceiptImage,
  shouldBypassMobilePhotoPicker,
} from '@/lib/receipt-image';
import {
  detectRasterImageMagic,
  validateReceiptImageBase64,
} from '@/lib/receipt-image-validation';

// 1. Mobile photo picker bypass detection
{
  const huaweiPura70Chrome =
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  const huaweiBrowser =
    'Mozilla/5.0 (Linux; Android 12; HBN-LX9; HMSCore 6.13.0.301) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.5735.196 HuaweiBrowser/15.0.0.301 Mobile Safari/537.36';
  const harmonyOsNext =
    'Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36 ArkWeb/4.1.6.1 Mobile';
  const genericAndroidChrome =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  const iphoneSafari =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
  const windowsChrome =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const macChrome =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  assert.equal(shouldBypassMobilePhotoPicker(huaweiPura70Chrome), true);
  assert.equal(shouldBypassMobilePhotoPicker(huaweiBrowser), true);
  assert.equal(shouldBypassMobilePhotoPicker(harmonyOsNext), true);
  assert.equal(shouldBypassMobilePhotoPicker(genericAndroidChrome), true);
  assert.equal(shouldBypassMobilePhotoPicker(iphoneSafari), false);
  assert.equal(shouldBypassMobilePhotoPicker(windowsChrome), false);
  assert.equal(shouldBypassMobilePhotoPicker(macChrome), false);
  assert.equal(GALLERY_IMAGE_ACCEPT.includes('*'), false);
  assert.equal(GALLERY_IMAGE_ACCEPT.includes('heic'), false);
  assert.equal(GALLERY_IMAGE_ACCEPT.includes('heif'), false);
  assert.equal(GALLERY_IMAGE_ACCEPT.includes('image/jpeg'), true);
  assert.equal(GALLERY_IMAGE_ACCEPT.includes('image/png'), true);
  assert.equal(GALLERY_IMAGE_ACCEPT.includes('image/webp'), true);
}

// 2. Receipt image filtering
{
  // Standard image MIME types
  assert.equal(isLikelyReceiptImage({ type: 'image/jpeg', name: 'receipt.jpg' }), true);
  assert.equal(isLikelyReceiptImage({ type: 'image/png', name: 'receipt.png' }), true);
  assert.equal(isLikelyReceiptImage({ type: 'image/heic', name: 'IMG_1234.HEIC' }), true);
  assert.equal(isLikelyReceiptImage({ type: 'image/webp', name: 'scan.webp' }), true);

  // Empty or generic octet-stream MIME with image extensions (common from Android ACTION_GET_CONTENT)
  assert.equal(isLikelyReceiptImage({ type: '', name: 'IMG_20261214_105500.JPG' }), true);
  assert.equal(isLikelyReceiptImage({ type: 'application/octet-stream', name: 'photo.heic' }), true);

  // Extensionless Android content:// URI names
  assert.equal(isLikelyReceiptImage({ type: '', name: '1000045123' }), true);
  assert.equal(isLikelyReceiptImage({ type: 'application/octet-stream', name: '1000045123' }), true);

  // Rejected non-image MIME types and extensions
  assert.equal(isLikelyReceiptImage({ type: 'image/svg+xml', name: 'logo.svg' }), false);
  assert.equal(isLikelyReceiptImage({ type: '', name: '' }), false);
  assert.equal(isLikelyReceiptImage({ type: 'application/pdf', name: 'invoice.pdf' }), false);
  assert.equal(isLikelyReceiptImage({ type: 'video/mp4', name: 'clip.mp4' }), false);
  assert.equal(isLikelyReceiptImage({ type: '', name: 'statement.pdf' }), false);
  assert.equal(isLikelyReceiptImage({ type: '', name: 'video.mp4' }), false);
  assert.equal(isLikelyReceiptImage({ type: 'application/octet-stream', name: 'orders.xlsx' }), false);
}

// 3. Server-side raster magic-byte validation
{
  const jpegBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
  const webpBytes = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);

  assert.deepEqual(detectRasterImageMagic(jpegBytes), { mimeType: 'image/jpeg', ext: 'jpg' });
  assert.deepEqual(detectRasterImageMagic(pngBytes), { mimeType: 'image/png', ext: 'png' });
  assert.deepEqual(detectRasterImageMagic(webpBytes), { mimeType: 'image/webp', ext: 'webp' });

  const jpegB64 = Buffer.from(jpegBytes).toString('base64');
  const pngB64 = Buffer.from(pngBytes).toString('base64');
  const webpB64 = Buffer.from(webpBytes).toString('base64');

  const okRawJpeg = validateReceiptImageBase64(jpegB64);
  assert.equal(okRawJpeg.ok, true);
  if (okRawJpeg.ok) {
    assert.equal(okRawJpeg.mimeType, 'image/jpeg');
    assert.equal(okRawJpeg.ext, 'jpg');
    assert.equal(okRawJpeg.normalizedDataUri, `data:image/jpeg;base64,${jpegB64}`);
  }

  const okPng = validateReceiptImageBase64(`data:image/png;base64,${pngB64}`);
  assert.equal(okPng.ok, true);
  if (okPng.ok) assert.equal(okPng.ext, 'png');

  const okWebp = validateReceiptImageBase64(`data:image/webp;base64,${webpB64}`);
  assert.equal(okWebp.ok, true);
  if (okWebp.ok) assert.equal(okWebp.ext, 'webp');

  // Reject spoofed MIME, PDF, SVG, HEIC/ftyp, empty, and oversized payloads
  const pdfB64 = Buffer.from('%PDF-1.7\n').toString('base64');
  const svgB64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64');
  const heicBytes = Uint8Array.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);
  const heicB64 = Buffer.from(heicBytes).toString('base64');

  assert.equal(validateReceiptImageBase64(pdfB64).ok, false);
  assert.equal(validateReceiptImageBase64(`data:image/jpeg;base64,${pdfB64}`).ok, false);
  assert.equal(validateReceiptImageBase64(`data:image/svg+xml;base64,${svgB64}`).ok, false);
  assert.equal(validateReceiptImageBase64(`data:image/jpeg;base64,${heicB64}`).ok, false);
  assert.equal(validateReceiptImageBase64('').ok, false);
  assert.equal(validateReceiptImageBase64(null).ok, false);
  assert.equal(validateReceiptImageBase64(`data:image/jpeg;base64,${jpegB64}`, 4).ok, false);
}

console.log('receipt-image-filter.test.ts: all assertions passed');
