const mongoose = require("mongoose");

const backInStockSchema = new mongoose.Schema({
    product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true, index: true },
    sku: { type: String, required: true, index: true },
    email: { type: String, lowercase: true, trim: true, default: "" },
    phone: { type: String, trim: true, default: "" },
    notified: { type: Boolean, default: false },
    notifiedAt: { type: Date, default: null }
}, { timestamps: true });

backInStockSchema.index({ sku: 1, email: 1 });

module.exports = mongoose.model("BackInStockAlert", backInStockSchema);
