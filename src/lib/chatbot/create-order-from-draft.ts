const ACK_PREFIX = 'NEEDS_FLAG_ACK: ';

/**
 * Create Order from a chatbot draft (Live Chat banner, Shadow Queue).
 * Items out at the supplier need "customer knows and agrees", like New Order:
 * the server answers 409 NEEDS_FLAG_ACK and we ask before sending again.
 * Returns null when the agent says the customer hasn't agreed.
 */
export async function createOrderFromDraft(
  replyId: string
): Promise<{ success: boolean; orderId?: string; shortId?: string } | null> {
  const send = async (ackSupplierFlags: boolean) => {
    const res = await fetch('/api/chatbot/replies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'create_order', replyId, ackSupplierFlags }),
    });
    const json = await res.json().catch(() => ({}));
    return { res, json };
  };

  let { res, json } = await send(false);
  const error = String(json.error || '');
  if (res.status === 409 && error.startsWith(ACK_PREFIX)) {
    const items = error.slice(ACK_PREFIX.length);
    if (!window.confirm(`Out at the supplier: ${items}.\n\nDoes the customer know and agree?`)) return null;
    ({ res, json } = await send(true));
  }
  if (!res.ok) throw new Error(json.error || 'Could not create order');
  return json;
}
