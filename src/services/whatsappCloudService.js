const crypto = require("crypto");

/**
 * Optional WhatsApp Business Cloud API Integration
 * Strictly opt-in via server environment variables. Never exposes tokens to frontend.
 * Note: Click-to-chat (wa.me) links do NOT send or receive messages automatically.
 */
function getCloudConfig() {
    return {
        accessToken: process.env.WHATSAPP_CLOUD_ACCESS_TOKEN || "",
        phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || "",
        verifyToken: process.env.WHATSAPP_VERIFY_TOKEN || "",
        appSecret: process.env.WHATSAPP_APP_SECRET || "",
        apiVersion: process.env.WHATSAPP_API_VERSION || "v21.0"
    };
}

function isCloudApiConfigured() {
    const cfg = getCloudConfig();
    return Boolean(cfg.accessToken && cfg.phoneNumberId);
}

function verifyWebhookSignature(rawBody, signatureHeader) {
    const cfg = getCloudConfig();
    if (!cfg.appSecret || !rawBody || !signatureHeader) return false;
    const expected = "sha256=" + crypto.createHmac("sha256", cfg.appSecret).update(rawBody).digest("hex");
    try {
        const a = Buffer.from(expected, "utf8");
        const b = Buffer.from(String(signatureHeader), "utf8");
        return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch {
        return false;
    }
}

async function sendCloudTemplateMessage({ toPhone, templateName, languageCode = "en", components = [] }) {
    if (!isCloudApiConfigured()) {
        return { sent: false, reason: "cloud_api_not_configured" };
    }
    const cfg = getCloudConfig();
    const cleanPhone = String(toPhone || "").replace(/\D/g, "");
    if (!cleanPhone) return { sent: false, reason: "invalid_recipient" };

    const res = await fetch(`https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/messages`, {
        method: "POST",
        headers: {
            "Authorization": `Bearer ${cfg.accessToken}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            messaging_product: "whatsapp",
            to: cleanPhone,
            type: "template",
            template: { name: templateName, language: { code: languageCode }, components }
        })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        return { sent: false, reason: data?.error?.message || `HTTP ${res.status}` };
    }
    return { sent: true, messageId: data?.messages?.[0]?.id || "" };
}

module.exports = { getCloudConfig, isCloudApiConfigured, verifyWebhookSignature, sendCloudTemplateMessage };
