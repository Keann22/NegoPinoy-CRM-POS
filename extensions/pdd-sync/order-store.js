// Order & bag chunking/storage helpers for background.js (loaded via importScripts).
// Also exported via module.exports when required from Node unit tests.

const CHUNK_SIZE = 25;
const BAG_CHUNK_SIZE = 50;
const MAX_STORED_ORDERS = 600;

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
  for (const g of groupList) {
    if (current.length > 0 && current.length + g.length > CHUNK_SIZE) {
      chunks.push(current);
      current = [];
    }
    current.push(...g);
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

function buildBagChunks(sortedBags, bagFingerprints) {
  const getKey = typeof bagStorageKey === 'function'
    ? bagStorageKey
    : (b) => ((b.phTrackingNos || []).length > 0 ? `ph:${[...b.phTrackingNos].sort().join(',')}` : `cn:${[...(b.chinaTrackingNos || [])].sort().join(',')}`);
  const getFp = typeof bagFingerprint === 'function'
    ? bagFingerprint
    : (b) => JSON.stringify(b);
  const dirty = bagFingerprints
    ? sortedBags.filter((b) => bagFingerprints[getKey(b)] !== getFp(b))
    : [...sortedBags];
  const chunks = [];
  for (let i = 0; i < dirty.length; i += BAG_CHUNK_SIZE) {
    chunks.push(dirty.slice(i, i + BAG_CHUNK_SIZE));
  }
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

  const entries = Object.entries(existingMap);
  if (entries.length <= MAX_STORED_ORDERS) return existingMap;
  entries.sort((a, b) =>
    String(b[1]?.lastSeenAt || '').localeCompare(String(a[1]?.lastSeenAt || ''))
  );
  return Object.fromEntries(entries.slice(0, MAX_STORED_ORDERS));
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    CHUNK_SIZE,
    BAG_CHUNK_SIZE,
    MAX_STORED_ORDERS,
    orderStorageKey,
    orderFingerprint,
    buildSyncChunks,
    buildBagChunks,
    mergeOrders,
  };
}
