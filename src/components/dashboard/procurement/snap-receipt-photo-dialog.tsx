'use client';

import { useEffect, useState } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { SnapReceiptPhotoSigned } from '@/types';

export function SnapReceiptPhotoDialog({
  open,
  title,
  photos,
  loading,
  onClose,
}: {
  open: boolean;
  title: string;
  photos: SnapReceiptPhotoSigned[];
  loading: boolean;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (open) setIndex(0);
  }, [open, title]);

  const active = photos[index] || null;

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <span>{title}</span>
            {active?.signedUrl && (
              <a
                href={active.signedUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-normal text-indigo-700 hover:underline"
              >
                Open full image <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </DialogTitle>
        </DialogHeader>

        {photos.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {photos.map((p, i) => (
              <Button
                key={p.id}
                type="button"
                size="sm"
                variant={i === index ? 'default' : 'outline'}
                onClick={() => setIndex(i)}
              >
                Photo {i + 1}
              </Button>
            ))}
          </div>
        )}

        <div className="flex min-h-[260px] items-center justify-center rounded-md border bg-slate-50 p-2">
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-5 w-5 animate-spin" /> Loading receipt photo…
            </div>
          ) : active?.signedUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={active.signedUrl}
              alt={`Receipt photo ${index + 1}`}
              className="max-h-[70vh] w-auto rounded object-contain"
            />
          ) : (
            <p className="text-sm text-slate-500">
              {active?.error ? `Photo unreadable: ${active.error}` : 'No photo available.'}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
