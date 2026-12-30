const mongoose = require("mongoose");

const variantSchema = new mongoose.Schema({
    sku: { type: String, required: true, trim: true },
    label: { type: String, required: true, trim: true },
    color: { type: String, default: "", trim: true },
    size: { type: String, default: "", trim: true },
    packSize: { type: String, default: "", trim: true },
    price: { type: Number, required: true, min: 0 },
    mrp: { type: Number, default: 0, min: 0 },
    cost_price: { type: Number, default: 0, min: 0 },
    quantity: { type: Number, default: 0, min: 0 },
    img: { type: String, default: "" },
    isActive: { type: Boolean, default: true }
}, { _id: true });

const productSchema = new mongoose.Schema({
    // Legacy preserved fields (100% compatible with existing 78 products in friendz_shop)
    shop_name: { type: String, default: "glory", index: true },
    sku: { type: String, unique: true, required: true, trim: true },
    name: { type: String, required: true, trim: true, maxlength: 180 },
    price: { type: Number, default: 0, min: 0 },
    cost_price: { type: Number, default: 0, min: 0 },
    quantity: { type: Number, default: 0, min: 0 },
    reorder_threshold: { type: Number, default: 5, min: 0 },
    img: { type: String, default: "" },
    sales: {
        type: [{
            date: String,
            amount: Number,
            cost: Number,
            qty: Number,
            orderNumber: String
        }],
        default: []
    },

    // E-commerce fields
    slug: { type: String, unique: true, sparse: true, lowercase: true, trim: true },
    shortDescription: { type: String, default: "", maxlength: 300 },
    description: { type: String, default: "", maxlength: 4000 },
    mrp: { type: Number, default: 0, min: 0 },
    images: { type: [String], default: [] },
    imageAlt: { type: String, default: "", maxlength: 200 },
    imageStatus: {
        type: String,
        enum: ["unique", "category_placeholder", "needs_verification", "missing"],
        default: "category_placeholder",
        index: true
    },
    imageVerified: { type: Boolean, default: false },
    category: { type: mongoose.Schema.Types.ObjectId, ref: "Category", default: null },
    categorySlug: { type: String, default: "other-products", index: true },
    categoryName: { type: String, default: "Other Products" },
    brand: { type: mongoose.Schema.Types.ObjectId, ref: "Brand", default: null },
    brandName: { type: String, default: "FRIENDZ", index: true },
    variants: { type: [variantSchema], default: [] },
    specifications: {
        type: [{
            key: { type: String, trim: true },
            value: { type: String, trim: true }
        }],
        default: []
    },
    tags: { type: [String], default: [] },
    recipients: { type: [String], default: [] },
    occasions: { type: [String], default: [] },
    giftStyle: { type: String, default: "" },
    isFeatured: { type: Boolean, default: false, index: true },
    isBestseller: { type: Boolean, default: false, index: true },
    isNewArrival: { type: Boolean, default: false, index: true },
    isVisible: { type: Boolean, default: true, index: true },
    ratingAvg: { type: Number, default: 0, min: 0, max: 5 },
    ratingCount: { type: Number, default: 0, min: 0 },
    soldCount: { type: Number, default: 0, min: 0 },

    // Telegram alert deduplication flags
    lowStockAlertSent: { type: Boolean, default: false },
    outOfStockAlertSent: { type: Boolean, default: false }
}, {
    timestamps: true
});

productSchema.index({ name: "text", sku: "text", brandName: "text", categoryName: "text", tags: "text", description: "text" });
productSchema.index({ price: 1 });
productSchema.index({ soldCount: -1 });
productSchema.index({ createdAt: -1 });
productSchema.index({ ratingAvg: -1 });

productSchema.virtual("discountPercent").get(function () {
    const mrp = this.mrp || 0;
    if (mrp > this.price && this.price > 0) {
        return Math.round(((mrp - this.price) / mrp) * 100);
    }
    return 0;
});

productSchema.set("toJSON", { virtuals: true });
productSchema.set("toObject", { virtuals: true });

module.exports = mongoose.model("Product", productSchema);
