const DEFAULT_CRM_URL = 'http://localhost:9002';

const crmUrlEl = document.getElementById('crmUrl');
const autoSyncEl = document.getElementById('autoSync');
const connStatusEl = document.getElementById('connStatus');
const syncStatusEl = document.getElementById('syncStatus');
const cntOrdersEl = document.getElementById('cntOrders');
const cntChinaEl = document.getElementById('cntChina');
const cntPhEl = document.getElementById('cntPh');
const ordersListEl = document.getElementById('ordersList');
const inspectorListEl = document.getElementById('inspectorList');

function renderState(state) {
  crmUrlEl.value = state.crmUrl || DEFAULT_CRM_URL;
  autoSyncEl.checked = state.autoSync !== false;

  const orders = Object.values(state.capturedOrders || {});
  const chinaTotal = orders.reduce((s, o) => s + (o.chinaTrackingNos?.length || 0), 0);
  const phTotal = orders.reduce((s, o) => s + (o.phTrackingNos?.length || 0), 0);

  cntOrdersEl.textContent = String(orders.length);
  cntChinaEl.textContent = String(chinaTotal);
  cntPhEl.textContent = String(phTotal);

  if (state.lastSyncError) {
    syncStatusEl.className = 'status err';
    syncStatusEl.textContent = `Sync error: ${state.lastSyncError}`;
  } else if (state.lastSyncResult) {
    const r = state.lastSyncResult;
    syncStatusEl.className = 'status ok';
    syncStatusEl.textContent = `Last sync: ${r.matchedPoCount} PO(s) matched, ${r.linkedPackagesCount} PH bag(s), ${r.splitBoxesAdded} split box(es).`;
  } else {
    syncStatusEl.textContent = '';
  }

  if (orders.length === 0) {
    ordersListEl.innerHTML = '<span style="color:#64748b;">Browse mobile.yangkeduo.com/orders.html to capture.</span>';
  } else {
    ordersListEl.innerHTML = orders
      .slice(0, 25)
      .map((o) => {
        const cn = (o.chinaTrackingNos || []).join(', ') || '—';
        const ph = (o.phTrackingNos || []).join(', ') || '—';
        return `<div class="item">
          <div class="mono"><strong>${o.platformOrderNo}</strong> ${o.isDelivered ? '· Delivered' : ''}</div>
          <div>${(o.itemTitle || '').slice(0, 55)}</div>
          <div style="color:#475569;">CN: ${cn} | PH: ${ph}</div>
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
            <div>orders: ${l.orderCount}, with tracking: ${l.withTrackingCount}</div>
            <div style="color:#64748b;">keys: ${(l.keys || []).slice(0, 12).join(', ')}</div>
          </div>`
        )
        .join('');
}

async function loadState() {
  const state = await chrome.storage.local.get([
    'crmUrl',
    'autoSync',
    'capturedOrders',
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
    inspectorLogs: [],
    lastSyncResult: null,
    lastSyncError: null,
  });
  await chrome.action.setBadgeText({ text: '' });
  await loadState();
});

loadState();
