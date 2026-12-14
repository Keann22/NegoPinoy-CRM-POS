'use client';

import { useEffect, useState } from 'react';
import { GALLERY_IMAGE_ACCEPT, shouldBypassMobilePhotoPicker } from '@/lib/receipt-image';

/**
 * Returns `undefined` on Android/Huawei/HarmonyOS to bypass Chrome's slow MediaStore
 * Photo Picker, and `GALLERY_IMAGE_ACCEPT` on iOS/Desktop.
 */
export function useGalleryImageAccept(): string | undefined {
  const [bypass, setBypass] = useState(false);

  useEffect(() => {
    if (typeof navigator !== 'undefined') {
      setBypass(shouldBypassMobilePhotoPicker(navigator.userAgent));
    }
  }, []);

  return bypass ? undefined : GALLERY_IMAGE_ACCEPT;
}
