import { useState, useEffect, useRef } from "react";
import { useForm, useFieldArray } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useSupabase, useUser } from "@/lib/supabase/hooks";
import { useToast } from "@/hooks/use-toast";
import { useUserProfile } from "@/hooks/useUserProfile";
import { useRoleCheck } from "@/hooks/useRoleCheck";
import { useCustomerSearch } from "@/hooks/useCustomerSearch";
import { useProductSearch } from "@/hooks/useProductSearch";
import { orderSchema, type OrderFormValues, type Customer, type Product } from "@/lib/schemas/order";
import { createOrder, editOrder } from "@/lib/services/order-service";
import { buildPriceList, defaultPriceType, resolvePrice, selectWithPriceColumns, type PriceList } from "@/lib/pricing";
import type { CarryOver } from "@/lib/services/carryover-service";
import { closeAddedCarryOvers, openOsProductIds, recordToFollow } from "@/lib/services/carryover-client";
import { readOrderCarriedAmounts, type OrderCarriedAmounts } from "@/lib/services/orders/order-utils";
import { checkSupplierFlagsBeforeSave, recordAgreedOnOrder } from "@/hooks/useSupplierFlags";

type UseOrderDialogProps = {
    mode: 'create' | 'edit';
    order?: any;
    orderItems?: any[];
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    onOrderAdded?: () => void;
};

export function useOrderDialog(props: UseOrderDialogProps) {
    const isEditing = props.mode === 'edit';

    const supabase = useSupabase();
    const { user } = useUser();
    const { toast } = useToast();
    const { userProfile } = useUserProfile();
    const { isManagement, isInventory, canManagePrices } = useRoleCheck();
    const canAddProduct = isManagement || isInventory;
    const currentUserName = userProfile ? (`${userProfile.firstName} ${userProfile.lastName}`.trim() || userProfile.email) : '';
    const router = useRouter();

    const [addCustomerOpen, setAddCustomerOpen] = useState(false);
    const [addProductOpen, setAddProductOpen] = useState(false);

    const [internalOpen, setInternalOpen] = useState(false);
    const dialogOpen = isEditing ? (props.open ?? false) : internalOpen;

    const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
    // "To follow" items: added from earlier orders (new order) / ticked when removed (edit).
    const [carryOverAdds, setCarryOverAdds] = useState<CarryOver[]>([]);
    const [toFollow, setToFollow] = useState<Record<string, boolean>>({});
    // "Urgent" on a new order: null = not ticked, otherwise the note.
    const [urgentNote, setUrgentNote] = useState<string | null>(null);
    // Edit: store credit used at creation and bus shipping fee, kept on the total.
    const [carried, setCarried] = useState<OrderCarriedAmounts>({ creditApplied: 0, shippingFee: 0 });

    const [customerSearch, setCustomerSearch] = useState('');
    const [productSearch, setProductSearch] = useState('');
    const [productPriceCache, setProductPriceCache] = useState<Record<string, PriceList>>({});
    const requestedPriceListIds = useRef<Set<string>>(new Set());

    const { results: customerResults, isSearching: isSearchingCustomers } = useCustomerSearch(customerSearch);
    const { results: productResults, isSearching: isSearchingProducts } = useProductSearch(productSearch);

    const form = useForm<OrderFormValues>({
        resolver: zodResolver(orderSchema),
        defaultValues: {
            orderDate: new Date(),
            orderItems: [],
            paymentType: "Full Payment",
            orderStatus: "Processing",
            amountPaid: 0,
            includeInsurance: true,
            applyOverpayment: false,
            platformFees: 0,
            proofOfPayment: [],
            isInstallmentFirstTimer: false,
            installmentMonths: undefined,
            monthlyPayment: undefined,
        },
    });

    const handleOpenChange = (isOpen: boolean) => {
        if (!isOpen) {
            if (!isEditing) {
                form.reset({
                    orderDate: new Date(),
                    orderItems: [],
                    paymentType: "Full Payment",
                    orderStatus: "Processing",
                    amountPaid: 0,
                    isDownpaymentCOD: false,
                    includeInsurance: true,
                    applyOverpayment: false,
                    platformFees: 0,
                    trackingNumber: "",
                    proofOfPayment: [],
                });
                setSelectedCustomer(null);
            }
            setCustomerSearch('');
            setProductSearch('');
            setCarryOverAdds([]);
            setToFollow({});
            setUrgentNote(null);
            // Price lists are re-read on the next open so price changes show up.
            setProductPriceCache({});
            requestedPriceListIds.current.clear();
        }

        if (isEditing && props.onOpenChange) {
            props.onOpenChange(isOpen);
        } else {
            setInternalOpen(isOpen);
        }
    };

    useEffect(() => {
        if (isEditing && props.open && props.order && props.orderItems) {
            const order = props.order;
            const initialOrderItems = props.orderItems;

            form.reset({
                customerId: order.customerId,
                orderDate: new Date(order.orderDate),
                orderItems: initialOrderItems.map((item: any) => ({
                    productId: item.productId,
                    productName: item.productName || "Unknown",
                    quantity: item.quantity,
                    costPriceAtSale: item.costPriceAtSale || 0,
                    sellingPriceAtSale: item.sellingPriceAtSale || 0,
                    discount: item.discount || 0,
                    priceType: item.priceType ?? null,
                    priceOverrideReason: item.priceOverrideReason ?? null,
                    priceOverrideBy: item.priceOverrideBy ?? null,
                })),
                paymentType: order.paymentType as any,
                installmentMonths: order.installmentMonths || undefined,
                monthlyPayment: order.monthlyPayment || undefined,
                orderStatus: order.orderStatus as any,
                amountPaid: order.amountPaid || 0,
                shippingDetails: order.notes || "",
                trackingNumber: order.tracking_number || "",
                includeInsurance: order.insurance_fee !== 0,
                platformFees: order.platformFees || 0,
                proofOfPayment: order.amountPaid > 0 ? [new File(["dummy"], "existing_proof.jpg", { type: "image/jpeg" })] : [],
            });

            const fetchCust = async () => {
                const { data } = await supabase.from('customers').select('*').eq('id', order.customerId).single();
                if (data) {
                    setSelectedCustomer({
                        id: data.id,
                        firstName: data.full_name?.split(' ')[0] || '',
                        lastName: data.full_name?.split(' ').slice(1).join(' ') || '',
                        assigned_agent_id: data.assigned_agent_id ?? null,
                        assigned_agent_name: data.assigned_agent_name ?? null,
                    });
                }
            };
            fetchCust();

            readOrderCarriedAmounts(supabase, order.id)
                .then(setCarried)
                .catch(() => setCarried({ creditApplied: 0, shippingFee: 0 }));
        }
    }, [isEditing && props.open, props.order, props.orderItems, form, supabase]);

    const [variantSelectionProduct, setVariantSelectionProduct] = useState<Product | null>(null);
    const [variantSelectionOptions, setVariantSelectionOptions] = useState<any[]>([]);

    const isInstallmentFirstTimer = form.watch('isInstallmentFirstTimer');
    const watchedPaymentType = form.watch('paymentType');

    // Load the price list of every product on the order (including lines that were
    // already on an order being edited) so each line can offer its price types.
    const itemIdsKey = form.watch('orderItems').map(item => item.productId).join(',');
    useEffect(() => {
        if (!supabase || !dialogOpen) return;
        const missing = itemIdsKey.split(',').filter(id => id && !requestedPriceListIds.current.has(id));
        if (missing.length === 0) return;
        missing.forEach(id => requestedPriceListIds.current.add(id));
        (async () => {
            const { data, error } = await selectWithPriceColumns((priceColumns) =>
                supabase.from('products').select(`id, ${priceColumns}`).in('id', missing));
            if (error || !data) {
                console.error('Failed to load price lists:', error);
                missing.forEach(id => requestedPriceListIds.current.delete(id));
                return;
            }
            setProductPriceCache(prev => ({ ...prev, ...Object.fromEntries(data.map((p: any) => [p.id, buildPriceList(p)])) }));
        })();
    }, [itemIdsKey, supabase, dialogOpen]);

    // First-timer installment orders charge the installment price. Lines only move
    // back to their normal price when installment pricing is switched off in this
    // session — an order saved at installment prices is never repriced just by opening it.
    const installmentActive = watchedPaymentType === 'Installment' && !!isInstallmentFirstTimer;
    const wasInstallmentActive = useRef(false);
    useEffect(() => {
        const currentItems = form.getValues('orderItems') || [];
        const turnedOff = wasInstallmentActive.current && !installmentActive;
        currentItems.forEach((item, index) => {
            const list = productPriceCache[item.productId];
            if (!list || item.priceType === 'custom') return;
            if (installmentActive && list.installment != null) {
                if (item.priceType !== 'installment') {
                    form.setValue(`orderItems.${index}.priceType`, 'installment');
                    form.setValue(`orderItems.${index}.sellingPriceAtSale`, list.installment);
                }
            } else if (turnedOff && item.priceType === 'installment') {
                const priceType = defaultPriceType(list);
                form.setValue(`orderItems.${index}.priceType`, priceType);
                form.setValue(`orderItems.${index}.sellingPriceAtSale`, resolvePrice(list, priceType));
            }
        });
        wasInstallmentActive.current = installmentActive;
    }, [installmentActive, form, productPriceCache]);

    const { fields, append, remove } = useFieldArray({
        control: form.control,
        name: "orderItems"
    });

    const { subtotal, totalDiscount } = form.watch('orderItems').reduce((acc, item) => {
        const itemPrice = item.sellingPriceAtSale || 0;
        const itemDiscount = item.discount || 0;
        const itemQty = item.quantity || 0;

        acc.subtotal += itemPrice * itemQty;
        acc.totalDiscount += itemDiscount * itemQty;
        return acc;
    }, { subtotal: 0, totalDiscount: 0 });

    const includeInsurance = form.watch('includeInsurance');
    const applyOverpayment = form.watch('applyOverpayment');

    const insuranceFee = includeInsurance ? (subtotal - totalDiscount) * 0.01 : 0;
    const shippingFee = isEditing ? carried.shippingFee : 0;
    const rawTotal = subtotal - totalDiscount + insuranceFee + shippingFee;
    const overpaymentApplied = isEditing
        ? Math.min(carried.creditApplied, Math.max(0, rawTotal))
        : (applyOverpayment && selectedCustomer?.store_credit)
            ? Math.min(selectedCustomer.store_credit, rawTotal)
            : 0;
    // New orders keep the full price as total_amount; edit preserves the gap on old orders
    const totalAmount = isEditing ? rawTotal - overpaymentApplied : rawTotal;

    useEffect(() => {
        const pType = form.watch('paymentType');
        if (pType === 'Full Payment') {
            form.setValue('amountPaid', totalAmount);
        } else if (pType === 'COD' || pType === 'Pending') {
            form.setValue('amountPaid', 0);
        }
    }, [totalAmount, form, form.watch('paymentType')]);

    async function handleCreateSubmit(values: OrderFormValues) {
        if (!userProfile || !supabase) {
            toast({ variant: "destructive", title: "Authentication or Database error", description: "Could not create order." });
            return;
        }

        const actualAmount = values.isDownpaymentCOD ? 0 : (values.amountPaid ?? 0);
        if (actualAmount > 0 && (!values.proofOfPayment || values.proofOfPayment.length === 0)) {
            form.setError('proofOfPayment', { type: 'manual', message: 'Proof of payment is required for upfront payments.' });
            return;
        }

        const productIds = values.orderItems.map((i) => i.productId);
        if (productIds.length > 0) {
            const { data: parentCheck } = await supabase
                .from('products')
                .select('parent_id')
                .in('parent_id', productIds)
                .not('name', 'ilike', '[DELETED]%');

            if (parentCheck && parentCheck.length > 0) {
                const parentIds = new Set(parentCheck.map((c: any) => c.parent_id));
                const badItems = values.orderItems.filter((i) => parentIds.has(i.productId));
                const names = badItems.map((i) => i.productName).join(', ');
                toast({
                    variant: 'destructive',
                    title: 'Cannot order parent product',
                    description: `The following item(s) have variants and cannot be ordered directly: ${names}. Please remove them and select the specific variant.`,
                });
                return;
            }
        }

        // Items out at the supplier: the customer must know (or, if we stopped selling it, only what's left).
        const flagCheck = await checkSupplierFlagsBeforeSave(values.orderItems, []);
        if (flagCheck.error) {
            toast({ variant: 'destructive', title: 'Out at supplier', description: flagCheck.error });
            return;
        }

        const addedCarryOvers = carryOverAdds;
        const urgent = urgentNote;
        handleOpenChange(false);
        toast({ title: "Creating Order...", description: "Your new order is being saved." });

        try {
            const newOrderId = await createOrder(supabase, values, {
                userId: user?.uid ?? '',
                salesPersonId: userProfile.id,
                salesPersonName: `${userProfile.firstName} ${userProfile.lastName}`.trim() || userProfile.email,
                callerIsManagement: isManagement,
                callerIsSales: userProfile.roles.some((r: string) => r === 'Sales'),
                selectedCustomerStoreCredit: selectedCustomer?.store_credit,
                selectedCustomerId: selectedCustomer?.id,
            });

            toast({
                title: "Order Created",
                description: "The new order has been successfully saved and inventory updated.",
            });

            await recordAgreedOnOrder(newOrderId, flagCheck.agreedProductIds).catch(() => {});

            await closeAddedCarryOvers(addedCarryOvers, values.orderItems, newOrderId).catch((e) =>
                toast({ variant: 'destructive', title: 'Order saved, but the to-follow list was not updated', description: e.message }));

            if (urgent !== null) {
                const res = await fetch('/api/priority/events', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ orderId: newOrderId, kind: 'urgent', note: urgent.trim() || 'Urgent (set on New Order)' }),
                }).catch(() => null);
                if (!res?.ok) toast({ variant: 'destructive', title: 'Order saved, but "urgent" was not', description: 'Set it again from the order page.' });
            }

            if (props.mode === 'create' && props.onOrderAdded) {
                props.onOrderAdded();
            }

            router.push(`/dashboard/orders/${newOrderId}?share=true`);
        } catch (e: any) {
            console.error("Order creation failed:", e);
            toast({
                variant: 'destructive',
                title: 'Order Failed',
                description: e.message || 'Could not create the order due to an error.',
            });
        }
    }

    async function handleEditSubmit(values: OrderFormValues) {
        if (!userProfile || !supabase || !isEditing) {
            toast({ variant: "destructive", title: "Authentication or Database error", description: "Could not update order." });
            return;
        }
        const ownerId = selectedCustomer?.assigned_agent_id;
        if (!isManagement && ownerId && ownerId !== userProfile.id) {
            toast({
                variant: "destructive",
                title: "Customer assigned to another agent",
                description: `This customer is assigned to ${selectedCustomer?.assigned_agent_name || 'another sales agent'}. Ask an Admin to reassign if needed.`,
            });
            return;
        }

        const productIds = values.orderItems.map((i) => i.productId);
        if (productIds.length > 0) {
            const { data: parentCheck } = await supabase
                .from('products')
                .select('parent_id')
                .in('parent_id', productIds)
                .not('name', 'ilike', '[DELETED]%');

            if (parentCheck && parentCheck.length > 0) {
                const parentIds = new Set(parentCheck.map((c: any) => c.parent_id));
                const badItems = values.orderItems.filter((i) => parentIds.has(i.productId));
                const names = badItems.map((i) => i.productName).join(', ');
                toast({
                    variant: 'destructive',
                    title: 'Cannot order parent product',
                    description: `The following item(s) have variants and cannot be ordered directly: ${names}. Please remove them and select the specific variant.`,
                });
                return;
            }
        }

        const flagCheck = await checkSupplierFlagsBeforeSave(values.orderItems, props.orderItems || []);
        if (flagCheck.error) {
            toast({ variant: 'destructive', title: 'Out at supplier', description: flagCheck.error });
            return;
        }

        const order = props.order;
        const ticked = toFollow;
        if (props.onOpenChange) props.onOpenChange(false);
        toast({ title: "Updating Order...", description: "Your order edits are being saved." });

        try {
            // Which items were OS must be read before the edit resolves their issues.
            const osProductIds = Object.values(ticked).some(Boolean) ? await openOsProductIds(supabase, order.id) : new Set<string>();
            await editOrder(supabase, values, {
                userProfileId: userProfile.id,
                userProfileName: `${userProfile.firstName} ${userProfile.lastName}`.trim() || userProfile.email,
                orderId: order.id,
                originalOrderDate: order.orderDate,
                originalAmountPaid: order.amountPaid || 0,
                originalOrderItems: props.orderItems || [],
            });

            toast({
                title: "Order Updated",
                description: "The order has been successfully edited and inventory re-adjusted.",
            });

            await recordAgreedOnOrder(order.id, flagCheck.agreedProductIds).catch(() => {});

            await recordToFollow(order.id, props.orderItems || [], values.orderItems, ticked, osProductIds).catch((e) =>
                toast({ variant: 'destructive', title: 'Order saved, but the to-follow items were not', description: e.message }));

            // A payment entered through the edit may have finished paying the order.
            await fetch('/api/priority/paid-check', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ orderId: order.id }),
            }).catch(() => {});

            window.location.reload();
        } catch (e: any) {
            console.error("Order edit failed:", e);
            toast({
                variant: 'destructive',
                title: 'Edit Failed',
                description: e.message || 'Could not update the order due to an error.',
            });
        }
    }

    async function onSubmit(values: OrderFormValues) {
        if (isEditing) {
            await handleEditSubmit(values);
        } else {
            await handleCreateSubmit(values);
        }
    }

    return {
        isEditing,
        form,
        dialogOpen,
        handleOpenChange,
        selectedCustomer,
        setSelectedCustomer,
        customerSearch,
        setCustomerSearch,
        productSearch,
        setProductSearch,
        productPriceCache,
        canManagePrices,
        currentUserName,
        customerResults,
        isSearchingCustomers,
        productResults,
        isSearchingProducts,
        variantSelectionProduct,
        setVariantSelectionProduct,
        variantSelectionOptions,
        setVariantSelectionOptions,
        fields,
        append,
        remove,
        subtotal,
        totalDiscount,
        insuranceFee,
        shippingFee,
        rawTotal,
        overpaymentApplied,
        totalAmount,
        addCustomerOpen,
        setAddCustomerOpen,
        addProductOpen,
        setAddProductOpen,
        canAddProduct,
        carryOverAdds,
        setCarryOverAdds,
        toFollow,
        setToFollow,
        urgentNote,
        setUrgentNote,
        onSubmit
    };
}
