'use client';

import { Check, ClipboardPlus, Eye, EyeOff, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { NotificationCategory, NotificationRecord } from '@/types/notifications.types';

const CATEGORY_LABEL: Record<Exclude<NotificationCategory, 'all'>, string> = {
  orders: 'Orders & Cancels',
  payments: 'Payments & Credit',
  returns: 'Returns & Shipping',
  inventory: 'Inventory',
  messages: 'Messages & Tasks',
};

const phtWhen = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

interface NotificationRowCardProps {
  item: NotificationRecord;
  promoting?: boolean;
  onOpen: (item: NotificationRecord) => void;
  onToggleRead: (item: NotificationRecord) => void;
  onPromoteToTask: (item: NotificationRecord) => void;
  onDelete: (id: string) => void;
}

export function NotificationRowCard({
  item,
  promoting,
  onOpen,
  onToggleRead,
  onPromoteToTask,
  onDelete,
}: NotificationRowCardProps) {
  return (
    <div
      className={cn(
        'group rounded-lg border p-3.5 transition-colors hover:bg-muted/40',
        !item.is_read && 'border-blue-200 bg-blue-50/40 dark:border-blue-900 dark:bg-blue-950/20',
        item.isActionable && !item.is_read && 'border-amber-300 bg-amber-50/40 dark:border-amber-900 dark:bg-amber-950/20',
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <button
          type="button"
          onClick={() => onOpen(item)}
          className="min-w-0 flex-1 text-left"
        >
          <div className="flex flex-wrap items-center gap-2">
            {!item.is_read && (
              <span className="h-2 w-2 shrink-0 rounded-full bg-blue-600" aria-label="Unread" />
            )}
            <span className={cn('text-sm font-semibold', item.is_read && 'text-muted-foreground')}>
              {item.title}
            </span>
            <Badge variant="secondary" className="text-[11px] font-normal">
              {CATEGORY_LABEL[item.category]}
            </Badge>
            {item.isActionable && (
              <Badge variant="outline" className="border-amber-400 text-[11px] text-amber-800 dark:text-amber-300">
                Action needed
              </Badge>
            )}
          </div>
          <p className={cn('mt-1 text-sm', item.is_read ? 'text-muted-foreground/80' : 'text-muted-foreground')}>
            {item.message}
          </p>
          <p className="mt-1.5 text-xs text-muted-foreground/70">{phtWhen(item.created_at)}</p>
        </button>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            disabled={promoting}
            onClick={() => onPromoteToTask(item)}
            title="Add to My Tasks"
          >
            <ClipboardPlus className="mr-1.5 h-3.5 w-3.5" />
            {promoting ? 'Adding…' : 'Add to My Tasks'}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onToggleRead(item)}
            title={item.is_read ? 'Mark unread' : 'Mark read'}
          >
            {item.is_read ? (
              <><EyeOff className="mr-1 h-3.5 w-3.5" />Unread</>
            ) : (
              <><Check className="mr-1 h-3.5 w-3.5" />Read</>
            )}
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-8 w-8 text-muted-foreground hover:text-destructive"
            onClick={() => onDelete(item.id)}
            aria-label="Delete notification"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onOpen(item)}>
            <Eye className="mr-1 h-3.5 w-3.5" />Details
          </Button>
        </div>
      </div>
    </div>
  );
}
