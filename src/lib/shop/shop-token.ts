/**
 * Server-only HMAC-SHA256 token signer & verifier for Messenger `/shop` links.
 * Never import this file from client components.
 */
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import type { ShopTokenPayload } from '@/types';

const DEFAULT_SHOP_BASE_URL = 'https://nego-pinoy-crm-pos.vercel.app';

function getSigningKey(): Buffer | null {
  const explicit = process.env.SHOP_LINK_SECRET?.trim();
  if (explicit) {
    return createHash('sha256').update(explicit).digest();
  }
  const fallbackSecret = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!fallbackSecret) return null;
  return createHash('sha256').update(`np-shop-link:${fallbackSecret}`).digest();
}

export function signShopToken(
  payload: Omit<ShopTokenPayload, 'exp'>,
  ttlDays = 7,
  nowSec = Math.floor(Date.now() / 1000)
): string {
  const key = getSigningKey();
  if (!key) {
    throw new Error('Shop link signing secret is not configured.');
  }
  const full: ShopTokenPayload = {
    p: String(payload.p || '').trim(),
    ...(payload.c ? { c: String(payload.c).trim() } : {}),
    ...(payload.a ? { a: String(payload.a).trim() } : {}),
    ...(payload.n ? { n: String(payload.n).trim().slice(0, 80) } : {}),
    s: payload.s === 'bot' ? 'bot' : 'sales',
    exp: nowSec + Math.max(1, Math.round(ttlDays)) * 86400,
  };
  if (!full.p) {
    throw new Error('PSID is required to sign a shop link token.');
  }
  const body = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = createHmac('sha256', key).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyShopToken(
  token: string | null | undefined,
  nowSec = Math.floor(Date.now() / 1000)
): ShopTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const key = getSigningKey();
  if (!key) return null;

  const expectedSig = createHmac('sha256', key).update(parts[0]).digest();
  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(parts[1], 'base64url');
  } catch {
    return null;
  }
  if (actualSig.length !== expectedSig.length || !timingSafeEqual(actualSig, expectedSig)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as Partial<ShopTokenPayload>;
    if (!parsed || typeof parsed.p !== 'string' || !parsed.p.trim()) return null;
    if (typeof parsed.exp !== 'number' || !Number.isFinite(parsed.exp) || parsed.exp < nowSec) {
      return null;
    }
    return {
      p: parsed.p.trim(),
      c: typeof parsed.c === 'string' && parsed.c.trim() ? parsed.c.trim() : undefined,
      a: typeof parsed.a === 'string' && parsed.a.trim() ? parsed.a.trim() : undefined,
      n: typeof parsed.n === 'string' && parsed.n.trim() ? parsed.n.trim() : undefined,
      s: parsed.s === 'bot' ? 'bot' : 'sales',
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function resolveShopBaseUrl(overrideUrl?: string | null): string {
  const candidates = [
    overrideUrl,
    process.env.NEXT_PUBLIC_SHOP_BASE_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : null,
  ];
  for (const raw of candidates) {
    const clean = String(raw || '').trim().replace(/\/+$/, '');
    if (clean && /^https?:\/\//i.test(clean)) return clean;
  }
  return DEFAULT_SHOP_BASE_URL;
}

export function buildSignedShopUrl(opts: {
  productId?: string | null;
  psid?: string | null;
  customerId?: string | null;
  agentId?: string | null;
  agentName?: string | null;
  source: 'sales' | 'bot';
  baseUrl?: string | null;
}): string {
  const base = resolveShopBaseUrl(opts.baseUrl);
  const path = opts.productId
    ? `/shop/p/${encodeURIComponent(opts.productId.trim())}`
    : '/shop';
  const cleanPsid = opts.psid?.trim();
  if (!cleanPsid) {
    return `${base}${path}`;
  }
  const token = signShopToken({
    p: cleanPsid,
    c: opts.customerId || undefined,
    a: opts.agentId || undefined,
    n: opts.agentName || undefined,
    s: opts.source,
  });
  return `${base}${path}?t=${encodeURIComponent(token)}`;
}

export function signShopOrderReceiptToken(
  orderCode: string,
  ttlDays = 14,
  nowSec = Math.floor(Date.now() / 1000)
): string {
  const key = getSigningKey();
  if (!key) {
    throw new Error('Shop link signing secret is not configured.');
  }
  const cleanCode = String(orderCode || '').trim().toUpperCase();
  if (!cleanCode) {
    throw new Error('orderCode is required to sign a receipt token.');
  }
  const payload = {
    o: cleanCode,
    exp: nowSec + Math.max(1, Math.round(ttlDays)) * 86400,
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', key).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyShopOrderReceiptToken(
  receiptToken: string | null | undefined,
  orderCode: string,
  nowSec = Math.floor(Date.now() / 1000)
): boolean {
  if (!receiptToken || typeof receiptToken !== 'string') return false;
  const parts = receiptToken.trim().split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  const key = getSigningKey();
  if (!key) return false;

  const expectedSig = createHmac('sha256', key).update(parts[0]).digest();
  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(parts[1], 'base64url');
  } catch {
    return false;
  }
  if (actualSig.length !== expectedSig.length || !timingSafeEqual(actualSig, expectedSig)) {
    return false;
  }

  try {
    const parsed = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as {
      o?: unknown;
      exp?: unknown;
    };
    const expectedCode = String(orderCode || '').trim().toUpperCase();
    if (!expectedCode || parsed.o !== expectedCode) return false;
    if (typeof parsed.exp !== 'number' || !Number.isFinite(parsed.exp) || parsed.exp < nowSec) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
