window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  const msg = event.data;
  if (!msg || (msg.source !== 'negopinoy-pdd-hook' && msg.source !== 'negopinoy-shopee-hook')) return;
  try {
    chrome.runtime.sendMessage({
      type: 'PDD_CAPTURED',
      endpoint: msg.endpoint,
      orders: Array.isArray(msg.orders) ? msg.orders : [],
      bags: Array.isArray(msg.bags) ? msg.bags : [],
      inspector: msg.inspector || null,
    });
  } catch {
    // Extension context invalidated on reload; safe to ignore
  }
});
