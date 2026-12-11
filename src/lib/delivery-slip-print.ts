import type { DeliverySlipItem } from '@/types';

const formatPhtDate = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

// Receipt text is OCR output: escape it before writing it into the print window.
const escapeHtml = (v: unknown) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c,
  );

const exportFilter = (node: HTMLElement) => node.dataset?.noExport !== 'true';

export async function downloadDeliverySlipPng(node: HTMLElement, slip: DeliverySlipItem) {
  const htmlToImage = await import('html-to-image');
  const dataUrl = await htmlToImage.toPng(node, {
    backgroundColor: '#ffffff',
    pixelRatio: 2,
    filter: exportFilter,
  });
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `Delivery-Slip-${slip.dayKey}-${slip.slipNumber}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function copyDeliverySlipImage(
  node: HTMLElement,
  slip: DeliverySlipItem,
): Promise<'copied' | 'downloaded'> {
  const htmlToImage = await import('html-to-image');
  const blob = await htmlToImage.toBlob(node, {
    backgroundColor: '#ffffff',
    pixelRatio: 2,
    filter: exportFilter,
  });
  if (!blob) throw new Error('Failed to generate image');
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return 'copied';
  } catch {
    await downloadDeliverySlipPng(node, slip);
    return 'downloaded';
  }
}

export function printDeliverySlip(slip: DeliverySlipItem) {
  const win = window.open('', '_blank', 'width=420,height=700');
  if (!win) {
    window.print();
    return;
  }
  win.document.write(
    `<!doctype html><html><head><title>${escapeHtml(slip.slipLabel)}</title><style>
      body { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; margin: 24px; color: #0f172a; }
      .slip { max-width: 340px; margin: 0 auto; border: 2px dashed #cbd5e1; padding: 18px; }
      .hdr { text-align: center; border-bottom: 2px dashed #cbd5e1; padding-bottom: 12px; margin-bottom: 12px; }
      .row { display: flex; gap: 10px; padding: 6px 0; border-bottom: 1px solid #f1f5f9; font-size: 13px; }
      .qty { font-weight: 700; min-width: 36px; text-align: right; }
      .ftr { border-top: 2px dashed #cbd5e1; padding-top: 10px; margin-top: 12px; font-weight: 700; font-size: 13px; display: flex; justify-content: space-between; }
    </style></head><body><div class="slip">
      <div class="hdr">
        <div style="font-weight:700;font-size:14px;">NEGOSYANTENGPINOY.PH</div>
        <div style="font-size:12px;">DELIVERY SLIP · ${escapeHtml(slip.slipLabel.toUpperCase())}</div>
        <div style="font-size:11px;color:#64748b;margin-top:4px;">${formatPhtDate(slip.createdAt)}</div>
      </div>
      ${slip.lines
        .map(
          (l) =>
            `<div class="row"><div class="qty">${l.qty}×</div><div style="flex:1;"><div>${escapeHtml(l.description)}</div>${
              l.matchedProductName && l.matchedProductName !== l.description
                ? `<div style="font-size:11px;color:#475569;">→ ${escapeHtml(l.matchedProductName)}</div>`
                : ''
            }</div></div>`,
        )
        .join('')}
      <div class="ftr"><span>TOTAL</span><span>${slip.totalItems} items · ${slip.totalQty} pcs</span></div>
    </div></body></html>`,
  );
  win.document.close();
  win.focus();
  win.print();
}
