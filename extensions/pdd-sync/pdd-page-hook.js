(function () {
  if (window.__NEGO_PDD_HOOK_INSTALLED__) return;
  window.__NEGO_PDD_HOOK_INSTALLED__ = true;

  const TARGET_URL_RE = /(order_list|order_detail|express|logistics|track|shipping|package|consolidat|aristotle|goods_order)/i;
  const PDD_ORDER_RE = /\b(\d{6}-\d{12,18})\b/g;
  const PH_WAYBILL_RE = /^(91\d{10}|(11|75|78|82|98)\d{9,11}|(SPEPH|PH)[A-Z0-9]{8,})$/i;
  const CHINA_EXPRESS_RE = /^((JT|YT|SF|ZT|ST|YD|JD|EMS|DPK|JDVA)[A-Z0-9]{9,18}|\d{14,15})$/i;
  const TRACKING_KEY_RE = /(track|waybill|shipping_id|express|logistics|mail_no|bill_no)/i;
  const DELIVERED_RE = /(已签收|签收|delivered|signed|completed)/i;

  function classifyCode(raw) {
    const clean = String(raw || '').trim().replace(/\s+/g, '');
    if (!clean) return null;
    if (PH_WAYBILL_RE.test(clean)) return { kind: 'ph', val: clean.toUpperCase() };
    if (CHINA_EXPRESS_RE.test(clean)) return { kind: 'china', val: clean.toUpperCase() };
    return null;
  }

  function collectCodesFromValue(val, keyHint, chinaSet, phSet, depth) {
    if (depth > 4 || val == null) return;
    if (typeof val === 'string' || typeof val === 'number') {
      const str = String(val).trim();
      if (!str || str.length > 60) return;
      const cls = classifyCode(str);
      if (cls) {
        if (cls.kind === 'ph') phSet.add(cls.val);
        else chinaSet.add(cls.val);
      } else if (
        TRACKING_KEY_RE.test(keyHint || '') &&
        /^[A-Z0-9-]{8,24}$/i.test(str) &&
        !/^\d{6}-\d{12,18}$/.test(str) &&
        (str.match(/\d/g) || []).length >= 6
      ) {
        chinaSet.add(str);
      }
      return;
    }
    if (Array.isArray(val)) {
      for (let i = 0; i < Math.min(val.length, 30); i++) {
        collectCodesFromValue(val[i], keyHint, chinaSet, phSet, depth + 1);
      }
      return;
    }
    if (typeof val === 'object') {
      const keys = Object.keys(val);
      for (let i = 0; i < Math.min(keys.length, 40); i++) {
        const k = keys[i];
        collectCodesFromValue(val[k], k, chinaSet, phSet, depth + 1);
      }
    }
  }

  function findOrderSn(obj) {
    if (!obj || typeof obj !== 'object') return null;
    const candidates = [obj.order_sn, obj.parent_order_sn, obj.orderSn, obj.parentOrderSn, obj.order_id];
    for (const c of candidates) {
      if (typeof c === 'string') {
        const m = c.match(/\d{6}-\d{12,18}/);
        if (m) return m[0];
      }
    }
    for (const k of Object.keys(obj)) {
      const v = obj[k];
      if (typeof v === 'string') {
        const m = v.match(/\d{6}-\d{12,18}/);
        if (m) return m[0];
      }
    }
    return null;
  }

  function extractOrders(root) {
    const byOrder = new Map();
    const seenObjs = new Set();
    const interestingKeys = new Set();

    function walk(node, depth) {
      if (!node || typeof node !== 'object' || depth > 8) return;
      if (seenObjs.has(node)) return;
      seenObjs.add(node);

      if (Array.isArray(node)) {
        for (let i = 0; i < Math.min(node.length, 100); i++) walk(node[i], depth + 1);
        return;
      }

      for (const k of Object.keys(node)) {
        if (/order|track|waybill|shipping|express|logistics|goods_name|status/i.test(k)) {
          interestingKeys.add(k);
        }
      }

      const orderSn = findOrderSn(node);
      if (orderSn) {
        const entry = byOrder.get(orderSn) || {
          platformOrderNo: orderSn,
          chinaTrackingNos: new Set(),
          phTrackingNos: new Set(),
          statusText: null,
          itemTitle: null,
          isDelivered: false,
          latestEvent: null,
        };

        if (!entry.itemTitle) {
          const title = node.goods_name || node.goodsName || node.title;
          if (typeof title === 'string' && title.trim()) entry.itemTitle = title.trim().slice(0, 140);
        }
        if (!entry.statusText) {
          const st = node.order_status_prompt || node.status_desc || node.tracking_status || node.status_text;
          if (typeof st === 'string' && st.trim()) entry.statusText = st.trim().slice(0, 120);
        }
        if (!entry.latestEvent) {
          const ev = node.express_hint?.message || node.last_trace || node.tracking_desc || node.desc;
          if (typeof ev === 'string' && ev.trim()) entry.latestEvent = ev.trim().slice(0, 180);
        }
        const combinedStatus = `${entry.statusText || ''} ${entry.latestEvent || ''}`;
        if (DELIVERED_RE.test(combinedStatus)) entry.isDelivered = true;

        collectCodesFromValue(node, '', entry.chinaTrackingNos, entry.phTrackingNos, 0);
        byOrder.set(orderSn, entry);
      }

      for (const k of Object.keys(node)) {
        const child = node[k];
        if (child && typeof child === 'object') walk(child, depth + 1);
      }
    }

    walk(root, 0);

    // Fallback: regex scan raw JSON string for order numbers if none found structurally
    if (byOrder.size === 0) {
      try {
        const str = JSON.stringify(root);
        let m;
        while ((m = PDD_ORDER_RE.exec(str)) !== null) {
          if (!byOrder.has(m[1])) {
            byOrder.set(m[1], {
              platformOrderNo: m[1],
              chinaTrackingNos: new Set(),
              phTrackingNos: new Set(),
              statusText: null,
              itemTitle: null,
              isDelivered: false,
              latestEvent: null,
            });
          }
        }
      } catch {
        // ignore stringify errors
      }
    }

    const orders = Array.from(byOrder.values()).map((o) => ({
      platformOrderNo: o.platformOrderNo,
      chinaTrackingNos: Array.from(o.chinaTrackingNos),
      phTrackingNos: Array.from(o.phTrackingNos),
      statusText: o.statusText,
      itemTitle: o.itemTitle,
      isDelivered: o.isDelivered,
      latestEvent: o.latestEvent,
    }));

    return { orders, interestingKeys: Array.from(interestingKeys).slice(0, 30) };
  }

  function handlePayload(url, json) {
    if (!url || !TARGET_URL_RE.test(url) || !json || typeof json !== 'object') return;
    const { orders, interestingKeys } = extractOrders(json);
    const shortEndpoint = String(url).split('?')[0].replace(/^https?:\/\/[^/]+/, '');
    window.postMessage(
      {
        source: 'negopinoy-pdd-hook',
        endpoint: shortEndpoint,
        orders,
        inspector: {
          endpoint: shortEndpoint,
          capturedAt: new Date().toISOString(),
          orderCount: orders.length,
          withTrackingCount: orders.filter((o) => o.chinaTrackingNos.length > 0 || o.phTrackingNos.length > 0).length,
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
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__negoUrl = typeof url === 'string' ? url : '';
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    this.addEventListener('load', function () {
      try {
        if (this.__negoUrl && TARGET_URL_RE.test(this.__negoUrl) && typeof this.responseText === 'string') {
          const data = JSON.parse(this.responseText);
          handlePayload(this.__negoUrl, data);
        }
      } catch {
        // ignore non-JSON responses
      }
    });
    return origSend.apply(this, arguments);
  };
})();
