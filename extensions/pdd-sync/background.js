// Consolidated-bag storage helpers: bagStorageKey, bagFingerprint, mergeBags.
importScripts('bag-store.js');

const DEFAULT_CRM_URL = 'http://localhost:9002';
const CHUNK_SIZE = 25;
let syncTimer = null;
let syncInFlight = null;
let resyncPending = false;
let resyncForce = false;

function orderStorageKey(o) {
  const platform = o.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo';
  return platform === 'Shopee'
    ? `Shopee:${o.platformOrderNo}:${o.skuId || o.goodsId || '0'}`
    : o.platformOrderNo;
}

function orderFingerprint(o) {
  return JSON.stringify([
    o.platform || 'Pinduoduo',
    o.chinaTrackingNos || [],
    o.phTrackingNos || [],
    o.traceEvents || [],
    o.statusText || '',
    o.latestEvent || '',
    Boolean(o.isDelivered),
    Boolean(o.isCancelledOrRefunded),
    o.goodsId || '',
    o.skuId || '',
    o.qty || 0,
    o.unitPriceCny || 0,
    o.totalAmountCny || 0,
    o.unitPricePhp || 0,
    o.totalAmountPhp || 0,
  ]);
}

function buildSyncChunks(sortedOrders, fingerprints) {
  const groups = new Map();
  for (const o of sortedOrders) {
    const key = `${o.platform === 'Shopee' ? 'Shopee' : 'Pinduoduo'}:${o.platformOrderNo}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(o);
  }
  let groupList = Array.from(groups.values());
  if (fingerprints) {
    groupList = groupList.filter((g) =>
      g.some((o) => fingerprints[orderStorageKey(o)] !== orderFingerprint(o))
    );
  }

  const chunks = [];
  let current = [];
  let total = 0;
  for (const g of groupList) {
    if (total > 0 && total + g.length > 200) break; // CRM limit per request
    if (current.length > 0 && current.length + g.length > CHUNK_SIZE) {
      chunks.push(current);
      current = [];
    }
    current.push(...g);
    total += g.length;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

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
  let res;
  try {
    res = await fetch(`${base}${path}`, {
      method,
      credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (_networkErr) {
    return await callCrmViaOpenTab(base, path, method, body);
  }
  if (res.ok) return await res.json();
  if (res.status === 401 || res.status === 403) {
    return await callCrmViaOpenTab(base, path, method, body);
  }
  const errJson = await res.json().catch(() => ({}));
  throw new Error(errJson.error || `HTTP ${res.status}`);
}

async function runSyncToCrm(opts = {}) {
  const forceAll = Boolean(opts.forceAll);
  const state = await chrome.storage.local.get([
    'crmUrl',
    'capturedOrders',
    'capturedBags',
    'syncedFingerprints',
    'syncedBagFingerprints',
    'fxRate',
    'fxRatePending',
    'lastSyncResult',
  ]);
  const crmUrl = state.crmUrl || DEFAULT_CRM_URL;
  const fingerprints = { ...(state.syncedFingerprints || {}) };
  const bagFingerprints = { ...(state.syncedBagFingerprints || {}) };
  const allOrders = Object.values(state.capturedOrders || {}).sort((a, b) =>
    String(b.lastSeenAt || '').localeCompare(String(a.lastSeenAt || ''))
  );
  const allBags = Object.values(state.capturedBags || {}).sort((a, b) =>
    String(b.lastSeenAt || '').localeCompare(String(a.lastSeenAt || ''))
  );
  if (allOrders.length === 0 && allBags.length === 0) {
    return { skipped: true, message: 'No captured orders yet.' };
  }

  const sendAll = forceAll || Boolean(state.fxRatePending && state.fxRate);
  const chunks = buildSyncChunks(allOrders, sendAll ? null : fingerprints);
  const toSend = chunks.flat();
  const dirtyBags = (sendAll
    ? allBags
    : allBags.filter((b) => bagFingerprints[bagStorageKey(b)] !== bagFingerprint(b))
  ).slice(0, 100);

  if (toSend.length === 0 && dirtyBags.length === 0) {
    return state.lastSyncResult || { skipped: true, message: 'Already up to date.' };
  }

  const merged = {
    receivedCount: 0,
    matchedPoCount: 0,
    linkedPackagesCount: 0,
    linkedParcelsCount: 0,
    splitBoxesAdded: 0,
    statusUpdatedCount: 0,
    deliveredCount: 0,
    cancelledCount: 0,
    autoLearnedLinksCount: 0,
    autoFilledPricesCount: 0,
    priceReviewsQueued: 0,
    unmatchedProductsQueued: 0,
    newlyMissingOrdersCount: 0,
    pendingMissingOrdersTotal: 0,
    consolidatedBagsMatched: 0,
    fxRate: state.fxRate || 8.2,
    unmatchedOrders: [],
  };

  try {
    let sent = 0;
    const totalChunks = chunks.length > 0 ? chunks.length : 1;
    for (let i = 0; i < totalChunks; i += 1) {
      const chunk = chunks[i] || [];
      if (chunks.length > 1) {
        await chrome.action.setBadgeText({ text: `${sent}/${toSend.length}` });
        await chrome.action.setBadgeBackgroundColor({ color: '#4f46e5' });
      }
      const res = await requestCrm(crmUrl, '/api/inventory/pdd/extension-sync', 'POST', {
        orders: chunk,
        bags: i === 0 && dirtyBags.length > 0 ? dirtyBags : undefined,
        fxRate: i === 0 && state.fxRatePending && state.fxRate ? Number(state.fxRate) : undefined,
        fxRateEdited: i === 0 && Boolean(state.fxRatePending && state.fxRate),
      });
      sent += chunk.length;
      for (const o of chunk) {
        fingerprints[orderStorageKey(o)] = orderFingerprint(o);
      }
      if (i === 0 && dirtyBags.length > 0) {
        for (const b of dirtyBags) {
          bagFingerprints[bagStorageKey(b)] = bagFingerprint(b);
        }
      }
      merged.receivedCount += res.receivedCount || 0;
      merged.matchedPoCount += res.matchedPoCount || 0;
      merged.linkedPackagesCount += res.linkedPackagesCount || 0;
      merged.linkedParcelsCount += res.linkedParcelsCount || 0;
      merged.splitBoxesAdded += res.splitBoxesAdded || 0;
      merged.statusUpdatedCount += res.statusUpdatedCount || 0;
      merged.deliveredCount += res.deliveredCount || 0;
      merged.cancelledCount += res.cancelledCount || 0;
      merged.autoLearnedLinksCount += res.autoLearnedLinksCount || 0;
      merged.autoFilledPricesCount += res.autoFilledPricesCount || 0;
      merged.priceReviewsQueued += res.priceReviewsQueued || 0;
      merged.unmatchedProductsQueued += res.unmatchedProductsQueued || 0;
      merged.newlyMissingOrdersCount += res.newlyMissingOrdersCount || 0;
      merged.pendingMissingOrdersTotal = res.pendingMissingOrdersTotal || 0;
      merged.consolidatedBagsMatched += res.consolidatedBagsMatched || 0;
      merged.fxRate = res.fxRate || merged.fxRate;
      if (Array.isArray(res.unmatchedOrders)) {
        merged.unmatchedOrders.push(...res.unmatchedOrders);
      }
      await chrome.storage.local.set({
        syncedFingerprints: fingerprints,
        syncedBagFingerprints: bagFingerprints,
        fxRate: merged.fxRate,
        fxRatePending: false,
      });
    }

    await chrome.storage.local.set({
      lastSyncResult: merged,
      lastSyncAt: new Date().toISOString(),
      lastSyncError: null,
    });
    await chrome.action.setBadgeText({ text: String(merged.matchedPoCount || allOrders.length) });
    await chrome.action.setBadgeBackgroundColor({ color: '#059669' });
    return merged;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Sync failed';
    await chrome.storage.local.set({ lastSyncError: msg });
    await chrome.action.setBadgeText({ text: '!' });
    await chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
    throw err;
  }
}

async function syncToCrm(opts = {}) {
  if (syncInFlight) {
    // A Sync Now pressed during an auto-sync still gets its full sync afterwards.
    resyncPending = true;
    resyncForce = resyncForce || Boolean(opts.forceAll);
    return await syncInFlight;
  }
  syncInFlight = (async () => {
    try {
      const res = await runSyncToCrm(opts);
      return res;
    } finally {
      syncInFlight = null;
      if (resyncPending) {
        const forceAll = resyncForce;
        resyncPending = false;
        resyncForce = false;
        syncToCrm({ forceAll }).catch(() => {});
      }
    }
  })();
  return await syncInFlight;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg) return;

  if (msg.type === 'PDD_CAPTURED') {
    chrome.storage.local.get(['capturedOrders', 'capturedBags', 'inspectorLogs', 'autoSync']).then(async (state) => {
      const updated = mergeOrders({ ...(state.capturedOrders || {}) }, msg.orders);
      const updatedBags = mergeBags({ ...(state.capturedBags || {}) }, msg.bags);
      const logs = Array.isArray(state.inspectorLogs) ? state.inspectorLogs : [];
      if (msg.inspector) {
        logs.unshift(msg.inspector);
      }
      await chrome.storage.local.set({
        capturedOrders: updated,
        capturedBags: updatedBags,
        inspectorLogs: logs.slice(0, 10),
      });
      const count = Object.keys(updated).length;
      const bagCount = Object.keys(updatedBags).length;
      const badgeTotal = count + bagCount;
      if (badgeTotal > 0) {
        await chrome.action.setBadgeText({ text: String(badgeTotal) });
        await chrome.action.setBadgeBackgroundColor({ color: '#4f46e5' });
      }
      if (state.autoSync !== false && badgeTotal > 0) {
        if (syncTimer) clearTimeout(syncTimer);
        syncTimer = setTimeout(() => {
          syncToCrm().catch(() => {});
        }, 2500);
      }
    });
    return;
  }

  if (msg.type === 'SYNC_NOW') {
    syncToCrm({ forceAll: true })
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
