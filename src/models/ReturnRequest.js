const mongoose = require("mongoose");

const returnRequestSchema = new mongoose.Schema({
    order: { type: mongoose.Schema.Types.ObjectId, ref: "Order", required: true, index: true },
    orderNumber: { type: String, required: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    type: { type: String, enum: ["return", "refund"], default: "return" },
    reason: { type: String, required: true, trim: true, maxlength: 1000 },
    requestedAmount: { type: Number, required: true, min: 0 },
    refundAmount: { type: Number, default: 0, min: 0 },
    status: {
        type: String,
        enum: ["requested", "approved", "rejected", "received", "refunded"],
        default: "requested",
        index: true
    },
    adminNote: { type: String, default: "", maxlength: 600 },
    processedBy: { type: String, default: "" },
    processedAt: { type: Date, default: null }
}, {
    timestamps: true
});

module.exports = mongoose.model("ReturnRequest", returnRequestSchema);
