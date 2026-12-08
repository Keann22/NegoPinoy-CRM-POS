import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createClient as createSessionClient } from '@/lib/supabase/server';
import { staffRolesOf } from '@/lib/auth/staff-roles';
import { recordGuardianMemory } from '@/lib/services/inventory/inventory-guardian-memory-service';
import { getUnpickedQtyForProduct, stockLevelForUnallocated } from '@/lib/services/inventory/shelf-stock-service';
import { setShelfStock } from '@/lib/services/inventory/shelf-stock-ledger';

export const dynamic = 'force-dynamic';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseKey);

export async function POST(req: Request) {
  try {
    const sessionClient = await createSessionClient();
    const { data: { user } } = await sessionClient.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const roles = staffRolesOf(user);
    const allowed = ['owner', 'admin', 'inventory'].some((r) => roles.includes(r));
    if (!allowed) {
      return NextResponse.json(
        { error: 'Only Owner, Admin, and Inventory accounts can edit unallocated stock.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const { productId, newUnallocatedStock, reasonCode, notes, actorName } = body;

    if (!productId || typeof newUnallocatedStock !== 'number' || !Number.isFinite(newUnallocatedStock) || !reasonCode) {
      return NextResponse.json({ error: 'Missing required parameters (productId, newUnallocatedStock, reasonCode)' }, { status: 400 });
    }

    const effectiveActor =
      (typeof actorName === 'string' && actorName.trim()) || user.email || 'Inventory Staff';

    // 1. Fetch current product
    const { data: product, error: pErr } = await supabase
      .from('products')
      .select('id, name, stock_level')
      .eq('id', productId)
      .single();

    if (pErr || !product) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    // 2. Units on orders no picker has taken yet (still on the shelf).
    const unpicked = await getUnpickedQtyForProduct(supabase, productId);

    // LOCKED formula (shelf-stock-service.ts): unallocated = stock_level + unpicked,
    // so the stock_level for the typed shelf count is shelf − unpicked.
    const currentStock = product.stock_level ?? 0;
    const desiredUnallocated = Math.round(Number(newUnallocatedStock));
    const targetStockLevel = stockLevelForUnallocated(desiredUnallocated, unpicked.qty);
    const discrepancy = targetStockLevel - currentStock;
    const fullReason = `Procurement Edit (${reasonCode}): ${notes || 'No extra notes'}`;

    // 3. Save the shelf number first and stop with an error if that fails,
    // so stock_level cannot change on its own.
    await setShelfStock(supabase, productId, desiredUnallocated, {
      reason: fullReason,
      actorName: effectiveActor,
    });

    // 4. Update product stock_level in DB
    const { error: updErr } = await supabase
      .from('products')
      .update({ stock_level: targetStockLevel })
      .eq('id', productId);

    if (updErr) throw updErr;

    // 5. Log inventory movement
    const { error: movErr } = await supabase
      .from('inventory_movements')
      .insert({
        product_id: productId,
        quantity_change: discrepancy,
        movement_type: 'adjustment',
        reason: fullReason,
        supplier_name: 'Procurement Sheet Correction'
      });

    if (movErr) {
      console.error('Failed to log inventory movement:', movErr);
    }

    // 6. Alert AI Inventory Guardian & Record Memory
    await recordGuardianMemory(supabase, {
      productId,
      actionType: 'physical_count_audit',
      physicalCount: desiredUnallocated,
      systemStockBefore: currentStock,
      systemStockAfter: targetStockLevel,
      discrepancy,
      actorName: effectiveActor,
      notes: `[Procurement Direct Edit] Target Unallocated: ${desiredUnallocated} (Waiting to be picked: ${unpicked.qty} pcs on ${unpicked.orderCount} orders). Reason: ${reasonCode}. Notes: ${notes || 'None'}`
    });

    // 7. Create Owner / Guardian Alert
    try {
      await supabase.from('owner_alerts').insert({
        title: `🛡️ AI Inventory Guardian: Unallocated Stock Adjusted`,
        message: `Unallocated stock for '${product.name}' was set to ${desiredUnallocated} (System stock level adjusted from ${currentStock} to ${targetStockLevel}) by ${effectiveActor}. Reason: ${reasonCode}. Notes: ${notes || 'No additional notes.'}`,
        product_id: productId,
        severity: Math.abs(discrepancy) > 5 ? 'high' : 'medium',
        is_read: false,
        created_at: new Date().toISOString()
      });
    } catch (alertErr) {
      console.error('Failed to create owner alert:', alertErr);
    }

    return NextResponse.json({
      success: true,
      newUnallocatedStock: desiredUnallocated,
      newStockLevel: targetStockLevel,
      discrepancy,
      productName: product.name
    });

  } catch (error: any) {
    console.error('Error updating unallocated stock via procurement:', error);
    return NextResponse.json({ error: error.message || 'Internal server error' }, { status: 500 });
  }
}
