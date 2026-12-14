// Browser-side helpers for picking, validating, and downscaling receipt photos.

export const GALLERY_IMAGE_ACCEPT = "image/jpeg,image/png,image/webp";

const IMAGE_EXTENSIONS = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "heic",
  "heif",
  "gif",
  "bmp",
  "avif",
]);

/**
 * On Android / Huawei EMUI / HarmonyOS Chromium, a pure-image `accept` attribute
 * triggers Chrome's MediaStore Photo Picker, which can stall for minutes on
 * large photo libraries. Omitting `accept` routes directly to the fast native
 * system chooser (`ACTION_GET_CONTENT`).
 */
export const shouldBypassMobilePhotoPicker = (userAgent: string): boolean =>
  /Android|HarmonyOS|OpenHarmony|Huawei/i.test(userAgent);

/**
 * Client-side filter for files returned by the native system chooser when
 * `accept` is omitted on Android/Huawei/HarmonyOS.
 */
export const isLikelyReceiptImage = (file: { type?: string; name?: string }): boolean => {
  const type = (file.type || "").trim().toLowerCase();
  if (type === "image/svg+xml") return false;
  if (type.startsWith("image/")) return true;
  if (type && type !== "application/octet-stream") return false;

  const name = (file.name || "").trim().toLowerCase();
  if (!name) return false;
  const match = /\.([a-z0-9]+)$/.exec(name);
  if (!match) return true;
  return IMAGE_EXTENSIONS.has(match[1]);
};

export const fileToDataUri = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

const MAX_DIM = 1600;
const JPEG_QUALITY = 0.7;

// Phone photos are several MB; shrink to a JPEG the reader still handles well.
export const downscaleImage = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, MAX_DIM / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("no canvas context"));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/jpeg", JPEG_QUALITY));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("image load failed"));
    };
    img.src = url;
  });

const MAX_FALLBACK_IMAGE_BYTES = 3 * 1024 * 1024;
const SAFE_FALLBACK_MIME_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);

export const receiptFileToDataUri = async (file: File): Promise<string> => {
  try {
    return await downscaleImage(file);
  } catch (err: unknown) {
    const mime = (file.type || "").trim().toLowerCase();
    if (
      err instanceof Error &&
      err.message === "no canvas context" &&
      SAFE_FALLBACK_MIME_TYPES.has(mime) &&
      file.size > 0 &&
      file.size <= MAX_FALLBACK_IMAGE_BYTES
    ) {
      return fileToDataUri(file);
    }
    throw new Error("This file is not a readable photo. Please choose a JPG, PNG, or WebP receipt image.");
  }
};
