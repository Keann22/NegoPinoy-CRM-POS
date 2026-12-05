(function () {
  if (typeof window !== 'undefined' && window.__NEGO_SHOPEE_HOOK_INSTALLED__) return;
  if (typeof window !== 'undefined') window.__NEGO_SHOPEE_HOOK_INSTALLED__ = true;

  const TARGET_URL_RE = /(get_order_list|get_order_detail|get_all_order_and_checkout_list|get_parcel_tracking_info|get_logistics|order_list|order_detail|tracking_info)/i;
  // Same rule as src/lib/shopee-status-mapper.ts: not "is being delivered to you".
  const DELIVERED_RE = /(label_order_completed|order completed|has been delivered|was delivered|successfully delivered|parcel delivered|received by buyer|delivered to (the )?(buyer|recipient|consignee))/i;
  const CANCELLED_RE = /(label_order_cancelled|order_cancelled|cancelled|canceled|label_order_return_refund|return\/refund|return_refund|refunded)/i;

  function toShopeePhp(raw) {
    if (raw === null || raw === undefined || raw === '') return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return null;
    // Shopee v4 JSON stores PHP prices in 1/100,000 units.
    if (Number.isInteger(n) && n >= 100000) return Math.round(n / 1000) / 100;
    return Math.round(n * 100) / 100;
  }

  function toShopeeImage(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    if (/^https?:\/\//i.test(s)) return s;
    return `https://down-ph.img.susercontent.com/file/${s}_tn`;
  }

  function toIsoTime(raw) {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return null;
    const ms = n < 1e12 ? n * 1000 : n;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  function collectShopeeTrace(node, trackingSet, traceSet, courierRef, depth) {
    if (depth > 8 || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (let i = 0; i < Math.min(node.length, 40); i++) {
        collectShopeeTrace(node[i], trackingSet, traceSet, courierRef, depth + 1);
      }
      return;
    }
    for (const k of Object.keys(node)) {
      const v = node[k];
      if ((typeof v === 'string' || typeof v === 'number') && /^(tracking_number|tracking_no|third_party_tracking_number)$/i.test(k)) {
        const clean = String(v).trim();
        if (clean.length >= 6 && clean.length <= 36) trackingSet.add(clean.toUpperCase());
      } else if (typeof v === 'string' && /^(carrier_name|shipping_carrier|actual_carrier)$/i.test(k) && !courierRef.val) {
        if (v.trim()) courierRef.val = v.trim().slice(0, 60);
      } else if (typeof v === 'string' && /^(description|formatted_description|message|status_text|label)$/i.test(k)) {
        const clean = v.trim();
        if (clean.length >= 3 && clean.length <= 180) traceSet.add(clean);
      } else if (v && typeof v === 'object') {
        collectShopeeTrace(v, trackingSet, traceSet, courierRef, depth + 1);
      }
    }
  }

  function collectItems(node, out, depth) {
    if (depth > 10 || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (let i = 0; i < Math.min(node.length, 60); i++) collectItems(node[i], out, depth + 1);
      return;
    }
    const itemId = node.item_id ?? node.itemid;
    const name = node.name || node.item_name;
    if (itemId && typeof name === 'string' && name.trim()) {
      out.push(node);
      return;
    }
    for (const k of Object.keys(node)) {
      if (node[k] && typeof node[k] === 'object') collectItems(node[k], out, depth + 1);
    }
  }

  function extractOrderObject(node) {
    const orderSn =
      String(node.order_sn || node.ordersn || node.info_card?.order_list_cards?.[0]?.order_sn || '').trim() ||
      (node.order_id ? String(node.order_id).trim() : '');
    if (!orderSn) return [];

    const trackingSet = new Set();
    const traceSet = new Set();
    const courierRef = { val: null };
    collectShopeeTrace(node, trackingSet, traceSet, courierRef, 0);

    const statusText = String(
      node.status?.status_label?.text ||
      node.status?.header_text ||
      node.list_type_label ||
      node.status_text ||
      node.shipping?.tracking_info?.description ||
      ''
    ).trim() || null;

    const traceArr = Array.from(traceSet).slice(0, 25);
    const latestEvent = String(node.shipping?.tracking_info?.description || traceArr[0] || '').trim() || null;
    const combined = `${statusText || ''} ${latestEvent || ''} ${traceArr.join(' ')}`;
    const isCancelledOrRefunded = CANCELLED_RE.test(statusText || '');
    const isDelivered = !isCancelledOrRefunded && DELIVERED_RE.test(combined);
    const orderPlacedAt = toIsoTime(node.ctime || node.create_time);
    const totalAmountPhp = toShopeePhp(node.final_total ?? node.actual_price ?? node.total_price ?? node.info_card?.final_total);
    const phTrackingNos = Array.from(trackingSet);

    const items = [];
    collectItems(node, items, 0);

    if (items.length === 0) {
      return [{
        platform: 'Shopee',
        platformOrderNo: orderSn,
        chinaTrackingNos: [],
        phTrackingNos,
        courier: courierRef.val || 'Shopee Xpress',
        traceEvents: traceArr,
        statusText,
        itemTitle: null,
        isDelivered,
        isCancelledOrRefunded,
        latestEvent,
        orderPlacedAt,
        goodsId: null,
        skuId: '',
        spec: null,
        thumbUrl: null,
        qty: null,
        unitPriceCny: null,
        totalAmountCny: null,
        unitPricePhp: totalAmountPhp,
        totalAmountPhp,
      }];
    }

    return items.map((it) => {
      const goodsId = String(it.item_id ?? it.itemid ?? '').trim() || null;
      const skuId = String(it.model_id ?? it.modelid ?? goodsId ?? '').trim();
      const qty = Math.max(1, Math.round(Number(it.amount || it.quantity || 1)));
      const unitPhp = toShopeePhp(it.order_price ?? it.item_price ?? it.price) || (items.length === 1 && totalAmountPhp ? Math.round((totalAmountPhp / qty) * 100) / 100 : null);
      return {
        platform: 'Shopee',
        platformOrderNo: orderSn,
        chinaTrackingNos: [],
        phTrackingNos,
        courier: courierRef.val || 'Shopee Xpress',
        traceEvents: traceArr,
        statusText,
        itemTitle: String(it.name || it.item_name || '').trim().slice(0, 140) || null,
        isDelivered,
        isCancelledOrRefunded,
        latestEvent,
        orderPlacedAt,
        goodsId,
        skuId,
        spec: String(it.model_name || it.variation || '').trim().slice(0, 120) || null,
        thumbUrl: toShopeeImage(it.image || it.thumb_url),
        qty,
        unitPriceCny: null,
        totalAmountCny: null,
        unitPricePhp: unitPhp,
        // The order total covers every item (and shipping): only a one-item order's
        // total belongs to the item.
        totalAmountPhp: items.length === 1 && totalAmountPhp
          ? totalAmountPhp
          : (unitPhp ? Math.round(unitPhp * qty * 100) / 100 : null),
      };
    });
  }

  function extractShopeeOrders(root) {
    const out = [];
    const seen = new Set();
    const interestingKeys = new Set();

    function walk(node, depth) {
      if (!node || typeof node !== 'object' || depth > 7) return;
      if (seen.has(node)) return;
      seen.add(node);
      if (Array.isArray(node)) {
        for (let i = 0; i < Math.min(node.length, 100); i++) walk(node[i], depth + 1);
        return;
      }
      for (const k of Object.keys(node)) {
        if (/order|track|carrier|item|model|price|status/i.test(k)) interestingKeys.add(k);
      }
      if (node.order_sn || node.ordersn || (node.order_id && (node.info_card || node.items || node.order_items || node.shipping))) {
        out.push(...extractOrderObject(node));
        return;
      }
      for (const k of Object.keys(node)) {
        if (node[k] && typeof node[k] === 'object') walk(node[k], depth + 1);
      }
    }

    walk(root, 0);
    return { orders: out, interestingKeys: Array.from(interestingKeys).slice(0, 30) };
  }

  if (typeof globalThis !== 'undefined') {
    globalThis.__extractShopeeOrdersForTest = extractShopeeOrders;
  }
  if (typeof window === 'undefined') return;

  function handlePayload(url, json) {
    if (!url || !TARGET_URL_RE.test(url) || !json || typeof json !== 'object') return;
    const { orders, interestingKeys } = extractShopeeOrders(json);
    if (orders.length === 0) return;
    const shortEndpoint = String(url).split('?')[0].replace(/^https?:\/\/[^/]+/, '');
    window.postMessage(
      {
        source: 'negopinoy-shopee-hook',
        endpoint: shortEndpoint,
        orders,
        inspector: {
          endpoint: shortEndpoint,
          capturedAt: new Date().toISOString(),
          orderCount: orders.length,
          withTrackingCount: orders.filter((o) => o.phTrackingNos.length > 0).length,
          keys: interestingKeys,
        },
      },
      '*'
    );
  }

  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const res = await origFetch.apply(this, args);
    try {
      const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
      if (TARGET_URL_RE.test(url)) {
        res.clone().json().then((data) => handlePayload(url, data)).catch(() => {});
      }
    } catch {
      // ignore passive inspection errors
    }
    return res;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (_method, url) {
    this.__negoShopeeUrl = typeof url === 'string' ? url : '';
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    this.addEventListener('load', function () {
      try {
        if (this.__negoShopeeUrl && TARGET_URL_RE.test(this.__negoShopeeUrl) && typeof this.responseText === 'string') {
          handlePayload(this.__negoShopeeUrl, JSON.parse(this.responseText));
        }
      } catch {
        // ignore non-JSON responses
      }
    });
    return origSend.apply(this, arguments);
  };
})();
