const mongoose = require("mongoose");

const inventoryMovementSchema = new mongoose.Schema({
    product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true, index: true },
    sku: { type: String, required: true, index: true },
    productName: { type: String, default: "" },
    variantSku: { type: String, default: "" },
    type: {
        type: String,
        enum: [
            "stock_in",
            "stock_out",
            "purchase",
            "pos_sale",
            "online_order",
            "order_cancel_restore",
            "manual_adjust",
            "opening_balance"
        ],
        required: true,
        index: true
    },
    delta: { type: Number, required: true },
    previousQuantity: { type: Number, required: true },
    newQuantity: { type: Number, required: true },
    unitCost: { type: Number, default: 0 },
    unitPrice: { type: Number, default: 0 },
    referenceType: { type: String, default: "" }, // "order", "manual", "pos", "csv_import"
    referenceId: { type: String, default: "" },
    notes: { type: String, default: "", maxlength: 400 },
    performedBy: { type: String, default: "system" }
}, {
    timestamps: true
});

inventoryMovementSchema.index({ createdAt: -1 });

module.exports = mongoose.model("InventoryMovement", inventoryMovementSchema);
