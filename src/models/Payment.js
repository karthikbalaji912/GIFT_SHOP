const mongoose = require("mongoose");

// 100% backward compatible with existing `payments` collection
const paymentSchema = new mongoose.Schema({
    shop_name: { type: String, default: "glory", index: true },
    type: {
        type: String,
        enum: ["APS", "CASH", "GPAY", "UPI", "RAZORPAY", "COD"],
        required: true
    },
    amount: { type: Number, required: true, min: 0 },
    employee: { type: String, required: true, trim: true },
    date: { type: Date, default: Date.now, index: true },
    order: { type: mongoose.Schema.Types.ObjectId, ref: "Order", default: null },
    orderNumber: { type: String, default: "" },
    reference: { type: String, default: "" },
    source: { type: String, enum: ["pos_aadhaar", "online_order", "manual"], default: "pos_aadhaar" },
    status: { type: String, enum: ["completed", "pending", "failed", "refunded"], default: "completed" },
    notes: { type: String, default: "" }
}, {
    timestamps: false
});

module.exports = mongoose.model("Payment", paymentSchema);
