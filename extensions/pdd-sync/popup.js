const DEFAULT_CRM_URL = 'http://localhost:9002';

const crmUrlEl = document.getElementById('crmUrl');
const fxRateEl = document.getElementById('fxRate');
const autoSyncEl = document.getElementById('autoSync');
const connStatusEl = document.getElementById('connStatus');
const syncStatusEl = document.getElementById('syncStatus');
const missingAlertEl = document.getElementById('missingAlert');
const missingAlertTextEl = document.getElementById('missingAlertText');
const cntOrdersEl = document.getElementById('cntOrders');
const cntChinaEl = document.getElementById('cntChina');
const cntPhEl = document.getElementById('cntPh');
const cntBagsEl = document.getElementById('cntBags');
const ordersListEl = document.getElementById('ordersList');
const inspectorListEl = document.getElementById('inspectorList');

function renderState(state) {
  crmUrlEl.value = state.crmUrl || DEFAULT_CRM_URL;
  fxRateEl.value = state.fxRate ? String(state.fxRate) : '8.20';
  autoSyncEl.checked = state.autoSync !== false;

  const orders = Object.values(state.capturedOrders || {});
  const bags = Object.values(state.capturedBags || {});
  const chinaTotal = orders.reduce((s, o) => s + (o.chinaTrackingNos?.length || 0), 0);
  const phTotal = orders.reduce((s, o) => s + (o.phTrackingNos?.length || 0), 0);

  cntOrdersEl.textContent = String(orders.length);
  cntChinaEl.textContent = String(chinaTotal);
  cntPhEl.textContent = String(phTotal);
  if (cntBagsEl) cntBagsEl.textContent = String(bags.length);

  if (state.lastSyncError) {
    syncStatusEl.className = 'status err';
    syncStatusEl.textContent = `Sync error: ${state.lastSyncError}`;
  } else if (state.lastSyncResult) {
    const r = state.lastSyncResult;
    syncStatusEl.className = 'status ok';
    const parts = [
      `${r.matchedPoCount || 0} PO(s)`,
      `${r.statusUpdatedCount || 0} status(es)`,
      `${r.linkedPackagesCount || 0} PH bag(s)`,
    ];
    if (r.autoFilledPricesCount) parts.push(`${r.autoFilledPricesCount} price(s) filled`);
    const revCount = (r.priceReviewsQueued || 0) + (r.unmatchedProductsQueued || 0);
    if (revCount > 0) parts.push(`${revCount} to review`);
    syncStatusEl.textContent = `Last sync: ${parts.join(' · ')}.`;
    if ((r.pendingMissingOrdersTotal || 0) > 0) {
      missingAlertEl.style.display = 'flex';
      missingAlertTextEl.textContent = `⚠ ${r.pendingMissingOrdersTotal} order(s) not encoded in CRM yet`;
    } else {
      missingAlertEl.style.display = 'none';
    }
  } else {
    syncStatusEl.textContent = '';
    missingAlertEl.style.display = 'none';
  }

  if (orders.length === 0) {
    ordersListEl.innerHTML = '<span style="color:#64748b;">Browse mobile.yangkeduo.com/orders.html or shopee.ph/user/purchase to capture.</span>';
  } else {
    ordersListEl.innerHTML = orders
      .slice(0, 25)
      .map((o) => {
        const isShopee = o.platform === 'Shopee';
        const pBadge = isShopee
          ? '<span style="background:#ffedd5;color:#9a3412;padding:1px 4px;border-radius:4px;font-size:10px;font-weight:700;">Shopee</span>'
          : '<span style="background:#e0e7ff;color:#3730a3;padding:1px 4px;border-radius:4px;font-size:10px;font-weight:700;">PDD</span>';
        const cn = (o.chinaTrackingNos || []).join(', ') || '—';
        const ph = (o.phTrackingNos || []).join(', ') || '—';
        const priceTag = isShopee
          ? o.unitPricePhp ? `₱${o.unitPricePhp}` : ''
          : o.unitPriceCny ? `¥${o.unitPriceCny}` : '';
        const stTag = o.isCancelledOrRefunded ? ' · Cancelled/Refunded' : o.isDelivered ? ' · Delivered' : o.statusText ? ` · ${o.statusText.slice(0, 18)}` : '';
        const trackLine = isShopee ? `Waybill: ${ph}` : `CN: ${cn} | PH: ${ph}`;
        return `<div class="item">
          <div class="mono">${pBadge} <strong>${o.platformOrderNo}</strong>${stTag} ${priceTag ? `· ${priceTag}` : ''}</div>
          <div>${(o.itemTitle || '').slice(0, 55)}</div>
          <div style="color:#475569;">${trackLine}</div>
        </div>`;
      })
      .join('');
  }

  const logs = state.inspectorLogs || [];
  inspectorListEl.innerHTML = logs.length === 0
    ? '<span style="color:#64748b;">No PDD JSON responses captured yet.</span>'
    : logs
        .map(
          (l) => `<div class="item">
            <div class="mono"><strong>${l.endpoint}</strong></div>
            <div>orders: ${l.orderCount}, with tracking: ${l.withTrackingCount}, bags: ${l.bagCount || 0}, traces: ${l.traceCount || 0}</div>
            <div style="color:#64748b;">keys: ${(l.keys || []).slice(0, 12).join(', ')}</div>
          </div>`
        )
        .join('');
}

async function loadState() {
  const state = await chrome.storage.local.get([
    'crmUrl',
    'fxRate',
    'autoSync',
    'capturedOrders',
    'capturedBags',
    'inspectorLogs',
    'lastSyncResult',
    'lastSyncError',
  ]);
  renderState(state);
}

crmUrlEl.addEventListener('change', async () => {
  const val = crmUrlEl.value.trim().replace(/\/+$/, '') || DEFAULT_CRM_URL;
  await chrome.storage.local.set({ crmUrl: val });
});

fxRateEl.addEventListener('change', async () => {
  const n = Number(fxRateEl.value);
  if (Number.isFinite(n) && n > 0 && n <= 100) {
    await chrome.storage.local.set({ fxRate: n, fxRatePending: true });
  }
});

document.getElementById('openPricesBtn').addEventListener('click', () => {
  const base = crmUrlEl.value.trim().replace(/\/+$/, '') || DEFAULT_CRM_URL;
  chrome.tabs.create({ url: `${base}/dashboard/inventory/pdd-prices` });
});

document.getElementById('openMissingBtn').addEventListener('click', () => {
  const base = crmUrlEl.value.trim().replace(/\/+$/, '') || DEFAULT_CRM_URL;
  chrome.tabs.create({ url: `${base}/dashboard/inventory/pdd-prices?tab=missing` });
});

autoSyncEl.addEventListener('change', async () => {
  await chrome.storage.local.set({ autoSync: autoSyncEl.checked });
});

document.getElementById('testBtn').addEventListener('click', async () => {
  const val = crmUrlEl.value.trim().replace(/\/+$/, '') || DEFAULT_CRM_URL;
  await chrome.storage.local.set({ crmUrl: val });
  connStatusEl.className = 'status';
  connStatusEl.textContent = 'Checking CRM session...';
  chrome.runtime.sendMessage({ type: 'TEST_CONNECTION' }, (res) => {
    if (res?.ok) {
      connStatusEl.className = 'status ok';
      connStatusEl.textContent = `Connected as ${res.user}`;
    } else {
      connStatusEl.className = 'status err';
      connStatusEl.textContent = res?.error || 'Failed to connect. Open CRM tab & log in as Owner/Admin.';
    }
  });
});

document.getElementById('syncBtn').addEventListener('click', () => {
  syncStatusEl.className = 'status';
  syncStatusEl.textContent = 'Syncing to CRM...';
  chrome.runtime.sendMessage({ type: 'SYNC_NOW' }, async (res) => {
    await loadState();
    if (!res?.ok) {
      syncStatusEl.className = 'status err';
      syncStatusEl.textContent = res?.error || 'Sync failed.';
    }
  });
});

document.getElementById('clearBtn').addEventListener('click', async () => {
  await chrome.storage.local.set({
    capturedOrders: {},
    capturedBags: {},
    syncedFingerprints: {},
    syncedBagFingerprints: {},
    inspectorLogs: [],
    lastSyncResult: null,
    lastSyncError: null,
  });
  await chrome.action.setBadgeText({ text: '' });
  await loadState();
});

loadState();
