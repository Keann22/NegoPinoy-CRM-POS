import * as z from "zod";

export const orderItemSchema = z.object({
  productId: z.string(),
  productName: z.string(),
  quantity: z.coerce.number().min(1, "Quantity must be at least 1"),
  costPriceAtSale: z.coerce.number(),
  sellingPriceAtSale: z.coerce.number().min(0, "Price cannot be negative"),
  discount: z.coerce.number().min(0, "Discount must be non-negative").optional(),
  // Which price from the product's price list this line uses (see lib/pricing.ts).
  // Null on lines saved before price types existed.
  priceType: z.enum(["regular", "sale", "ads", "live", "installment", "custom"]).nullable().optional(),
  priceOverrideReason: z.string().nullable().optional(),
  priceOverrideBy: z.string().nullable().optional(),
  // Item out at the supplier: the agent ticked "customer knows and agrees" (not saved on the line).
  supplierFlagAck: z.boolean().optional(),
}).refine(data => (data.discount || 0) <= data.sellingPriceAtSale, {
    message: "Discount cannot be greater than the selling price.",
    path: ["discount"],
}).refine(data => data.priceType !== 'custom' || !!data.priceOverrideReason?.trim(), {
    message: "A reason is required for a custom price.",
    path: ["priceOverrideReason"],
});

export const orderSchema = z.object({
  customerId: z.string({ required_error: "Please select a customer." }),
  orderDate: z.date({ required_error: "An order date is required." }),
  orderItems: z.array(orderItemSchema).min(1, "Please add at least one product to the order."),
  paymentType: z.enum(["Full Payment", "Lay-away", "Installment", "COD", "Pending"], { required_error: "You need to select a payment type." }),
  installmentMonths: z.coerce.number().positive("Must be a positive number.").optional(),
  monthlyPayment: z.coerce.number().positive("Must be a positive number.").optional(),
  orderStatus: z.string(),
  onHoldReason: z.string().optional(),
  amountPaid: z.coerce.number().min(0).optional(),
  isDownpaymentCOD: z.boolean().default(false),
  shippingDetails: z.string().optional(),
  trackingNumber: z.string().optional(),
  includeInsurance: z.boolean().default(true),
  applyOverpayment: z.boolean().default(false),
  platformFees: z.coerce.number().min(0).optional(),
  proofOfPayment: z.any().optional(),
  isInstallmentFirstTimer: z.boolean().default(false),
}).refine(data => {
    if (data.paymentType === 'Installment') {
        return data.installmentMonths && data.installmentMonths > 0;
    }
    return true;
}, {
    message: "Installment months are required for installment plans.",
    path: ["installmentMonths"],
}).refine(data => {
    if (data.paymentType === 'Installment') {
        return data.monthlyPayment && data.monthlyPayment > 0;
    }
    return true;
}, {
    message: "Monthly payment is required for installment plans.",
    path: ["monthlyPayment"],
});

export type OrderFormValues = z.infer<typeof orderSchema>;

export type Customer = {
  id: string;
  firstName: string;
  lastName: string;
  assigned_agent_id?: string | null;
  assigned_agent_name?: string | null;
  assigned_source?: string | null;
  [key: string]: any;
};

export type StockBatch = {
  batchId: string;
  purchaseDate: string;
  originalQty: number;
  remainingQty: number;
  unitCost: number;
  supplierName: string;
}

export type Product = { id: string; name: string; quantityOnHand: number; sellingPrice: number; stockBatches: StockBatch[]; hasVariants?: boolean; [key: string]: any; };
