const { Product, InventoryMovement, Order } = require("../models");
const { getISTDateString, roundMoney } = require("../utils/format");
const {
    sendLowStockAlert,
    sendOutOfStockAlert,
    sendInventoryUpdateAlert
} = require("./telegramService");

/**
 * Evaluate threshold transitions and prevent alert spam.
 * Sends alert ONLY when crossing downward into low/out-of-stock,
 * and resets flags when restocked above threshold.
 */
async function evaluateStockAlerts(product, previousQuantity, newQuantity) {
    const threshold = Number(product.reorder_threshold ?? 5);
    const updates = {};
    let shouldSendOut = false;
    let shouldSendLow = false;

    if (newQuantity > 0 && product.outOfStockAlertSent) {
        updates.outOfStockAlertSent = false;
    }
    if (newQuantity > threshold && product.lowStockAlertSent) {
        updates.lowStockAlertSent = false;
    }

    if (newQuantity === 0 && previousQuantity > 0 && !product.outOfStockAlertSent) {
        updates.outOfStockAlertSent = true;
        updates.lowStockAlertSent = true;
        shouldSendOut = true;
    } else if (newQuantity > 0 && newQuantity <= threshold && !product.lowStockAlertSent) {
        // Trigger when crossing threshold (or if never alerted before when below threshold on decrease)
        if (previousQuantity > threshold || previousQuantity > newQuantity) {
            updates.lowStockAlertSent = true;
            shouldSendLow = true;
        }
    }

    if (Object.keys(updates).length > 0) {
        await Product.updateOne({ _id: product._id }, { $set: updates });
    }

    // Use date+stock+epoch cycle so re-alerts work cleanly after restock & re-drop
    const cycleId = `${getISTDateString()}-${newQuantity}`;
    if (shouldSendOut) {
        sendOutOfStockAlert({ ...product.toObject(), quantity: newQuantity }, cycleId).catch(() => {});
    } else if (shouldSendLow) {
        sendLowStockAlert({ ...product.toObject(), quantity: newQuantity }, cycleId).catch(() => {});
    }
}

/**
 * Atomic stock adjustment for a single product (or variant).
 * Prevents race conditions and negative stock.
 */
async function adjustProductStock({
    sku,
    variantSku = "",
    delta,
    type = null,
    unitPrice = null,
    unitCost = null,
    referenceType = "manual",
    referenceId = "",
    notes = "",
    performedBy = "admin",
    recordLegacySale = false
}) {
    const numericDelta = Number(delta);
    if (!Number.isFinite(numericDelta) || numericDelta === 0) {
        const err = new Error("Delta must be a non-zero number");
        err.status = 400;
        throw err;
    }

    const movementType = type || (numericDelta < 0 ? "pos_sale" : "stock_in");
    const todayIST = getISTDateString();

    if (variantSku) {
        const filter = numericDelta < 0
            ? {
                sku,
                variants: {
                    $elemMatch: { sku: variantSku, quantity: { $gte: Math.abs(numericDelta) } }
                }
            }
            : { sku, "variants.sku": variantSku };

        const existing = await Product.findOne({ sku });
        if (!existing) {
            const err = new Error("Product not found");
            err.status = 404;
            throw err;
        }
        const vBefore = existing.variants.find(v => v.sku === variantSku);
        if (!vBefore) {
            const err = new Error(`Variant ${variantSku} not found`);
            err.status = 404;
            throw err;
        }

        const saleAmount = roundMoney(unitPrice !== null ? unitPrice : vBefore.price * Math.abs(numericDelta));
        const saleCost = roundMoney(unitCost !== null ? unitCost : (vBefore.cost_price || existing.cost_price || 0));

        const update = { $inc: { "variants.$.quantity": numericDelta } };
        if (recordLegacySale && numericDelta < 0) {
            update.$push = {
                sales: {
                    date: todayIST,
                    amount: saleAmount,
                    cost: saleCost * Math.abs(numericDelta),
                    qty: Math.abs(numericDelta),
                    orderNumber: referenceType === "order" ? referenceId : ""
                }
            };
            update.$inc.soldCount = Math.abs(numericDelta);
        }

        const updated = await Product.findOneAndUpdate(filter, update, { returnDocument: "after" });
        if (!updated) {
            const err = new Error(`Insufficient stock for ${existing.name} (${vBefore.label}). Available: ${vBefore.quantity}`);
            err.status = 409;
            throw err;
        }
        const vAfter = updated.variants.find(v => v.sku === variantSku);
        await InventoryMovement.create({
            product: updated._id,
            sku: updated.sku,
            productName: `${updated.name} (${vBefore.label})`,
            variantSku,
            type: movementType,
            delta: numericDelta,
            previousQuantity: vBefore.quantity,
            newQuantity: vAfter.quantity,
            unitCost: saleCost,
            unitPrice: vBefore.price,
            referenceType,
            referenceId,
            notes,
            performedBy
        });

        // Recheck alerts based on total stock across variants if needed
        const totalAfter = updated.variants.reduce((sum, v) => sum + (v.quantity || 0), 0);
        const totalBefore = totalAfter - numericDelta;
        await evaluateStockAlerts(updated, totalBefore, totalAfter);
        return updated;
    }

    // Standard base product atomic update
    const current = await Product.findOne({ sku });
    if (!current) {
        const err = new Error("Product not found");
        err.status = 404;
        throw err;
    }

    const absDelta = Math.abs(numericDelta);
    const filter = numericDelta < 0
        ? { _id: current._id, quantity: { $gte: absDelta } }
        : { _id: current._id };

    const effectivePrice = roundMoney(unitPrice !== null ? unitPrice : current.price);
    const effectiveCost = roundMoney(unitCost !== null ? unitCost : (current.cost_price || 0));

    const update = { $inc: { quantity: numericDelta } };
    if (recordLegacySale && numericDelta < 0) {
        // Legacy compatibility: each POS sale stores unit revenue amount in `sales`
        const saleTotal = unitPrice !== null ? roundMoney(unitPrice) : roundMoney(current.price * absDelta);
        update.$push = {
            sales: {
                date: todayIST,
                amount: saleTotal,
                cost: roundMoney(effectiveCost * absDelta),
                qty: absDelta,
                orderNumber: referenceType === "order" ? referenceId : ""
            }
        };
        update.$inc.soldCount = absDelta;
    }

    const updated = await Product.findOneAndUpdate(filter, update, { returnDocument: "after" });
    if (!updated) {
        const fresh = await Product.findById(current._id).select("quantity");
        const err = new Error(`Cannot adjust below zero for "${current.name}". Current stock: ${fresh?.quantity ?? 0}, attempted delta: ${numericDelta}`);
        err.status = 409;
        throw err;
    }

    const previousQuantity = updated.quantity - numericDelta;

    await InventoryMovement.create({
        product: updated._id,
        sku: updated.sku,
        productName: updated.name,
        variantSku: "",
        type: movementType,
        delta: numericDelta,
        previousQuantity,
        newQuantity: updated.quantity,
        unitCost: effectiveCost,
        unitPrice: effectivePrice,
        referenceType,
        referenceId,
        notes,
        performedBy
    });

    await evaluateStockAlerts(updated, previousQuantity, updated.quantity);

    if (movementType === "purchase" || (referenceType === "manual" && Math.abs(numericDelta) >= 10)) {
        sendInventoryUpdateAlert({
            product: updated,
            delta: numericDelta,
            newQuantity: updated.quantity,
            type: movementType,
            performedBy
        }).catch(() => {});
    }

    return updated;
}

/**
 * Exact-once inventory deduction for an online order.
 * Uses conditional atomic lock (`inventoryDeducted: false`) on the order
 * AND per-item atomic `$gte` stock checks with rollback on partial failure!
 */
async function deductInventoryForOrder(orderId, performedBy = "system") {
    const lockedOrder = await Order.findOneAndUpdate(
        { _id: orderId, inventoryDeducted: false },
        { $set: { inventoryDeducted: true } },
        { returnDocument: "after" }
    );
    if (!lockedOrder) {
        // Already deducted or order does not exist
        return { deducted: false, reason: "already_deducted_or_missing" };
    }

    const deductedItems = [];
    try {
        for (const item of lockedOrder.items) {
            await adjustProductStock({
                sku: item.sku,
                variantSku: item.variantSku || "",
                delta: -item.quantity,
                type: "online_order",
                unitPrice: item.lineTotal,
                unitCost: item.costPrice,
                referenceType: "order",
                referenceId: lockedOrder.orderNumber,
                notes: `Online order ${lockedOrder.orderNumber}`,
                performedBy,
                recordLegacySale: true
            });
            deductedItems.push(item);
        }
        return { deducted: true, count: deductedItems.length };
    } catch (err) {
        // Compensating rollback for any items already deducted in this order
        for (const item of deductedItems) {
            try {
                await adjustProductStock({
                    sku: item.sku,
                    variantSku: item.variantSku || "",
                    delta: item.quantity,
                    type: "order_cancel_restore",
                    unitPrice: item.lineTotal,
                    unitCost: item.costPrice,
                    referenceType: "order_rollback",
                    referenceId: lockedOrder.orderNumber,
                    notes: `Rollback due to insufficient stock in ${lockedOrder.orderNumber}`,
                    performedBy: "system",
                    recordLegacySale: false
                });
                // Remove pushed sales entry for rolled-back item
                await Product.updateOne(
                    { sku: item.sku },
                    {
                        $pull: { sales: { orderNumber: lockedOrder.orderNumber } },
                        $inc: { soldCount: -item.quantity }
                    }
                );
            } catch (rbErr) {
                console.error("[INVENTORY] Rollback error:", rbErr.message);
            }
        }
        await Order.updateOne({ _id: orderId }, { $set: { inventoryDeducted: false } });
        throw err;
    }
}

/**
 * Exact-once inventory restoration when an order is cancelled or returned.
 */
async function restoreInventoryForOrder(orderId, performedBy = "system", reason = "Order cancelled") {
    const lockedOrder = await Order.findOneAndUpdate(
        { _id: orderId, inventoryDeducted: true, inventoryRestored: false },
        { $set: { inventoryRestored: true } },
        { returnDocument: "after" }
    );
    if (!lockedOrder) {
        return { restored: false, reason: "not_deducted_or_already_restored" };
    }

    for (const item of lockedOrder.items) {
        await adjustProductStock({
            sku: item.sku,
            variantSku: item.variantSku || "",
            delta: item.quantity,
            type: "order_cancel_restore",
            unitPrice: item.lineTotal,
            unitCost: item.costPrice,
            referenceType: "order_cancel",
            referenceId: lockedOrder.orderNumber,
            notes: `${reason} (${lockedOrder.orderNumber})`,
            performedBy,
            recordLegacySale: false
        });

        await Product.updateOne(
            { sku: item.sku },
            {
                $pull: { sales: { orderNumber: lockedOrder.orderNumber } },
                $inc: { soldCount: -item.quantity }
            }
        );
        // Ensure soldCount never drops below 0
        await Product.updateOne(
            { sku: item.sku, soldCount: { $lt: 0 } },
            { $set: { soldCount: 0 } }
        );
    }

    return { restored: true, count: lockedOrder.items.length };
}

module.exports = {
    evaluateStockAlerts,
    adjustProductStock,
    deductInventoryForOrder,
    restoreInventoryForOrder
};
