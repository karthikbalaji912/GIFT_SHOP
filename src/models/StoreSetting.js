const mongoose = require("mongoose");

const storeSettingSchema = new mongoose.Schema({
    key: { type: String, unique: true, default: "default" },
    storeName: { type: String, default: "FRIENDZ GIFT SHOP" },
    tagline: { type: String, default: "Thoughtful Gifts. Beautiful Moments." },
    logoUrl: { type: String, default: "/assets/logo-400.webp" },
    contactPhone: { type: String, default: "" },
    contactEmail: { type: String, default: "" },
    whatsappNumber: { type: String, default: "918838632600" },
    whatsappConfig: {
        enabled: { type: Boolean, default: true },
        displayNumber: { type: String, default: "+91 883 863 2600" },
        floatingEnabled: { type: Boolean, default: true },
        floatingTooltip: { type: String, default: "Chat with FRIENDZ" },
        homepageCtaEnabled: { type: Boolean, default: true },
        productOrderEnabled: { type: Boolean, default: true },
        productAskEnabled: { type: Boolean, default: true },
        cartOrderEnabled: { type: Boolean, default: true },
        shareEnabled: { type: Boolean, default: true },
        defaultGreeting: { type: String, default: "Hello FRIENDZ GIFT SHOP! I would like help finding a gift." },
        ctaTexts: {
            homepage: { type: String, default: "LET'S CHAT ON WHATSAPP" },
            productOrder: { type: String, default: "Order via WhatsApp" },
            productAsk: { type: String, default: "Ask About This Product" },
            cartOrder: { type: String, default: "ORDER VIA WHATSAPP" }
        }
    },
    storeAddress: { type: String, default: "" },
    currency: { type: String, default: "INR" },
    currencySymbol: { type: String, default: "₹" },

    shippingCharge: { type: Number, default: 40, min: 0 },
    expressShippingCharge: { type: Number, default: 90, min: 0 },
    freeShippingThreshold: { type: Number, default: 499, min: 0 },
    minOrderAmount: { type: Number, default: 0, min: 0 },
    allowAllPincodes: { type: Boolean, default: true },
    serviceablePincodes: { type: [String], default: [] },
    deliveryEstimateStandard: { type: String, default: "3–5 business days" },
    deliveryEstimateExpress: { type: String, default: "1–2 business days" },

    codEnabled: { type: Boolean, default: true },
    codMaxAmount: { type: Number, default: 10000, min: 0 },
    upiEnabled: { type: Boolean, default: true },
    upiId: { type: String, default: "" },
    upiPayeeName: { type: String, default: "FRIENDZ Stationery Shop" },

    taxEnabled: { type: Boolean, default: false },
    taxLabel: { type: String, default: "GST" },
    taxRate: { type: Number, default: 0, min: 0, max: 50 },
    gstNumber: { type: String, default: "" }, // Never invented; configured by owner

    inventoryDeductPolicy: {
        type: String,
        enum: ["order_placed", "confirmed"],
        default: "order_placed"
    },

    isShopOpen: { type: Boolean, default: true },
    closedMessage: {
        type: String,
        default: "FRIENDZ Stationery Shop is currently closed for the day. Browse our catalog and check back soon!"
    },
    allowOrdersWhenClosed: { type: Boolean, default: false },
    lastClosedAt: { type: Date, default: null },
    lastClosedDate: { type: String, default: "" },
    lastClosedBy: { type: String, default: "" },

    announcementText: { type: String, default: "Free delivery on orders above ₹499 · Fresh stationery & curated gifts delivered to your doorstep" },
    announcementLink: { type: String, default: "/shop.html" },

    telegramEnabled: { type: Boolean, default: true },
    telegramLowStockEnabled: { type: Boolean, default: true },
    telegramOrdersEnabled: { type: Boolean, default: true },
    telegramDailySummaryEnabled: { type: Boolean, default: true }
}, { timestamps: true });

module.exports = mongoose.model("StoreSetting", storeSettingSchema);
