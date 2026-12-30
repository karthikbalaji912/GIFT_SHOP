const mongoose = require("mongoose");

const giftCollectionSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true, maxlength: 100 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    description: { type: String, default: "", maxlength: 300 },
    image: { type: String, default: "/assets/images/categories/gift-items.webp" },
    categorySlugs: { type: [String], default: [] },
    searchKeywords: { type: [String], default: [] },
    productSkus: { type: [String], default: [] },
    recipients: { type: [String], default: [] },
    occasions: { type: [String], default: [] },
    sortOrder: { type: Number, default: 0 },
    isFeatured: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true }
}, { timestamps: true });

giftCollectionSchema.index({ sortOrder: 1, name: 1 });

module.exports = mongoose.model("GiftCollection", giftCollectionSchema);
