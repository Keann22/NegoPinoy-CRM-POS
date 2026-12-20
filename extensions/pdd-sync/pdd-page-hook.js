(function () {
  if (typeof window !== 'undefined' && window.__NEGO_PDD_HOOK_INSTALLED__) return;
  if (typeof window !== 'undefined') window.__NEGO_PDD_HOOK_INSTALLED__ = true;

  const TARGET_URL_RE = /(order_list|order_detail|express|logistics|track|shipping|package|consolidat|aristotle|goods_order|cross_border|overseas|parcel|waybill|transship|transit|combine|merge|jiyun|intl|trace|delivery|warehouse)/i;
  const PDD_ORDER_RE = /\b(\d{6}-\d{12,18})\b/g;
  // 12-digit 98… = consolidator number (with the PH numbers); 13-14 digit 98… = China box.
  const PH_WAYBILL_RE = /^(91\d{10}|98\d{10}|(11|75|78|82)\d{9,11}|(SPEPH|PH)[A-Z0-9]{8,})$/i;
  const CHINA_EXPRESS_RE = /^((JT|YT|SF|ZT|ST|YD|JD|EMS|DPK|JDVA)[A-Z0-9]{9,18}|98\d{11,12}|\d{14,15})$/i;
  const TRACKING_KEY_RE = /(track|waybill|shipping_id|express|logistics|mail_no|bill_no)/i;
  const DELIVERED_RE = /(已签收|签收成功|已送达|交易成功|交易已完成|订单已完成|待评价|delivered|signed|completed|transaction successful|awaiting review)/i;
  const CANCELLED_RE = /(已退款|退款成功|交易关闭|已取消|已关闭|refunded|cancelled|order closed)/i;

  function parseCnyAmount(raw, isFen) {
    if (raw === null || raw === undefined || raw === '') return null;
    if (typeof raw === 'string') {
      // Text prices are shown to the buyer, so they are already in yuan
      // ("199" is ¥199, not 199 fen). Only raw JSON numbers are in fen.
      const cleaned = raw.replace(/[¥￥,\s]/g, '');
      const n = Number(cleaned);
      if (!Number.isFinite(n) || n <= 0) return null;
      return Math.round(n * 100) / 100;
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return null;
    if (isFen || (Number.isInteger(n) && n >= 100)) return Math.round(n) / 100;
    return Math.round(n * 100) / 100;
  }

  function collectTraceEvents(node, outSet, depth) {
    if (depth > 4 || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (let i = 0; i < Math.min(node.length, 30); i++) collectTraceEvents(node[i], outSet, depth + 1);
      return;
    }
    for (const k of Object.keys(node)) {
      const v = node[k];
      if (typeof v === 'string' && /(desc|info|message|context|status_desc|trace)/i.test(k)) {
        const clean = v.trim();
        if (clean.length >= 3 && clean.length <= 180) outSet.add(clean);
      } else if (v && typeof v === 'object' && /(trace|track_list|logistics|express|steps|detail)/i.test(k)) {
        collectTraceEvents(v, outSet, depth + 1);
      }
    }
  }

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
          traceEvents: new Set(),
          statusText: null,
          itemTitle: null,
          isDelivered: false,
          isCancelledOrRefunded: false,
          latestEvent: null,
          goodsId: null,
          skuId: null,
          spec: null,
          thumbUrl: null,
          qty: null,
          unitPriceCny: null,
          totalAmountCny: null,
        };

        const itemNode =
          (Array.isArray(node.order_goods) && node.order_goods[0]) ||
          (Array.isArray(node.goods_list) && node.goods_list[0]) ||
          (Array.isArray(node.orderGoods) && node.orderGoods[0]) ||
          (Array.isArray(node.goodsList) && node.goodsList[0]) ||
          (node.goods_info && typeof node.goods_info === 'object' ? node.goods_info : null) ||
          (node.sku_info && typeof node.sku_info === 'object' ? node.sku_info : null) ||
          null;
        const srcList = itemNode ? [node, itemNode] : [node];

        for (const src of srcList) {
          if (!entry.itemTitle) {
            const title = src.goods_name || src.goodsName || src.title;
            if (typeof title === 'string' && title.trim()) entry.itemTitle = title.trim().slice(0, 140);
          }
          if (!entry.goodsId) {
            const gid = src.goods_id || src.goodsId;
            if (gid !== undefined && gid !== null && String(gid).trim()) entry.goodsId = String(gid).trim();
          }
          if (!entry.skuId) {
            const sid = src.sku_id || src.skuId;
            if (sid !== undefined && sid !== null && String(sid).trim()) entry.skuId = String(sid).trim();
          }
          if (!entry.spec) {
            const sp = src.spec || src.sku_spec || src.skuSpec || src.goods_spec;
            if (typeof sp === 'string' && sp.trim()) entry.spec = sp.trim().slice(0, 120);
          }
          if (!entry.thumbUrl) {
            const th = src.thumb_url || src.thumbUrl || src.goods_thumb_url || src.hd_thumb_url || src.img_url;
            if (typeof th === 'string' && /^https?:\/\//i.test(th.trim())) entry.thumbUrl = th.trim();
          }
          if (!entry.qty) {
            const q = Number(src.goods_number || src.goodsNumber || src.quantity || src.buy_num || 0);
            if (Number.isFinite(q) && q > 0 && q <= 10000) entry.qty = Math.round(q);
          }
          if (!entry.unitPriceCny) {
            const up =
              parseCnyAmount(src.goods_price ?? src.goodsPrice ?? src.sku_price ?? src.unit_price, true) ||
              parseCnyAmount(src.price, true);
            if (up) entry.unitPriceCny = up;
          }
        }
        if (!entry.totalAmountCny) {
          const tp = parseCnyAmount(
            node.order_amount ?? node.orderAmount ?? node.pay_amount ?? node.payAmount ?? node.total_amount,
            true
          );
          if (tp) entry.totalAmountCny = tp;
        }
        if (!entry.statusText) {
          const st = node.order_status_prompt || node.status_desc || node.tracking_status || node.status_text;
          if (typeof st === 'string' && st.trim()) entry.statusText = st.trim().slice(0, 120);
        }
        if (!entry.latestEvent) {
          const ev = node.express_hint?.message || node.last_trace || node.tracking_desc || node.desc;
          if (typeof ev === 'string' && ev.trim()) entry.latestEvent = ev.trim().slice(0, 180);
        }
        if (CANCELLED_RE.test(entry.statusText || '')) entry.isCancelledOrRefunded = true;
        const combinedStatus = `${entry.statusText || ''} ${entry.latestEvent || ''}`;
        if (!entry.isCancelledOrRefunded && DELIVERED_RE.test(combinedStatus)) entry.isDelivered = true;

        collectTraceEvents(node, entry.traceEvents, 0);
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
              traceEvents: new Set(),
              statusText: null,
              itemTitle: null,
              isDelivered: false,
              isCancelledOrRefunded: false,
              latestEvent: null,
              goodsId: null,
              skuId: null,
              spec: null,
              thumbUrl: null,
              qty: null,
              unitPriceCny: null,
              totalAmountCny: null,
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
      traceEvents: Array.from(o.traceEvents || []).slice(0, 20),
      statusText: o.statusText,
      itemTitle: o.itemTitle,
      isDelivered: o.isDelivered,
      isCancelledOrRefunded: o.isCancelledOrRefunded,
      latestEvent: o.latestEvent,
      goodsId: o.goodsId,
      skuId: o.skuId,
      spec: o.spec,
      thumbUrl: o.thumbUrl,
      qty: o.qty,
      unitPriceCny: o.unitPriceCny,
      totalAmountCny: o.totalAmountCny,
    }));

    return { orders, interestingKeys: Array.from(interestingKeys).slice(0, 30) };
  }

  // Bag capture lives in pdd-bag-extract.js (loaded first); it borrows these helpers.
  const bagHelpers = { collectCodesFromValue, collectTraceEvents, DELIVERED_RE, CANCELLED_RE };

  if (typeof globalThis !== 'undefined') {
    globalThis.__extractPddOrdersForTest = extractOrders;
    globalThis.__extractPddBagsForTest = (root) =>
      globalThis.__negoPddBags ? globalThis.__negoPddBags.extractConsolidatedBags(root, bagHelpers) : [];
  }
  if (typeof window === 'undefined') return;

  function handlePayload(url, json) {
    if (!url || !TARGET_URL_RE.test(url) || !json || typeof json !== 'object') return;
    const { orders, interestingKeys } = extractOrders(json);
    const bagLib = globalThis.__negoPddBags;
    const bags = bagLib ? bagLib.extractConsolidatedBags(json, bagHelpers) : [];
    if (bagLib) bagLib.propagateBagsToOrders(bags, orders);

    const shortEndpoint = String(url).split('?')[0].replace(/^https?:\/\/[^/]+/, '');
    const traceCount = bags.reduce((s, b) => s + (b.traceEvents?.length || 0), 0);
    window.postMessage(
      {
        source: 'negopinoy-pdd-hook',
        endpoint: shortEndpoint,
        orders,
        bags,
        inspector: {
          endpoint: shortEndpoint,
          capturedAt: new Date().toISOString(),
          orderCount: orders.length,
          withTrackingCount: orders.filter((o) => o.chinaTrackingNos.length > 0 || o.phTrackingNos.length > 0).length,
          bagCount: bags.length,
          traceCount,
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
