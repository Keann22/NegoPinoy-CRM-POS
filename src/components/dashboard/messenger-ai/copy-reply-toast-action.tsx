'use client';

import { ToastAction } from '@/components/ui/toast';

/**
 * After Apply / Edit the card leaves the list, and its Copy Reply button with it.
 * This puts the draft reply on the success toast so sales can still copy it for
 * Meta Business Suite.
 */
export function copyReplyToastAction(reply: string | null | undefined) {
  if (!reply) return undefined;
  return (
    <ToastAction
      altText="Copy the draft reply"
      onClick={() => {
        void navigator.clipboard?.writeText(reply).catch(() => undefined);
      }}
    >
      Copy reply
    </ToastAction>
  );
}
