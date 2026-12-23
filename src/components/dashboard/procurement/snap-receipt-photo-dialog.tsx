'use client';

import { useEffect, useState } from 'react';
import { ExternalLink, Loader2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { SnapReceiptPhotoSigned } from '@/types';

export function SnapReceiptPhotoDialog({
  open,
  title,
  photos,
  loading,
  deletingPhotoId = null,
  canDeletePhoto,
  onDeletePhoto,
  onClose,
}: {
  open: boolean;
  title: string;
  photos: SnapReceiptPhotoSigned[];
  loading: boolean;
  deletingPhotoId?: string | null;
  canDeletePhoto?: (photoId: string) => boolean;
  onDeletePhoto?: (photoId: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (open) {
      setIndex(0);
      setConfirming(false);
    }
  }, [open, title]);

  useEffect(() => {
    setConfirming(false);
    if (photos.length > 0 && index >= photos.length) {
      setIndex(photos.length - 1);
    }
  }, [photos.length, index]);

  const active = photos[index] || null;
  const deletingActive = !!active && deletingPhotoId === active.id;
  const canRemoveActive = !!active && !!onDeletePhoto && (!canDeletePhoto || canDeletePhoto(active.id));

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && !deletingPhotoId && onClose()}>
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

        {(photos.length > 1 || canRemoveActive) && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {photos.length > 1 &&
                photos.map((p, i) => (
                  <Button
                    key={p.id}
                    type="button"
                    size="sm"
                    variant={i === index ? 'default' : 'outline'}
                    disabled={!!deletingPhotoId}
                    onClick={() => setIndex(i)}
                  >
                    Photo {i + 1}
                  </Button>
                ))}
            </div>
            {canRemoveActive && !confirming && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 border-red-200 text-xs text-red-600 hover:bg-red-50 hover:text-red-700"
                disabled={!!deletingPhotoId}
                onClick={() => setConfirming(true)}
              >
                <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                Remove photo
              </Button>
            )}
          </div>
        )}

        {canRemoveActive && active && confirming && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
            <span>Remove Photo {index + 1} and its pending purchase items?</span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="destructive"
                className="h-7 px-2.5 text-xs"
                disabled={deletingActive}
                onClick={async () => {
                  const ok = await onDeletePhoto(active.id);
                  if (ok) setConfirming(false);
                }}
              >
                {deletingActive && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                Remove
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                disabled={deletingActive}
                onClick={() => setConfirming(false)}
              >
                Cancel
              </Button>
            </div>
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
