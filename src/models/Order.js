const mongoose = require("mongoose");

const ORDER_STATUSES = [
    "Order Placed",
    "Confirmed",
    "Processing",
    "Packed",
    "Shipped",
    "Out for Delivery",
    "Delivered",
    "Cancelled",
    "Return Requested",
    "Refunded"
];

const orderItemSchema = new mongoose.Schema({
    product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
    sku: { type: String, required: true },
    variantSku: { type: String, default: "" },
    variantLabel: { type: String, default: "" },
    name: { type: String, required: true },
    image: { type: String, default: "" },
    unitPrice: { type: Number, required: true, min: 0 },
    mrp: { type: Number, default: 0, min: 0 },
    costPrice: { type: Number, default: 0, min: 0 },
    quantity: { type: Number, required: true, min: 1 },
    lineTotal: { type: Number, required: true, min: 0 },
    lineDiscount: { type: Number, default: 0, min: 0 }
}, { _id: false });

const orderSchema = new mongoose.Schema({
    shop_name: { type: String, default: "glory", index: true },
    orderNumber: { type: String, required: true, unique: true },
    idempotencyKey: { type: String, unique: true, sparse: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    customer: {
        name: { type: String, required: true, trim: true },
        email: { type: String, default: "", lowercase: true, trim: true },
        phone: { type: String, required: true, trim: true }
    },
    shippingAddress: {
        fullName: { type: String, required: true },
        phone: { type: String, required: true },
        line1: { type: String, required: true },
        line2: { type: String, default: "" },
        landmark: { type: String, default: "" },
        city: { type: String, required: true },
        state: { type: String, required: true },
        pincode: { type: String, required: true }
    },
    items: { type: [orderItemSchema], required: true },
    subtotal: { type: Number, required: true, min: 0 },
    itemDiscount: { type: Number, default: 0, min: 0 },
    couponCode: { type: String, default: "" },
    couponDiscount: { type: Number, default: 0, min: 0 },
    shippingMethod: { type: String, enum: ["standard", "express", "pickup"], default: "standard" },
    shippingCharge: { type: Number, default: 0, min: 0 },
    taxLabel: { type: String, default: "GST" },
    taxRate: { type: Number, default: 0, min: 0 },
    taxAmount: { type: Number, default: 0, min: 0 },
    grandTotal: { type: Number, required: true, min: 0 },

    paymentMethod: { type: String, enum: ["COD", "UPI", "RAZORPAY"], required: true },
    paymentStatus: {
        type: String,
        enum: ["pending", "awaiting_verification", "paid", "failed", "refunded"],
        default: "pending",
        index: true
    },
    paymentDetails: {
        razorpayOrderId: { type: String, default: "" },
        razorpayPaymentId: { type: String, default: "" },
        razorpaySignature: { type: String, default: "" },
        upiRef: { type: String, default: "" },
        verifiedAt: { type: Date, default: null },
        verifiedBy: { type: String, default: "" },
        failureReason: { type: String, default: "" }
    },

    status: { type: String, enum: ORDER_STATUSES, default: "Order Placed", index: true },
    statusHistory: {
        type: [{
            status: { type: String, required: true },
            note: { type: String, default: "" },
            changedBy: { type: String, default: "system" },
            changedAt: { type: Date, default: Date.now }
        }],
        default: []
    },

    // Exact-once inventory tracking flags
    inventoryDeducted: { type: Boolean, default: false },
    inventoryRestored: { type: Boolean, default: false },
    couponCounted: { type: Boolean, default: false },

    customerNote: { type: String, default: "", maxlength: 500 },
    giftMessage: { type: String, default: "", maxlength: 400 },
    giftWrapping: {
        enabled: { type: Boolean, default: false },
        fee: { type: Number, default: 0, min: 0 },
        label: { type: String, default: "" }
    },
    internalNotes: {
        type: [{
            note: String,
            author: String,
            createdAt: { type: Date, default: Date.now }
        }],
        default: []
    },
    cancelReason: { type: String, default: "" },
    returnReason: { type: String, default: "" },
    orderDate: { type: String, index: true }, // YYYY-MM-DD in IST for daily reports
    deliveredAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null }
}, {
    timestamps: true
});

orderSchema.index({ createdAt: -1 });
orderSchema.index({ "customer.email": 1 });
orderSchema.index({ "customer.phone": 1 });
orderSchema.index({ "paymentDetails.razorpayOrderId": 1 });

orderSchema.statics.ORDER_STATUSES = ORDER_STATUSES;

module.exports = mongoose.model("Order", orderSchema);
