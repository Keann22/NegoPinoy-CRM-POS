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
import { buildPriceList, defaultPriceType, resolvePrice, selectWithPriceColumns, type PriceList } from "@/lib/pricing";
import type { CarryOver } from "@/lib/services/carryover-service";
import { readOrderCarriedAmounts, type OrderCarriedAmounts } from "@/lib/services/orders/order-utils";
import type { VariantOption } from "@/components/dashboard/orders/VariantSelectionDialog";
import {
    submitCreateOrder,
    submitEditOrder,
    type OrderDialogEditItem,
    type OrderDialogEditOrder,
} from "./orders/order-dialog-submit";
import { mergeEditOrderItemsWithPrefill } from "./orders/apply-order-prefill";
import type { OrderDialogPrefill } from "@/types/order-prefill.types";

type UseOrderDialogProps = {
    mode: 'create' | 'edit';
    order?: OrderDialogEditOrder;
    orderItems?: OrderDialogEditItem[];
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    onOrderAdded?: () => void;
    onOrderCreated?: (orderId: string, values: OrderFormValues) => void | Promise<void>;
    onOrderSaved?: (orderId: string, values: OrderFormValues) => void | Promise<void>;
    prefill?: OrderDialogPrefill | null;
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
    const isControlled = props.open !== undefined;
    const dialogOpen = isControlled ? Boolean(props.open) : internalOpen;

    const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
    // "To follow" items: added from earlier orders (new order) / ticked when removed (edit).
    const [carryOverAdds, setCarryOverAdds] = useState<CarryOver[]>([]);
    const [toFollow, setToFollow] = useState<Record<string, boolean>>({});
    // "Urgent" on a new order: null = not ticked, otherwise the note.
    const [urgentNote, setUrgentNote] = useState<string | null>(null);
    // Edit: store credit used at creation and bus shipping fee, kept on the total.
    const [carried, setCarried] = useState<OrderCarriedAmounts>({ creditApplied: 0, shippingFee: 0, amountPaid: 0, oldTotal: 0 });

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

    // Declare before reset effects so useFieldArray subscribes before initial mount resets fire.
    const { fields, append, remove } = useFieldArray({
        control: form.control,
        name: "orderItems"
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

        if (isControlled && props.onOpenChange) {
            props.onOpenChange(isOpen);
        } else {
            setInternalOpen(isOpen);
        }
    };

    useEffect(() => {
        if (!isEditing && dialogOpen && props.prefill) {
            const p = props.prefill;
            form.reset({
                customerId: p.customer?.id || '',
                orderDate: new Date(),
                orderItems: (p.items || [])
                    .filter((i) => i.op !== 'remove' && Boolean(i.productId))
                    .map((i) => ({
                        productId: i.productId,
                        productName: i.productName,
                        quantity: Math.max(1, i.quantity),
                        costPriceAtSale: i.costPriceAtSale,
                        sellingPriceAtSale: i.sellingPriceAtSale,
                        discount: 0,
                        priceType: i.priceType,
                    })),
                paymentType: p.paymentType || 'COD',
                orderStatus: 'Processing',
                amountPaid: 0,
                shippingDetails: p.shippingDetails || '',
                includeInsurance: true,
                applyOverpayment: false,
                platformFees: 0,
                proofOfPayment: [],
                isInstallmentFirstTimer: Boolean(p.isInstallmentFirstTimer),
            });
            setSelectedCustomer(p.customer ?? null);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isEditing, dialogOpen, props.prefill]);

    useEffect(() => {
        if (isEditing && props.open && props.order && props.orderItems) {
            const order = props.order;
            const initialOrderItems = props.orderItems;
            const mergedItems = props.prefill
                ? mergeEditOrderItemsWithPrefill(initialOrderItems, props.prefill)
                : initialOrderItems.map((item) => ({
                    productId: item.productId,
                    productName: item.productName || "Unknown",
                    quantity: item.quantity,
                    costPriceAtSale: item.costPriceAtSale || 0,
                    sellingPriceAtSale: item.sellingPriceAtSale || 0,
                    discount: item.discount || 0,
                    priceType: (item.priceType ?? null) as OrderFormValues['orderItems'][number]['priceType'],
                    priceOverrideReason: item.priceOverrideReason ?? null,
                    priceOverrideBy: item.priceOverrideBy ?? null,
                }));

            form.reset({
                customerId: order.customerId,
                orderDate: new Date(order.orderDate),
                orderItems: mergedItems,
                paymentType: order.paymentType as OrderFormValues['paymentType'],
                installmentMonths: order.installmentMonths || undefined,
                monthlyPayment: order.monthlyPayment || undefined,
                orderStatus: order.orderStatus as OrderFormValues['orderStatus'],
                amountPaid: order.amountPaid || 0,
                shippingDetails: order.notes || "",
                trackingNumber: order.tracking_number || "",
                includeInsurance: order.insurance_fee !== 0,
                platformFees: order.platformFees || 0,
                proofOfPayment: (order.amountPaid || 0) > 0 ? [new File(["dummy"], "existing_proof.jpg", { type: "image/jpeg" })] : [],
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
                .catch(() => setCarried({ creditApplied: 0, shippingFee: 0, amountPaid: 0, oldTotal: 0 }));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isEditing && props.open, props.order, props.orderItems, props.prefill, form, supabase]);

    const [variantSelectionProduct, setVariantSelectionProduct] = useState<Product | null>(null);
    const [variantSelectionOptions, setVariantSelectionOptions] = useState<VariantOption[]>([]);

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
            const entries = (data as unknown as Array<Parameters<typeof buildPriceList>[0] & { id: string }>)
                .map((p) => [p.id, buildPriceList(p)] as const);
            setProductPriceCache(prev => ({ ...prev, ...Object.fromEntries(entries) }));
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
        if (isEditing) return;
        if (watchedPaymentType === 'Full Payment') {
            form.setValue('amountPaid', totalAmount);
        } else if (watchedPaymentType === 'COD' || watchedPaymentType === 'Pending') {
            form.setValue('amountPaid', 0);
        }
    }, [isEditing, totalAmount, form, watchedPaymentType]);

    async function onSubmit(values: OrderFormValues) {
        if (isEditing) {
            // An edit must never fall through to creating a new order.
            if (!props.order) {
                toast({ variant: "destructive", title: "Edit Failed", description: "The order to edit was not loaded. Close and reopen it." });
                return;
            }
            await submitEditOrder({
                values,
                supabase,
                userProfile,
                isManagement,
                selectedCustomer,
                order: props.order,
                originalOrderItems: props.orderItems || [],
                toFollow,
                toast,
                closeDialog: () => props.onOpenChange?.(false),
                onOrderSaved: props.onOrderSaved,
            });
        } else {
            await submitCreateOrder({
                values,
                supabase,
                userUid: user?.uid ?? '',
                userProfile,
                isManagement,
                selectedCustomer,
                carryOverAdds,
                urgentNote,
                form,
                toast,
                closeDialog: () => handleOpenChange(false),
                onOrderAdded: props.mode === 'create' ? props.onOrderAdded : undefined,
                onOrderCreated: props.mode === 'create' ? props.onOrderCreated : undefined,
                pushRoute: (url) => router.push(url),
            });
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
