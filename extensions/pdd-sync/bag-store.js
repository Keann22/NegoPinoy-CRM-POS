// Consolidated-bag storage for background.js (loaded with importScripts).
// A bag is keyed by its one PH number (see pdd-bag-extract.js).

function bagStorageKey(b) {
  const ph = [...(b.phTrackingNos || [])].sort();
  if (ph.length > 0) return `ph:${ph.join(',')}`;
  const cn = [...(b.chinaTrackingNos || [])].sort();
  return `cn:${cn.join(',')}`;
}

/** Exactly one PH number, and not a 12-digit 98… consolidator number. */
function isOneBagKey(key) {
  return /^ph:[^,]+$/.test(key || '') && !/^ph:98\d{10}$/.test(key);
}

function bagFingerprint(b) {
  return JSON.stringify([
    b.phTrackingNos || [],
    b.chinaTrackingNos || [],
    b.platformOrderNos || [],
    b.traceEvents || [],
    b.statusText || '',
    b.latestEvent || '',
    Boolean(b.isDelivered),
  ]);
}

function mergeBags(existingMap, incoming) {
  for (const b of incoming || []) {
    if (!b) continue;
    const key = bagStorageKey(b);
    if (!isOneBagKey(key)) continue;
    const prev = existingMap[key] || {
      phTrackingNos: [],
      chinaTrackingNos: [],
      platformOrderNos: [],
      traceEvents: [],
      statusText: null,
      latestEvent: null,
      isDelivered: false,
    };
    existingMap[key] = {
      phTrackingNos: Array.from(new Set([...(prev.phTrackingNos || []), ...(b.phTrackingNos || [])])),
      chinaTrackingNos: Array.from(new Set([...(prev.chinaTrackingNos || []), ...(b.chinaTrackingNos || [])])),
      platformOrderNos: Array.from(new Set([...(prev.platformOrderNos || []), ...(b.platformOrderNos || [])])).slice(0, 50),
      traceEvents: Array.from(new Set([...(b.traceEvents || []), ...(prev.traceEvents || [])])).slice(0, 30),
      statusText: b.statusText || prev.statusText,
      latestEvent: b.latestEvent || prev.latestEvent,
      isDelivered: Boolean(prev.isDelivered || b.isDelivered),
      lastSeenAt: new Date().toISOString(),
    };
  }
  const entries = Object.entries(existingMap)
    .filter(([k]) => isOneBagKey(k)) // drops merged / consolidator bags saved by v2.2.0
    .sort((a, b) => String(b[1].lastSeenAt || '').localeCompare(String(a[1].lastSeenAt || '')))
    .slice(0, 100);
  return Object.fromEntries(entries);
}

// One Shopee cart is one row per item, and the CRM decides "one item = link it to
// the PO's product" from the rows in the same request. So every row of an order
// goes in the same chunk, and a changed row brings its whole order along.
