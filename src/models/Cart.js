const mongoose = require("mongoose");

const cartItemSchema = new mongoose.Schema({
    product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
    sku: { type: String, required: true, trim: true },
    variantSku: { type: String, default: "", trim: true },
    quantity: { type: Number, required: true, min: 1, max: 999 },
    addedPrice: { type: Number, default: 0, min: 0 }
}, { _id: false });

const cartSchema = new mongoose.Schema({
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    items: { type: [cartItemSchema], default: [] },
    couponCode: { type: String, default: "", uppercase: true, trim: true }
}, {
    timestamps: true
});

module.exports = mongoose.model("Cart", cartSchema);
