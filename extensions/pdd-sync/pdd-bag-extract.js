// Consolidated-bag capture for the PDD page hook (runs in the page, loaded before pdd-page-hook.js).
// A "bag" is a node with exactly ONE PH waybill (J&T 91…, etc.) plus the China boxes / order #s /
// trace lines around it. Rules learned 2026-12-07 (review of v2.2.0):
// - A 12-digit 98… consolidator number is never a bag: it is shared by boxes from different days
//   and J&T bags (980332297729 was on Nov 5, 14 and 23 orders).
// - A node holding two or more PH numbers is a list of bags, never one bag (a whole order page
//   had merged bags 910664264646 and 910666005222 into one).
// - A node wrapping a bag found below plus other orders isn't that bag either (the other orders
//   aren't in it).
(function () {
  const CONSOLIDATOR_98_RE = /^98\d{10}$/;

  function collectOrderSns(node, outSet, depth) {
    if (depth > 5 || !node || outSet.size >= 50) return;
    if (typeof node === 'string') {
      for (const m of node.match(/\d{6}-\d{12,18}/g) || []) {
        outSet.add(m);
        if (outSet.size >= 50) break;
      }
      return;
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < Math.min(node.length, 40) && outSet.size < 50; i++) collectOrderSns(node[i], outSet, depth + 1);
      return;
    }
    if (typeof node === 'object') {
      for (const k of Object.keys(node)) {
        if (outSet.size >= 50) break;
        collectOrderSns(node[k], outSet, depth + 1);
      }
    }
  }

  /** helpers: { collectCodesFromValue, collectTraceEvents, DELIVERED_RE, CANCELLED_RE } from the hook. */
  function extractConsolidatedBags(root, helpers) {
    if (!root || typeof root !== 'object') return [];
    const seenObjs = new Set();
    const byKey = new Map();

    // Post-order walk; returns the codes already used by bags found below this node.
    function walk(node, depth) {
      const covered = new Set();
      if (!node || typeof node !== 'object' || depth > 8 || seenObjs.has(node)) return covered;
      seenObjs.add(node);
      const children = Array.isArray(node) ? node.slice(0, 80) : Object.values(node);
      for (const child of children) {
        if (child && typeof child === 'object') for (const c of walk(child, depth + 1)) covered.add(c);
      }
      if (Array.isArray(node)) return covered;

      const chinaSet = new Set();
      const phSet = new Set();
      const traces = new Set();
      const orderSns = new Set();
      helpers.collectCodesFromValue(node, '', chinaSet, phSet, 0);
      const ph = Array.from(phSet).filter((c) => !CONSOLIDATOR_98_RE.test(c));
      if (ph.length !== 1) return covered;

      helpers.collectTraceEvents(node, traces, 0);
      collectOrderSns(node, orderSns, 0);
      const allCodes = [ph[0], ...chinaSet];
      const wrapsBagBelow = allCodes.some((c) => covered.has(c));
      if (wrapsBagBelow && orderSns.size > 1) return covered;
      if (!wrapsBagBelow && chinaSet.size === 0 && orderSns.size === 0 && traces.size === 0) return covered;

      const st = node.order_status_prompt || node.status_desc || node.tracking_status || node.status_text;
      const statusText = typeof st === 'string' && st.trim() ? st.trim().slice(0, 120) : null;
      const ev = node.express_hint?.message || node.last_trace || node.tracking_desc || node.desc;
      const latestEvent = typeof ev === 'string' && ev.trim() ? ev.trim().slice(0, 180) : null;
      const isClosed = helpers.CANCELLED_RE.test(statusText || '');
      const isDelivered = !isClosed && helpers.DELIVERED_RE.test(`${statusText || ''} ${latestEvent || ''}`);

      const key = `ph:${ph[0]}`;
      const bag = byKey.get(key) || {
        phTrackingNos: new Set([ph[0]]),
        chinaTrackingNos: new Set(),
        platformOrderNos: new Set(),
        traceEvents: new Set(),
        statusText: null,
        latestEvent: null,
        isDelivered: false,
      };
      for (const c of chinaSet) bag.chinaTrackingNos.add(c);
      for (const sn of orderSns) bag.platformOrderNos.add(sn);
      for (const t of traces) bag.traceEvents.add(t);
      if (!bag.statusText && statusText) bag.statusText = statusText;
      if (!bag.latestEvent && latestEvent) bag.latestEvent = latestEvent;
      if (isDelivered) bag.isDelivered = true;
      byKey.set(key, bag);

      for (const c of allCodes) covered.add(c);
      return covered;
    }

    walk(root, 0);
    return Array.from(byKey.values())
      .slice(0, 20)
      .map((b) => ({
        phTrackingNos: Array.from(b.phTrackingNos),
        chinaTrackingNos: Array.from(b.chinaTrackingNos),
        platformOrderNos: Array.from(b.platformOrderNos),
        traceEvents: Array.from(b.traceEvents).slice(0, 30),
        statusText: b.statusText,
        latestEvent: b.latestEvent,
        isDelivered: b.isDelivered,
      }));
  }

  /** Puts a bag's PH number and traces on the orders it holds (by order # or China box). */
  function propagateBagsToOrders(bags, orders) {
    for (const bag of bags) {
      const bagPh = bag.phTrackingNos[0];
      for (const order of orders) {
        const matchesOrderNo = bag.platformOrderNos.includes(order.platformOrderNo);
        const matchesChinaBox = bag.chinaTrackingNos.some((c) => (order.chinaTrackingNos || []).includes(c));
        if (!matchesOrderNo && !matchesChinaBox) continue;
        // An order already showing another PH bag number keeps it: don't guess between two bags.
        const ownPh = (order.phTrackingNos || []).filter((c) => !CONSOLIDATOR_98_RE.test(c));
        if (ownPh.length > 0 && !ownPh.includes(bagPh)) continue;
        order.phTrackingNos = Array.from(new Set([...(order.phTrackingNos || []), bagPh]));
        order.traceEvents = Array.from(new Set([...(bag.traceEvents || []), ...(order.traceEvents || [])])).slice(0, 25);
        if (!order.statusText && bag.statusText) order.statusText = bag.statusText;
        if (!order.latestEvent && bag.latestEvent) order.latestEvent = bag.latestEvent;
        if (bag.isDelivered) order.isDelivered = true;
      }
    }
  }

  globalThis.__negoPddBags = { extractConsolidatedBags, propagateBagsToOrders };
})();
