const mongoose = require("mongoose");

const campaignSchema = new mongoose.Schema({
    title: { type: String, required: true, trim: true, maxlength: 120 },
    subtitle: { type: String, default: "", maxlength: 200 },
    description: { type: String, default: "", maxlength: 600 },
    occasion: { type: String, default: "Seasonal", maxlength: 60 },
    bannerImage: { type: String, default: "/assets/images/categories/gift-items.webp" },
    ctaText: { type: String, default: "Explore Campaign" },
    ctaLink: { type: String, default: "/shop.html" },
    collectionSlug: { type: String, default: "" },
    featuredProductSkus: { type: [String], default: [] },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    isActive: { type: Boolean, default: true }
}, { timestamps: true });

campaignSchema.index({ startDate: 1, endDate: 1, isActive: 1 });

module.exports = mongoose.model("Campaign", campaignSchema);
