const { StoreSetting } = require("../models");
const config = require("../config/env");

let cachedSettings = null;
let cacheTime = 0;
const CACHE_TTL_MS = 10000;

async function getSettings(forceRefresh = false) {
    if (!forceRefresh && cachedSettings && Date.now() - cacheTime < CACHE_TTL_MS) {
        return cachedSettings;
    }
    let doc = await StoreSetting.findOne({ key: "default" });
    if (!doc) {
        doc = await StoreSetting.create({
            key: "default",
            storeName: config.storeName,
            contactPhone: config.defaults.supportPhone,
            contactEmail: config.defaults.supportEmail,
            whatsappNumber: config.defaults.whatsappNumber,
            storeAddress: config.defaults.storeAddress,
            upiId: config.defaults.upiId,
            gstNumber: config.defaults.gstNumber
        });
    }
    cachedSettings = doc;
    cacheTime = Date.now();
    return doc;
}

function invalidateSettingsCache() {
    cachedSettings = null;
    cacheTime = 0;
}

function getPublicSettings(doc) {
    return {
        storeName: doc.storeName,
        tagline: doc.tagline,
        logoUrl: doc.logoUrl || "/assets/logo-400.webp",
        contactPhone: doc.contactPhone,
        contactEmail: doc.contactEmail,
        whatsappNumber: (doc.whatsappNumber || "918838632600").replace(/\D/g, "") || "918838632600",
        whatsappConfig: {
            enabled: doc.whatsappConfig?.enabled !== false,
            displayNumber: doc.whatsappConfig?.displayNumber || "+91 883 863 2600",
            floatingEnabled: doc.whatsappConfig?.floatingEnabled !== false,
            floatingTooltip: doc.whatsappConfig?.floatingTooltip || "Chat with FRIENDZ",
            homepageCtaEnabled: doc.whatsappConfig?.homepageCtaEnabled !== false,
            productOrderEnabled: doc.whatsappConfig?.productOrderEnabled !== false,
            productAskEnabled: doc.whatsappConfig?.productAskEnabled !== false,
            cartOrderEnabled: doc.whatsappConfig?.cartOrderEnabled !== false,
            shareEnabled: doc.whatsappConfig?.shareEnabled !== false,
            defaultGreeting: doc.whatsappConfig?.defaultGreeting || "Hello FRIENDZ GIFT SHOP! I would like help finding a gift.",
            ctaTexts: {
                homepage: doc.whatsappConfig?.ctaTexts?.homepage || "LET'S CHAT ON WHATSAPP",
                productOrder: doc.whatsappConfig?.ctaTexts?.productOrder || "Order via WhatsApp",
                productAsk: doc.whatsappConfig?.ctaTexts?.productAsk || "Ask About This Product",
                cartOrder: doc.whatsappConfig?.ctaTexts?.cartOrder || "ORDER VIA WHATSAPP"
            }
        },
        storeAddress: doc.storeAddress,
        currency: doc.currency,
        currencySymbol: doc.currencySymbol,
        shippingCharge: doc.shippingCharge,
        expressShippingCharge: doc.expressShippingCharge,
        freeShippingThreshold: doc.freeShippingThreshold,
        minOrderAmount: doc.minOrderAmount,
        allowAllPincodes: doc.allowAllPincodes,
        serviceablePincodes: doc.serviceablePincodes,
        deliveryEstimateStandard: doc.deliveryEstimateStandard,
        deliveryEstimateExpress: doc.deliveryEstimateExpress,
        codEnabled: doc.codEnabled,
        codMaxAmount: doc.codMaxAmount,
        upiEnabled: doc.upiEnabled && Boolean(doc.upiId),
        upiId: doc.upiId || "",
        upiPayeeName: doc.upiPayeeName || doc.storeName,
        razorpayEnabled: Boolean(config.razorpay.keyId && config.razorpay.keySecret),
        razorpayKeyId: config.razorpay.keyId ? config.razorpay.keyId : "",
        taxEnabled: doc.taxEnabled,
        taxLabel: doc.taxLabel,
        taxRate: doc.taxRate,
        gstNumber: doc.gstNumber,
        isShopOpen: doc.isShopOpen,
        closedMessage: doc.closedMessage,
        allowOrdersWhenClosed: doc.allowOrdersWhenClosed,
        lastClosedAt: doc.lastClosedAt,
        lastClosedDate: doc.lastClosedDate,
        announcementText: doc.announcementText,
        announcementLink: doc.announcementLink
    };
}

module.exports = { getSettings, invalidateSettingsCache, getPublicSettings };
