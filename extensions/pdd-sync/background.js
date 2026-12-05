const DEFAULT_CRM_URL = 'http://localhost:9002';
let syncTimer = null;

function mergeOrders(existingMap, incoming) {
  for (let o of incoming || []) {
    if (!o || !o.platformOrderNo) continue;
    const platform = o.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo';
    const key =
      platform === 'Shopee'
        ? `Shopee:${o.platformOrderNo}:${o.skuId || o.goodsId || '0'}`
        : o.platformOrderNo;

    // When a Shopee detail/tracking payload has tracking/traces for an order_sn,
    // propagate them onto every already-captured item of that same Shopee order.
    if (platform === 'Shopee') {
      for (const [k, existingItem] of Object.entries(existingMap)) {
        if (existingItem.platform === 'Shopee' && existingItem.platformOrderNo === o.platformOrderNo) {
          existingItem.phTrackingNos = Array.from(new Set([...(existingItem.phTrackingNos || []), ...(o.phTrackingNos || [])]));
          // Newest events first, so a long history never pushes out "delivered".
          existingItem.traceEvents = Array.from(new Set([...(o.traceEvents || []), ...(existingItem.traceEvents || [])])).slice(0, 25);
          if (o.statusText) existingItem.statusText = o.statusText;
          if (o.latestEvent) existingItem.latestEvent = o.latestEvent;
          if (o.courier) existingItem.courier = o.courier;
          if (o.isDelivered) existingItem.isDelivered = true;
          if (o.isCancelledOrRefunded) existingItem.isCancelledOrRefunded = true;
          existingItem.lastSeenAt = new Date().toISOString();
          existingMap[k] = existingItem;
        }
      }
      // If an item-less detail payload arrives and items already exist for this order, skip creating a blank stub row.
      const hasItemRow = Object.values(existingMap).some(
        (it) => it.platform === 'Shopee' && it.platformOrderNo === o.platformOrderNo && (it.goodsId || it.itemTitle)
      );
      if (hasItemRow && !o.goodsId && !o.itemTitle) continue;
      // Items arrived for an order first seen without them: drop the blank placeholder
      // row, or it syncs as an extra "missed order" with no item.
      // Its waybill, events and status move onto the item row.
      if (o.goodsId || o.itemTitle) {
        for (const [k, it] of Object.entries(existingMap)) {
          if (k !== key && it.platform === 'Shopee' && it.platformOrderNo === o.platformOrderNo && !it.goodsId && !it.itemTitle) {
            o = {
              ...o,
              phTrackingNos: [...(o.phTrackingNos || []), ...(it.phTrackingNos || [])],
              traceEvents: [...(o.traceEvents || []), ...(it.traceEvents || [])],
              statusText: o.statusText || it.statusText,
              latestEvent: o.latestEvent || it.latestEvent,
              courier: o.courier || it.courier,
              orderPlacedAt: o.orderPlacedAt || it.orderPlacedAt,
              isDelivered: Boolean(o.isDelivered || it.isDelivered),
              isCancelledOrRefunded: Boolean(o.isCancelledOrRefunded || it.isCancelledOrRefunded),
            };
            delete existingMap[k];
          }
        }
      }
    }

    const prev = existingMap[key] || {
      platform,
      platformOrderNo: o.platformOrderNo,
      chinaTrackingNos: [],
      phTrackingNos: [],
      traceEvents: [],
      courier: null,
      statusText: null,
      itemTitle: null,
      isDelivered: false,
      isCancelledOrRefunded: false,
      latestEvent: null,
      orderPlacedAt: null,
      goodsId: null,
      skuId: null,
      spec: null,
      thumbUrl: null,
      qty: null,
      unitPriceCny: null,
      totalAmountCny: null,
      unitPricePhp: null,
      totalAmountPhp: null,
    };
    const china = new Set([...(prev.chinaTrackingNos || []), ...(o.chinaTrackingNos || [])]);
    const ph = new Set([...(prev.phTrackingNos || []), ...(o.phTrackingNos || [])]);
    const traces = new Set([...(o.traceEvents || []), ...(prev.traceEvents || [])]);
    existingMap[key] = {
      platform,
      platformOrderNo: o.platformOrderNo,
      chinaTrackingNos: Array.from(china),
      phTrackingNos: Array.from(ph),
      traceEvents: Array.from(traces).slice(0, 25),
      courier: o.courier || prev.courier,
      statusText: o.statusText || prev.statusText,
      itemTitle: o.itemTitle || prev.itemTitle,
      isDelivered: Boolean(prev.isDelivered || o.isDelivered),
      isCancelledOrRefunded: Boolean(prev.isCancelledOrRefunded || o.isCancelledOrRefunded),
      latestEvent: o.latestEvent || prev.latestEvent,
      orderPlacedAt: o.orderPlacedAt || prev.orderPlacedAt,
      goodsId: o.goodsId || prev.goodsId,
      skuId: o.skuId || prev.skuId,
      spec: o.spec || prev.spec,
      thumbUrl: o.thumbUrl || prev.thumbUrl,
      qty: o.qty || prev.qty,
      unitPriceCny: o.unitPriceCny || prev.unitPriceCny,
      totalAmountCny: o.totalAmountCny || prev.totalAmountCny,
      unitPricePhp: o.unitPricePhp || prev.unitPricePhp,
      totalAmountPhp: o.totalAmountPhp || prev.totalAmountPhp,
      lastSeenAt: new Date().toISOString(),
    };
  }
  return existingMap;
}

async function callCrmViaOpenTab(crmUrl, path, method, body) {
  const origin = crmUrl.replace(/\/+$/, '');
  const tabs = await chrome.tabs.query({ url: `${origin}/*` });
  if (!tabs || tabs.length === 0) {
    throw new Error(`Please open ${origin} in a Chrome tab and log in as Owner/Admin.`);
  }
  const results = await chrome.scripting.executeScript({
    target: { tabId: tabs[0].id },
    func: async (reqPath, reqMethod, reqBody) => {
      const res = await fetch(reqPath, {
        method: reqMethod,
        credentials: 'include',
        headers: reqBody ? { 'Content-Type': 'application/json' } : undefined,
        body: reqBody ? JSON.stringify(reqBody) : undefined,
      });
      const text = await res.text();
      let data = null;
      try { data = JSON.parse(text); } catch { data = { error: text }; }
      return { ok: res.ok, status: res.status, data };
    },
    args: [path, method, body || null],
  });
  const first = results?.[0]?.result;
  if (!first) throw new Error('Could not reach CRM tab.');
  if (!first.ok) throw new Error(first.data?.error || `HTTP ${first.status}`);
  return first.data;
}

async function requestCrm(crmUrl, path, method, body) {
  const base = (crmUrl || DEFAULT_CRM_URL).replace(/\/+$/, '');
  try {
    const res = await fetch(`${base}${path}`, {
      method,
      credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.ok) return await res.json();
    if (res.status === 401 || res.status === 403) {
      return await callCrmViaOpenTab(base, path, method, body);
    }
    const errJson = await res.json().catch(() => ({}));
    throw new Error(errJson.error || `HTTP ${res.status}`);
  } catch (err) {
    return await callCrmViaOpenTab(base, path, method, body);
  }
}

async function syncToCrm() {
  const state = await chrome.storage.local.get(['crmUrl', 'capturedOrders', 'fxRate', 'fxRatePending']);
  const crmUrl = state.crmUrl || DEFAULT_CRM_URL;
  // The CRM takes 200 rows per sync and captures are never cleared, so send the ones
  // seen most recently (once past 200, new orders used to never reach the CRM).
  const orders = Object.values(state.capturedOrders || {}).sort((a, b) =>
    String(b.lastSeenAt || '').localeCompare(String(a.lastSeenAt || ''))
  );
  if (orders.length === 0) {
    return { skipped: true, message: 'No captured orders yet.' };
  }

  try {
    const result = await requestCrm(crmUrl, '/api/inventory/pdd/extension-sync', 'POST', {
      orders: orders.slice(0, 200),
      // Only send the rate when the owner changed it in the popup; the CRM's
      // PDD Prices page is the other place it can change.
      fxRate: state.fxRatePending && state.fxRate ? Number(state.fxRate) : undefined,
      fxRateEdited: Boolean(state.fxRatePending && state.fxRate),
    });
    await chrome.storage.local.set({
      lastSyncResult: result,
      lastSyncAt: new Date().toISOString(),
      lastSyncError: null,
      fxRate: result.fxRate || state.fxRate || 8.2,
      fxRatePending: false,
    });
    await chrome.action.setBadgeText({ text: String(result.matchedPoCount || orders.length) });
    await chrome.action.setBadgeBackgroundColor({ color: '#059669' });
    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Sync failed';
    await chrome.storage.local.set({ lastSyncError: msg });
    await chrome.action.setBadgeText({ text: '!' });
    await chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
    throw err;
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return;

  if (msg.type === 'PDD_CAPTURED') {
    chrome.storage.local.get(['capturedOrders', 'inspectorLogs', 'autoSync']).then(async (state) => {
      const updated = mergeOrders({ ...(state.capturedOrders || {}) }, msg.orders);
      const logs = Array.isArray(state.inspectorLogs) ? state.inspectorLogs : [];
      if (msg.inspector) {
        logs.unshift(msg.inspector);
      }
      await chrome.storage.local.set({
        capturedOrders: updated,
        inspectorLogs: logs.slice(0, 10),
      });
      const count = Object.keys(updated).length;
      if (count > 0) {
        await chrome.action.setBadgeText({ text: String(count) });
        await chrome.action.setBadgeBackgroundColor({ color: '#4f46e5' });
      }
      if (state.autoSync !== false && count > 0) {
        if (syncTimer) clearTimeout(syncTimer);
        syncTimer = setTimeout(() => {
          syncToCrm().catch(() => {});
        }, 2500);
      }
    });
    return;
  }

  if (msg.type === 'SYNC_NOW') {
    syncToCrm()
      .then((res) => sendResponse({ ok: true, result: res }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'TEST_CONNECTION') {
    chrome.storage.local.get(['crmUrl', 'fxRatePending']).then(async (state) => {
      try {
        const res = await requestCrm(state.crmUrl || DEFAULT_CRM_URL, '/api/inventory/pdd/extension-sync', 'GET');
        // Keep a rate the owner just typed until the next sync sends it.
        if (res.fxRate && !state.fxRatePending) {
          await chrome.storage.local.set({ fxRate: res.fxRate });
        }
        sendResponse({ ok: true, user: res.user, fxRate: res.fxRate });
      } catch (err) {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : 'Connection failed' });
      }
    });
    return true;
  }
});
