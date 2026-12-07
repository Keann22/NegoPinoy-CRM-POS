'use client';

import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Loader2, Sparkles } from 'lucide-react';

interface PddStickerScanButtonProps {
  onScanSticker: (imageBase64: string) => Promise<unknown>;
  label?: string;
  className?: string;
  size?: 'sm' | 'default';
}

function readAsStickerJpeg(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read sticker photo'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image'));
      img.onload = () => {
        const maxDim = 1600;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable'));
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function PddStickerScanButton({
  onScanSticker,
  label = 'Snap Outer Sticker & Load Contents',
  className,
  size = 'default',
}: PddStickerScanButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [scanning, setScanning] = useState(false);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setScanning(true);
    try {
      const dataUrl = await readAsStickerJpeg(file);
      await onScanSticker(dataUrl);
    } catch {
      // Errors are surfaced via usePddUnbox banner
    } finally {
      setScanning(false);
    }
  };

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFile}
        className="hidden"
      />
      <Button
        type="button"
        size={size}
        disabled={scanning}
        onClick={() => inputRef.current?.click()}
        className={className || 'h-10 bg-indigo-600 hover:bg-indigo-700 font-semibold'}
      >
        {scanning ? (
          <Loader2 className="w-4 h-4 animate-spin mr-1.5" />
        ) : (
          <Sparkles className="w-4 h-4 mr-1.5" />
        )}
        {scanning ? 'Reading sticker...' : label}
      </Button>
    </>
  );
}
