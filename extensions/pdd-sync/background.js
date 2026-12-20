// Consolidated-bag and order storage helpers: bag-store.js, order-store.js.
importScripts('bag-store.js', 'order-store.js');

const DEFAULT_CRM_URL = 'http://localhost:9002';
let syncTimer = null;
let syncInFlight = null;
let resyncPending = false;
let resyncForce = false;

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
  const bagChunks = buildBagChunks(allBags, sendAll ? null : bagFingerprints);
  const bagsToSend = bagChunks.flat();

  if (toSend.length === 0 && bagsToSend.length === 0) {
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
    const totalChunks = Math.max(chunks.length, bagChunks.length);
    for (let i = 0; i < totalChunks; i += 1) {
      const chunk = chunks[i] || [];
      const bagChunk = bagChunks[i] || [];
      if (totalChunks > 1) {
        const badgeText = toSend.length > 0
          ? `${Math.min(99, Math.round((sent / toSend.length) * 100))}%`
          : `${i + 1}/${totalChunks}`;
        await chrome.action.setBadgeText({ text: badgeText });
        await chrome.action.setBadgeBackgroundColor({ color: '#4f46e5' });
      }
      const res = await requestCrm(crmUrl, '/api/inventory/pdd/extension-sync', 'POST', {
        orders: chunk,
        bags: bagChunk.length > 0 ? bagChunk : undefined,
        fxRate: i === 0 && state.fxRatePending && state.fxRate ? Number(state.fxRate) : undefined,
        fxRateEdited: i === 0 && Boolean(state.fxRatePending && state.fxRate),
      });
      sent += chunk.length;
      for (const o of chunk) {
        fingerprints[orderStorageKey(o)] = orderFingerprint(o);
      }
      for (const b of bagChunk) {
        bagFingerprints[bagStorageKey(b)] = bagFingerprint(b);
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
      });
    }

    const finalResult = {
      ...merged,
      unmatchedOrders: merged.unmatchedOrders.slice(0, 100),
    };
    await chrome.storage.local.set({
      fxRatePending: false,
      lastSyncResult: finalResult,
      lastSyncAt: new Date().toISOString(),
      lastSyncError: null,
    });
    await chrome.action.setBadgeText({ text: String(finalResult.matchedPoCount || allOrders.length) });
    await chrome.action.setBadgeBackgroundColor({ color: '#059669' });
    return finalResult;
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
