'use client';

import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Camera, Loader2, X } from 'lucide-react';

export interface UploadedProofPhoto {
  path: string;
  url: string;
}

interface PddPhotoCaptureButtonProps {
  folder: string;
  photos: UploadedProofPhoto[];
  onUploaded: (photo: UploadedProofPhoto) => void;
  onRemove?: (path: string) => void;
  label?: string;
  required?: boolean;
  compact?: boolean;
}

async function compressImageToDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const maxDim = 1280;
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.78);
}

export function PddPhotoCaptureButton({
  folder,
  photos,
  onUploaded,
  onRemove,
  label = 'Take Proof Photo',
  required = false,
  compact = false,
}: PddPhotoCaptureButtonProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    setErr(null);
    try {
      const base64 = await compressImageToDataUrl(file);
      const res = await fetch('/api/inventory/pdd/photos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base64, folder, fileName: file.name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed');
      onUploaded({ path: data.path, url: data.signedUrl || '' });
    } catch (error: unknown) {
      setErr(error instanceof Error ? error.message : 'Photo upload failed');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-2">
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
        variant={required && photos.length === 0 ? 'destructive' : 'outline'}
        size={compact ? 'sm' : 'default'}
        disabled={uploading}
        onClick={() => inputRef.current?.click()}
        className={compact ? 'h-9' : 'w-full h-11 font-semibold'}
      >
        {uploading ? (
          <Loader2 className="w-4 h-4 mr-2 animate-spin" />
        ) : (
          <Camera className="w-4 h-4 mr-2" />
        )}
        {uploading ? 'Compressing & Uploading...' : label}
        {required && photos.length === 0 && !uploading ? ' (Required)' : ''}
      </Button>

      {err && <p className="text-xs text-red-600">{err}</p>}

      {photos.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {photos.map((p) => (
            <div key={p.path} className="relative w-16 h-16 rounded-lg overflow-hidden border bg-slate-100">
              {p.url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.url} alt="Proof" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-[10px] text-muted-foreground">
                  Saved
                </div>
              )}
              {onRemove && (
                <button
                  type="button"
                  onClick={() => onRemove(p.path)}
                  className="absolute top-0.5 right-0.5 bg-black/70 text-white rounded-full p-0.5"
                  aria-label="Remove photo"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
