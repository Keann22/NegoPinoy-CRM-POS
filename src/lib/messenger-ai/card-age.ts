export type CardAgeTone = 'muted' | 'amber' | 'rose';

export interface CardAgeInfo {
  label: string;
  days: number;
  tone: CardAgeTone;
}

export function formatManilaDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Unknown time';
  const ms = new Date(iso).getTime();
  if (!Number.isFinite(ms)) return 'Unknown time';
  return new Date(ms).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatCardAge(iso: string | null | undefined, nowMs = Date.now()): CardAgeInfo | null {
  if (!iso) return null;
  const parsedMs = new Date(iso).getTime();
  if (!Number.isFinite(parsedMs)) return null;
  const diffMs = Math.max(0, nowMs - parsedMs);
  if (diffMs < 60_000) return { label: 'just now', days: 0, tone: 'muted' };
  if (diffMs < 3_600_000) {
    return { label: `${Math.floor(diffMs / 60_000)}m ago`, days: 0, tone: 'muted' };
  }
  if (diffMs < 86_400_000) {
    return { label: `${Math.floor(diffMs / 3_600_000)}h ago`, days: 0, tone: 'muted' };
  }
  const days = Math.floor(diffMs / 86_400_000);
  return {
    label: `${days}d ago`,
    days,
    tone: days >= 3 ? 'rose' : 'amber',
  };
}
