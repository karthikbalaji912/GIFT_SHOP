const { TelegramBot } = require("node-telegram-bot-api");
const config = require("../config/env");
const { NotificationLog } = require("../models");
const { escapeHtml } = require("../utils/escape");
const { formatDateTimeIST } = require("../utils/format");
const { getSettings } = require("./settingsService");

let botInstance = null;

function isConfigured() {
    return Boolean(config.telegram.token && config.telegram.chatId);
}

function getBot() {
    if (!isConfigured()) return null;
    if (!botInstance) {
        try {
            botInstance = new TelegramBot(config.telegram.token, { polling: false });
        } catch (err) {
            console.error("[TELEGRAM] Failed to initialize bot:", err.message);
            return null;
        }
    }
    return botInstance;
}

function formatFooter(dateTime) {
    const dt = dateTime || formatDateTimeIST();
    return [
        "━━━━━━━━━━━━━━━━━━━━━━",
        `🕒 <b>Time :</b> ${escapeHtml(dt.time)}`,
        `📅 <b>Date :</b> ${escapeHtml(dt.date)}`,
        "━━━━━━━━━━━━━━━━━━━━━━",
        "🤖 <b>FRIENDZ Notification System</b>"
    ].join("\n");
}

async function sendTelegramMessage({ eventType, title, htmlBody, dedupKey = null, metadata = {}, force = false }) {
    const settings = await getSettings();

    if (!force && !settings.telegramEnabled) {
        return { status: "skipped", reason: "telegram_disabled" };
    }

    // Deduplication check via unique NotificationLog.dedupKey
    if (dedupKey) {
        const existing = await NotificationLog.findOne({ dedupKey });
        if (existing) {
            return { status: "skipped", reason: "duplicate", logId: existing._id };
        }
    }

    const fullMessage = `${htmlBody.trim()}\n\n${formatFooter()}`;

    if (!isConfigured()) {
        await NotificationLog.create({
            channel: "telegram",
            eventType,
            dedupKey: dedupKey || undefined,
            recipient: "unconfigured",
            title,
            message: fullMessage,
            status: "skipped",
            error: "TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not configured",
            metadata
        }).catch(() => {});
        return { status: "skipped", reason: "not_configured" };
    }

    const bot = getBot();
    if (!bot) {
        return { status: "failed", reason: "bot_init_failed" };
    }

    try {
        await bot.sendMessage(config.telegram.chatId, fullMessage, { parse_mode: "HTML" });
        await NotificationLog.create({
            channel: "telegram",
            eventType,
            dedupKey: dedupKey || undefined,
            recipient: String(config.telegram.chatId).slice(-4).padStart(String(config.telegram.chatId).length, "*"),
            title,
            message: fullMessage,
            status: "sent",
            metadata
        }).catch(() => {});
        return { status: "sent" };
    } catch (err) {
        const errMsg = err?.response?.body?.description || err.message || "Unknown Telegram error";
        console.error(`[TELEGRAM] Error (${eventType}):`, errMsg);
        await NotificationLog.create({
            channel: "telegram",
            eventType,
            dedupKey: dedupKey || undefined,
            recipient: "configured",
            title,
            message: fullMessage,
            status: "failed",
            error: errMsg,
            metadata
        }).catch(() => {});
        return { status: "failed", error: errMsg };
    }
}

async function sendLowStockAlert(product, cycleId = "") {
    const settings = await getSettings();
    if (!settings.telegramLowStockEnabled) return { status: "skipped", reason: "disabled" };
    const htmlBody = [
        "⚠️ <b>LOW STOCK ALERT</b>",
        "",
        `🏪 <b>${escapeHtml(settings.storeName)}</b>`,
        "",
        `📦 <b>Product :</b> ${escapeHtml(product.name)}`,
        `🔖 <b>SKU :</b> ${escapeHtml(product.sku)}`,
        `📉 <b>Stock Left :</b> ${escapeHtml(product.quantity)}`,
        `⚠️ <b>Reorder Level :</b> ${escapeHtml(product.reorder_threshold)}`
    ].join("\n");
    return sendTelegramMessage({
        eventType: "low_stock",
        title: `Low Stock: ${product.name}`,
        htmlBody,
        dedupKey: cycleId ? `low_stock:${product.sku}:${cycleId}` : undefined,
        metadata: { sku: product.sku, quantity: product.quantity }
    });
}

async function sendOutOfStockAlert(product, cycleId = "") {
    const settings = await getSettings();
    if (!settings.telegramLowStockEnabled) return { status: "skipped", reason: "disabled" };
    const htmlBody = [
        "❌ <b>OUT OF STOCK</b>",
        "",
        `🏪 <b>${escapeHtml(settings.storeName)}</b>`,
        "",
        `📦 <b>Product :</b> ${escapeHtml(product.name)}`,
        `🔖 <b>SKU :</b> ${escapeHtml(product.sku)}`,
        "",
        "🚫 <b>Stock Left :</b> 0",
        "🛒 <b>Please Restock Immediately</b>"
    ].join("\n");
    return sendTelegramMessage({
        eventType: "out_of_stock",
        title: `Out of Stock: ${product.name}`,
        htmlBody,
        dedupKey: cycleId ? `out_of_stock:${product.sku}:${cycleId}` : undefined,
        metadata: { sku: product.sku, quantity: 0 }
    });
}

async function sendNewOrderAlert(order) {
    const settings = await getSettings();
    if (!settings.telegramOrdersEnabled) return { status: "skipped", reason: "disabled" };
    const isCOD = order.paymentMethod === "COD";
    const eventType = isCOD ? "cod_order" : "new_order";
    const heading = isCOD ? "💵 <b>NEW COD ORDER RECEIVED</b>" : "🛍️ <b>NEW ONLINE ORDER</b>";
    const itemsList = (order.items || [])
        .slice(0, 8)
        .map(i => `• ${escapeHtml(i.name)} × ${i.quantity} (₹${i.lineTotal})`)
        .join("\n");
    const moreCount = (order.items || []).length > 8 ? `\n• ...and ${order.items.length - 8} more item(s)` : "";

    const htmlBody = [
        heading,
        "",
        `🧾 <b>Order ID :</b> ${escapeHtml(order.orderNumber)}`,
        `👤 <b>Customer :</b> ${escapeHtml(order.customer?.name)}`,
        `📞 <b>Phone :</b> ${escapeHtml(order.customer?.phone)}`,
        `💳 <b>Payment :</b> ${escapeHtml(order.paymentMethod)} (${escapeHtml(order.paymentStatus)})`,
        `💰 <b>Total :</b> ₹${escapeHtml(order.grandTotal)}`,
        `📍 <b>City :</b> ${escapeHtml(order.shippingAddress?.city)}, ${escapeHtml(order.shippingAddress?.pincode)}`,
        "",
        "📦 <b>Items :</b>",
        itemsList + moreCount
    ].join("\n");

    return sendTelegramMessage({
        eventType,
        title: `New Order ${order.orderNumber}`,
        htmlBody,
        dedupKey: `new_order:${order.orderNumber}`,
        metadata: { orderNumber: order.orderNumber, paymentMethod: order.paymentMethod, total: order.grandTotal }
    });
}

async function sendPaymentSuccessAlert(order, paymentRef = "") {
    const settings = await getSettings();
    if (!settings.telegramOrdersEnabled) return { status: "skipped", reason: "disabled" };
    const htmlBody = [
        "✅ <b>PAYMENT RECEIVED</b>",
        "",
        `🧾 <b>Order ID :</b> ${escapeHtml(order.orderNumber)}`,
        `👤 <b>Customer :</b> ${escapeHtml(order.customer?.name)}`,
        `💳 <b>Method :</b> ${escapeHtml(order.paymentMethod)}`,
        paymentRef ? `🔑 <b>Ref ID :</b> ${escapeHtml(paymentRef)}` : "",
        `💰 <b>Amount Paid :</b> ₹${escapeHtml(order.grandTotal)}`
    ].filter(Boolean).join("\n");

    return sendTelegramMessage({
        eventType: "payment_success",
        title: `Payment Received ${order.orderNumber}`,
        htmlBody,
        dedupKey: `payment_success:${order.orderNumber}:${paymentRef || "paid"}`,
        metadata: { orderNumber: order.orderNumber, paymentRef }
    });
}

async function sendOrderCancelledAlert(order, reason = "") {
    const settings = await getSettings();
    if (!settings.telegramOrdersEnabled) return { status: "skipped", reason: "disabled" };
    const htmlBody = [
        "🚫 <b>ORDER CANCELLED</b>",
        "",
        `🧾 <b>Order ID :</b> ${escapeHtml(order.orderNumber)}`,
        `👤 <b>Customer :</b> ${escapeHtml(order.customer?.name)}`,
        `💰 <b>Value :</b> ₹${escapeHtml(order.grandTotal)}`,
        `💳 <b>Payment :</b> ${escapeHtml(order.paymentMethod)} (${escapeHtml(order.paymentStatus)})`,
        reason ? `📝 <b>Reason :</b> ${escapeHtml(reason)}` : ""
    ].filter(Boolean).join("\n");

    return sendTelegramMessage({
        eventType: "order_cancelled",
        title: `Order Cancelled ${order.orderNumber}`,
        htmlBody,
        dedupKey: `order_cancelled:${order.orderNumber}`,
        metadata: { orderNumber: order.orderNumber, reason }
    });
}

async function sendInventoryUpdateAlert({ product, delta, newQuantity, type, performedBy }) {
    const settings = await getSettings();
    if (!settings.telegramLowStockEnabled) return { status: "skipped", reason: "disabled" };
    if (Math.abs(delta) < 10 && type !== "purchase") return { status: "skipped", reason: "minor_adjustment" };
    const htmlBody = [
        "📦 <b>INVENTORY UPDATED</b>",
        "",
        `🏷️ <b>Product :</b> ${escapeHtml(product.name)}`,
        `🔖 <b>SKU :</b> ${escapeHtml(product.sku)}`,
        `🔄 <b>Change :</b> ${delta > 0 ? "+" : ""}${escapeHtml(delta)} (${escapeHtml(type)})`,
        `📊 <b>New Stock :</b> ${escapeHtml(newQuantity)}`,
        `👤 <b>By :</b> ${escapeHtml(performedBy || "admin")}`
    ].join("\n");

    return sendTelegramMessage({
        eventType: "inventory_update",
        title: `Inventory Update: ${product.name}`,
        htmlBody,
        metadata: { sku: product.sku, delta, newQuantity }
    });
}

async function sendDailySalesSummary({ date, totalRevenue, posRevenue, onlineOrdersRevenue, onlineOrdersCount, productsSold, grossProfit, netProfit }) {
    const settings = await getSettings();
    if (!settings.telegramDailySummaryEnabled) return { status: "skipped", reason: "disabled" };
    const htmlBody = [
        `📊 <b>DAILY SALES SUMMARY (${escapeHtml(date)})</b>`,
        "",
        `🏪 <b>${escapeHtml(settings.storeName)}</b>`,
        "",
        `💰 <b>Total Revenue :</b> ₹${escapeHtml(totalRevenue)}`,
        `🏬 <b>In-Store POS :</b> ₹${escapeHtml(posRevenue)}`,
        `🌐 <b>Online Orders :</b> ₹${escapeHtml(onlineOrdersRevenue)} (${escapeHtml(onlineOrdersCount)} orders)`,
        `📦 <b>Units Sold :</b> ${escapeHtml(productsSold)}`,
        `📈 <b>Gross Profit :</b> ₹${escapeHtml(grossProfit)}`,
        `✨ <b>Net Profit :</b> ₹${escapeHtml(netProfit)}`
    ].join("\n");

    return sendTelegramMessage({
        eventType: "daily_sales_summary",
        title: `Daily Sales Summary ${date}`,
        htmlBody,
        dedupKey: `daily_sales_summary:${date}`,
        metadata: { date, totalRevenue }
    });
}

async function sendClosingReport({
    date,
    totalRevenue = 0,
    payments = {},
    productsSold = 0,
    lowStockCount = 0,
    outOfStockCount = 0,
    onlineOrdersCount = 0,
    onlineOrdersRevenue = 0,
    grossProfit = 0,
    netProfit = 0
}) {
    const settings = await getSettings();
    const htmlBody = [
        `🏪 <b>${escapeHtml(settings.storeName.toUpperCase())}</b>`,
        "📊 <b>DAILY CLOSING REPORT</b>",
        date ? `📆 <b>Report Date :</b> ${escapeHtml(date)}` : "",
        "",
        `💰 <b>Total Revenue :</b> ₹${escapeHtml(totalRevenue)}`,
        `🌐 <b>Online Orders :</b> ${escapeHtml(onlineOrdersCount)} (₹${escapeHtml(onlineOrdersRevenue)})`,
        `💵 <b>Cash :</b> ₹${escapeHtml(payments.CASH || 0)}`,
        `📱 <b>GPay :</b> ₹${escapeHtml(payments.GPAY || 0)}`,
        `💳 <b>APS :</b> ₹${escapeHtml(payments.APS || 0)}`,
        `📲 <b>UPI (Online) :</b> ₹${escapeHtml(payments.UPI || 0)}`,
        `🏦 <b>Razorpay :</b> ₹${escapeHtml(payments.RAZORPAY || 0)}`,
        `🚚 <b>COD :</b> ₹${escapeHtml(payments.COD || 0)}`,
        "",
        `📦 <b>Products Sold :</b> ${escapeHtml(productsSold)}`,
        `📈 <b>Gross Profit :</b> ₹${escapeHtml(grossProfit)}`,
        `✨ <b>Net Profit :</b> ₹${escapeHtml(netProfit)}`,
        `📉 <b>Low Stock Items :</b> ${escapeHtml(lowStockCount)}`,
        `❌ <b>Out of Stock :</b> ${escapeHtml(outOfStockCount)}`,
        "",
        "✅ <b>Shop Closed Successfully</b>"
    ].filter(line => line !== "").join("\n");

    return sendTelegramMessage({
        eventType: "daily_closing_report",
        title: `Closing Report ${date || ""}`,
        htmlBody,
        metadata: { date, totalRevenue, productsSold }
    });
}

async function sendStartupNoticeIfEnabled() {
    if (!config.telegram.sendStartupNotice || !isConfigured()) return;
    await sendTelegramMessage({
        eventType: "startup",
        title: "Server Connected",
        htmlBody: "🏪 <b>FRIENDZ Stationery Shop</b>\n\n✅ Backend & Telegram Notification System connected.",
        dedupKey: `startup:${new Date().toISOString().slice(0, 13)}`
    });
}

module.exports = {
    isConfigured,
    sendTelegramMessage,
    sendLowStockAlert,
    sendOutOfStockAlert,
    sendNewOrderAlert,
    sendPaymentSuccessAlert,
    sendOrderCancelledAlert,
    sendInventoryUpdateAlert,
    sendDailySalesSummary,
    sendClosingReport,
    sendStartupNoticeIfEnabled
};
