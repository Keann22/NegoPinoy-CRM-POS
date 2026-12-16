'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { ShopCartClientItem } from '@/types';

const CART_STORAGE_KEY = 'np_shop_cart_v1';
const TOKEN_SESSION_KEY = 'np_shop_token_v1';
const TOKEN_LOCAL_KEY = 'np_shop_token_v2';
const TOKEN_TTL_MS = 7 * 86400_000;

interface StoredTokenRecord {
  token: string;
  savedAt: number;
}

function readStoredToken(): string | null {
  try {
    const sess = sessionStorage.getItem(TOKEN_SESSION_KEY);
    if (sess) return sess;
    const rawLocal = localStorage.getItem(TOKEN_LOCAL_KEY);
    if (!rawLocal) return null;
    const parsed = JSON.parse(rawLocal) as Partial<StoredTokenRecord>;
    if (
      parsed?.token &&
      typeof parsed.savedAt === 'number' &&
      Date.now() - parsed.savedAt < TOKEN_TTL_MS
    ) {
      sessionStorage.setItem(TOKEN_SESSION_KEY, parsed.token);
      return parsed.token;
    }
    localStorage.removeItem(TOKEN_LOCAL_KEY);
  } catch {
    // Ignore storage failures in private browsing or restricted WebViews
  }
  return null;
}

function persistToken(token: string): void {
  try {
    sessionStorage.setItem(TOKEN_SESSION_KEY, token);
  } catch {
    // Ignore sessionStorage failures
  }
  try {
    const record: StoredTokenRecord = { token, savedAt: Date.now() };
    localStorage.setItem(TOKEN_LOCAL_KEY, JSON.stringify(record));
  } catch {
    // Ignore localStorage failures
  }
}

interface ShopCartContextValue {
  items: ShopCartClientItem[];
  token: string | null;
  cartCount: number;
  cartSubtotal: number;
  addItem: (item: ShopCartClientItem) => void;
  updateQty: (productId: string, quantity: number) => void;
  removeItem: (productId: string) => void;
  clearCart: () => void;
  withToken: (path: string) => string;
}

const ShopCartContext = createContext<ShopCartContextValue | null>(null);

export function ShopCartProvider({ children }: { children: React.ReactNode }) {
  const searchParams = useSearchParams();
  const urlToken = searchParams.get('t');

  const [items, setItems] = useState<ShopCartClientItem[]>([]);
  const [token, setToken] = useState<string | null>(urlToken);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const rawCart = localStorage.getItem(CART_STORAGE_KEY);
      if (rawCart) {
        const parsed = JSON.parse(rawCart);
        if (Array.isArray(parsed)) setItems(parsed);
      }
    } catch {
      // Ignore storage failures in private browsing
    }

    if (urlToken) {
      persistToken(urlToken);
      setToken(urlToken);
    } else {
      const restored = readStoredToken();
      if (restored) setToken(restored);
    }
    setHydrated(true);
  }, [urlToken]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
    } catch {
      // Ignore storage quota errors
    }
  }, [items, hydrated]);

  const addItem = useCallback((item: ShopCartClientItem) => {
    setItems((prev) => {
      const idx = prev.findIndex((x) => x.productId === item.productId);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = {
          ...next[idx],
          ...item,
          quantity: Math.min(99, next[idx].quantity + Math.max(1, item.quantity)),
        };
        return next;
      }
      return [...prev, { ...item, quantity: Math.max(1, Math.min(99, item.quantity)) }];
    });
  }, []);

  const updateQty = useCallback((productId: string, quantity: number) => {
    setItems((prev) => {
      if (quantity <= 0) return prev.filter((x) => x.productId !== productId);
      return prev.map((x) =>
        x.productId === productId ? { ...x, quantity: Math.min(99, Math.round(quantity)) } : x
      );
    });
  }, []);

  const removeItem = useCallback((productId: string) => {
    setItems((prev) => prev.filter((x) => x.productId !== productId));
  }, []);

  const clearCart = useCallback(() => {
    setItems([]);
  }, []);

  const withToken = useCallback(
    (path: string) => {
      if (!token) return path;
      const sep = path.includes('?') ? '&' : '?';
      return `${path}${sep}t=${encodeURIComponent(token)}`;
    },
    [token]
  );

  const value = useMemo<ShopCartContextValue>(
    () => ({
      items,
      token,
      cartCount: items.reduce((s, i) => s + i.quantity, 0),
      cartSubtotal: items.reduce((s, i) => s + i.unitPrice * i.quantity, 0),
      addItem,
      updateQty,
      removeItem,
      clearCart,
      withToken,
    }),
    [items, token, addItem, updateQty, removeItem, clearCart, withToken]
  );

  return <ShopCartContext.Provider value={value}>{children}</ShopCartContext.Provider>;
}

export function useShopCart(): ShopCartContextValue {
  const ctx = useContext(ShopCartContext);
  if (!ctx) throw new Error('useShopCart must be used within ShopCartProvider');
  return ctx;
}
