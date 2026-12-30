const path = require("path");
const fs = require("fs");
const PDFDocument = require("pdfkit");
const { getSettings } = require("./settingsService");

const LOGO_PATH = path.resolve(__dirname, "../../public/assets/logo-512.png");
const EMERALD = "#0B3D2C";
const GOLD = "#C9A24B";
const TEXT_DARK = "#12201A";
const TEXT_MUTED = "#5C6D64";
const SURFACE = "#F6F1E7";

async function generateInvoicePdf(order, res) {
    const settings = await getSettings();
    const pdfBuffer = await new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: "A4", margin: 45 });
        const chunks = [];
        doc.on("data", chunk => chunks.push(chunk));
        doc.on("end", () => resolve(Buffer.concat(chunks)));
        doc.on("error", reject);

        try {

    // Header band in deep emerald with gold rule
    doc.rect(0, 0, doc.page.width, 112).fill(EMERALD);
    doc.rect(0, 112, doc.page.width, 4).fill(GOLD);

    // Official FRIENDZ logo
    if (fs.existsSync(LOGO_PATH)) {
        try {
            doc.image(LOGO_PATH, 42, 18, { fit: [76, 76], align: "center", valign: "center" });
        } catch (err) {
            console.warn("[INVOICE] Logo embed skipped:", err.message);
        }
    }

    doc.fillColor("#E9C987").font("Helvetica-Bold").fontSize(20)
        .text(settings.storeName || "FRIENDZ Stationery Shop", 132, 26);
    doc.fillColor("#D8E6DF").font("Helvetica").fontSize(9.5)
        .text(settings.tagline || "Premium Stationery, Gifts & Everyday Essentials", 132, 50);

    const storeMetaLines = [];
    if (settings.storeAddress) storeMetaLines.push(settings.storeAddress);
    const contactLine = [
        settings.contactPhone ? `Ph: ${settings.contactPhone}` : "",
        settings.contactEmail ? settings.contactEmail : ""
    ].filter(Boolean).join("  |  ");
    if (contactLine) storeMetaLines.push(contactLine);
    if (settings.gstNumber) storeMetaLines.push(`${settings.taxLabel || "GST"}IN: ${settings.gstNumber}`);
    if (storeMetaLines.length > 0) {
        doc.fillColor("#C8DAD1").fontSize(8.5).text(storeMetaLines.join("\n"), 132, 66, { width: 250 });
    }

    // Invoice label right side
    doc.fillColor("#E9C987").font("Helvetica-Bold").fontSize(14)
        .text(settings.taxEnabled && settings.gstNumber ? "TAX INVOICE" : "INVOICE", 390, 28, { align: "right", width: 160 });
    doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(10.5)
        .text(`#${order.orderNumber}`, 390, 48, { align: "right", width: 160 });
    doc.fillColor("#D8E6DF").font("Helvetica").fontSize(9)
        .text(`Date: ${new Date(order.createdAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}`, 390, 65, { align: "right", width: 160 });
    doc.text(`Payment: ${order.paymentMethod} (${order.paymentStatus.toUpperCase()})`, 390, 79, { align: "right", width: 160 });

    // Customer & Shipping section
    let y = 136;
    doc.fillColor(EMERALD).font("Helvetica-Bold").fontSize(10).text("BILLED & SHIPPED TO", 45, y);
    doc.fillColor(EMERALD).font("Helvetica-Bold").fontSize(10).text("ORDER DETAILS", 340, y);

    y += 16;
    doc.fillColor(TEXT_DARK).font("Helvetica-Bold").fontSize(10.5)
        .text(order.shippingAddress.fullName || order.customer.name, 45, y);
    doc.fillColor(TEXT_MUTED).font("Helvetica").fontSize(9.5);
    const addrLines = [
        order.shippingAddress.line1,
        order.shippingAddress.line2,
        order.shippingAddress.landmark ? `Near ${order.shippingAddress.landmark}` : "",
        `${order.shippingAddress.city}, ${order.shippingAddress.state} - ${order.shippingAddress.pincode}`,
        `Phone: ${order.shippingAddress.phone || order.customer.phone}`,
        order.customer.email ? `Email: ${order.customer.email}` : ""
    ].filter(Boolean);
    doc.text(addrLines.join("\n"), 45, y + 15, { width: 265, lineGap: 2 });

    doc.fillColor(TEXT_MUTED).font("Helvetica").fontSize(9.5)
        .text(`Order Status: ${order.status}\nShipping Method: ${order.shippingMethod.toUpperCase()}\nOrder Date: ${order.orderDate || ""}${order.paymentDetails?.razorpayPaymentId ? `\nPayment Ref: ${order.paymentDetails.razorpayPaymentId}` : ""}${order.paymentDetails?.upiRef ? `\nUPI Ref: ${order.paymentDetails.upiRef}` : ""}`, 340, y, { width: 210, lineGap: 3 });

    // Line items table
    y = Math.max(doc.y, 245) + 18;
    doc.rect(45, y, 505, 24).fill(EMERALD);
    doc.fillColor("#E9C987").font("Helvetica-Bold").fontSize(9);
    doc.text("#", 53, y + 7, { width: 22 });
    doc.text("ITEM", 78, y + 7, { width: 215 });
    doc.text("SKU", 295, y + 7, { width: 70 });
    doc.text("QTY", 368, y + 7, { width: 35, align: "center" });
    doc.text("PRICE", 408, y + 7, { width: 62, align: "right" });
    doc.text("AMOUNT", 476, y + 7, { width: 66, align: "right" });

    y += 28;
    doc.font("Helvetica").fontSize(9);
    order.items.forEach((item, idx) => {
        if (y > 700) {
            doc.addPage();
            y = 50;
        }
        if (idx % 2 === 1) {
            doc.rect(45, y - 4, 505, 24).fill(SURFACE);
        }
        const label = item.variantLabel ? `${item.name} (${item.variantLabel})` : item.name;
        doc.fillColor(TEXT_DARK);
        doc.text(String(idx + 1), 53, y + 2, { width: 22 });
        doc.text(label, 78, y + 2, { width: 215 });
        doc.fillColor(TEXT_MUTED).fontSize(8)
            .text(item.sku.slice(0, 14), 295, y + 3, { width: 70 });
        doc.fillColor(TEXT_DARK).fontSize(9);
        doc.text(String(item.quantity), 368, y + 2, { width: 35, align: "center" });
        doc.text(`Rs. ${Number(item.unitPrice).toFixed(2)}`, 408, y + 2, { width: 62, align: "right" });
        doc.text(`Rs. ${Number(item.lineTotal).toFixed(2)}`, 476, y + 2, { width: 66, align: "right" });
        y += 24;
    });

    // Summary box
    y += 12;
    doc.moveTo(45, y).lineTo(550, y).strokeColor(GOLD).lineWidth(1).stroke();
    y += 12;

    const sumX = 340;
    const valX = 455;
    const row = (label, value, bold = false, color = TEXT_DARK) => {
        doc.fillColor(color).font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(bold ? 11.5 : 9.5);
        doc.text(label, sumX, y, { width: 112, align: "right" });
        doc.text(value, valX, y, { width: 88, align: "right" });
        y += bold ? 20 : 16;
    };

    row("Subtotal:", `Rs. ${Number(order.subtotal).toFixed(2)}`);
    if (order.couponDiscount > 0) {
        row(`Coupon (${order.couponCode}):`, `- Rs. ${Number(order.couponDiscount).toFixed(2)}`, false, "#146B43");
    }
    row("Shipping:", order.shippingCharge > 0 ? `Rs. ${Number(order.shippingCharge).toFixed(2)}` : "FREE");
    if (order.giftWrapping && order.giftWrapping.enabled && order.giftWrapping.fee > 0) {
        row("Gift Wrapping:", `Rs. ${Number(order.giftWrapping.fee).toFixed(2)}`);
    }
    if (order.taxAmount > 0) {
        row(`${order.taxLabel || "GST"} (${order.taxRate}%):`, `Rs. ${Number(order.taxAmount).toFixed(2)}`);
    }
    doc.moveTo(sumX + 10, y - 2).lineTo(548, y - 2).strokeColor(GOLD).lineWidth(1).stroke();
    y += 6;
    row("GRAND TOTAL:", `Rs. ${Number(order.grandTotal).toFixed(2)}`, true, EMERALD);

    if (order.itemDiscount + order.couponDiscount > 0) {
        doc.fillColor("#146B43").font("Helvetica-Bold").fontSize(9)
            .text(`Total Savings on this order: Rs. ${(order.itemDiscount + order.couponDiscount).toFixed(2)}`, 45, y - 34, { width: 270 });
    }

    // Footer
    const footY = doc.page.height - 78;
    doc.moveTo(45, footY).lineTo(550, footY).strokeColor("#D8DDD9").lineWidth(0.7).stroke();
    doc.fillColor(EMERALD).font("Helvetica-Bold").fontSize(10)
        .text(`Thank you for shopping with ${settings.storeName}!`, 45, footY + 12, { align: "center", width: 505 });
    doc.fillColor(TEXT_MUTED).font("Helvetica").fontSize(8)
        .text("This is a computer-generated invoice. For returns or support, please reach out through our Contact page.", 45, footY + 28, { align: "center", width: 505 });

            doc.end();
        } catch (err) {
            reject(err);
        }
    });

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="FRIENDZ-Invoice-${order.orderNumber}.pdf"`);
    res.setHeader("Content-Length", pdfBuffer.length);
    res.end(pdfBuffer);
}

module.exports = { generateInvoicePdf };
