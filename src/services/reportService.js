const { Product, Order, Payment, Expense, User, DailyReport } = require("../models");
const { getISTDateString, roundMoney } = require("../utils/format");

/**
 * AUTHORITATIVE BUSINESS CALCULATION FORMULAS (Single Source of Truth):
 *
 * 1. POS Sale Revenue = sum(product.sales[i].amount where orderNumber is empty)
 * 2. Online Order Revenue = sum(order.grandTotal where status NOT IN ["Cancelled", "Refunded"])
 *    (Online Product Revenue = sum(order.subtotal - order.couponDiscount) excluding shipping/tax)
 * 3. Total Revenue (Unified) = POS Sale Revenue + Online Order Revenue (excluding cancelled/refunded)
 * 4. COGS (Cost of Goods Sold):
 *      - POS sales: sum(s.cost ?? (product.cost_price * (s.qty || 1)))
 *      - Online orders: sum(item.costPrice * item.quantity) for non-cancelled/non-refunded orders
 * 5. Gross Profit = Total Revenue (net of shipping/tax for product profit) - COGS
 * 6. Operating Expenses = sum(Expense.amount within date range)
 * 7. Net Profit = Gross Profit - Operating Expenses
 * 8. Profit Margin (%) = Revenue > 0 ? (Net Profit / Revenue) * 100 : 0
 * 9. Inventory Valuation:
 *      - At Cost = sum(qty * cost_price) across all base products + active variants
 *      - At Retail = sum(qty * price) across all base products + active variants
 */

function parseDateRange({ range = "all", from = "", to = "" } = {}) {
    const todayStr = getISTDateString();
    const today = new Date(`${todayStr}T00:00:00+05:30`);

    if (from && to && /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
        return { from, to };
    }

    const fmt = d => getISTDateString(d);

    switch (range) {
        case "today":
            return { from: todayStr, to: todayStr };
        case "yesterday": {
            const y = new Date(today.getTime() - 86400000);
            const ys = fmt(y);
            return { from: ys, to: ys };
        }
        case "7d": {
            const start = new Date(today.getTime() - 6 * 86400000);
            return { from: fmt(start), to: todayStr };
        }
        case "30d": {
            const start = new Date(today.getTime() - 29 * 86400000);
            return { from: fmt(start), to: todayStr };
        }
        case "month": {
            const start = `${todayStr.slice(0, 7)}-01`;
            return { from: start, to: todayStr };
        }
        default:
            return { from: null, to: null };
    }
}

function inDateRange(dateStr, range) {
    if (!dateStr) return false;
    const d = String(dateStr).slice(0, 10);
    if (range.from && d < range.from) return false;
    if (range.to && d > range.to) return false;
    return true;
}

async function getDashboardAnalytics({ range = "30d", from = "", to = "" } = {}) {
    const dateRange = parseDateRange({ range, from, to });
    const todayStr = getISTDateString();
    const monthPrefix = todayStr.slice(0, 7);

    const [products, orders, payments, expenses, totalCustomers, recentReports] = await Promise.all([
        Product.find({}).lean(),
        Order.find({}).sort({ createdAt: -1 }).lean(),
        Payment.find({}).sort({ date: -1 }).lean(),
        Expense.find({}).lean(),
        User.countDocuments({ role: "customer" }),
        DailyReport.find({}).sort({ date: -1 }).limit(10).lean()
    ]);

    const excludedStatuses = new Set(["Cancelled", "Refunded"]);
    const validOrders = orders.filter(o => !excludedStatuses.has(o.status));

    // Unified stock & valuation stats
    let totalUnits = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;
    let inventoryCostValue = 0;
    let inventoryRetailValue = 0;
    const lowStockProducts = [];

    for (const p of products) {
        const hasVariants = Array.isArray(p.variants) && p.variants.length > 0;
        const qty = hasVariants
            ? p.variants.reduce((s, v) => s + (v.quantity || 0), 0)
            : (p.quantity || 0);
        const threshold = Number(p.reorder_threshold ?? 5);
        totalUnits += qty;
        if (hasVariants) {
            for (const v of p.variants) {
                inventoryCostValue += (v.quantity || 0) * (v.cost_price || p.cost_price || 0);
                inventoryRetailValue += (v.quantity || 0) * (v.price || p.price || 0);
            }
        } else {
            inventoryCostValue += qty * (p.cost_price || 0);
            inventoryRetailValue += qty * (p.price || 0);
        }

        if (qty <= 0) {
            outOfStockCount++;
            lowStockProducts.push({ sku: p.sku, name: p.name, quantity: 0, reorder_threshold: threshold, status: "out" });
        } else if (qty <= threshold) {
            lowStockCount++;
            lowStockProducts.push({ sku: p.sku, name: p.name, quantity: qty, reorder_threshold: threshold, status: "low" });
        }
    }

    // Filtered & Today & Month & All-Time Metrics
    let rangePosRevenue = 0;
    let rangePosCogs = 0;
    let rangePosUnits = 0;
    let todaySales = 0;
    let todayCogs = 0;
    let todayUnits = 0;
    let monthSales = 0;
    let monthCogs = 0;
    let allTimePosRevenue = 0;
    let allTimePosCogs = 0;

    const productPerfMap = new Map();
    const categoryPerfMap = new Map();
    const monthlyTrend = Array.from({ length: 12 }, (_, idx) => ({
        month: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][idx],
        revenue: 0,
        cogs: 0,
        expenses: 0,
        grossProfit: 0,
        netProfit: 0,
        orders: 0
    }));
    const currentYear = Number(todayStr.slice(0, 4));

    // Process POS (non-online-order) legacy sales entries
    for (const p of products) {
        const unitCost = Number(p.cost_price || 0);
        const cat = p.categoryName || "Other Products";
        for (const s of (p.sales || [])) {
            // Skip sales entries already originated from online orders to prevent double counting!
            if (s.orderNumber) continue;
            const d = String(s.date || "").slice(0, 10);
            const amt = Number(s.amount || 0);
            const qty = Number(s.qty || 1);
            const cost = s.cost !== undefined ? Number(s.cost) : unitCost * qty;

            allTimePosRevenue += amt;
            allTimePosCogs += cost;

            if (d === todayStr) {
                todaySales += amt;
                todayCogs += cost;
                todayUnits += qty;
            }
            if (d.startsWith(monthPrefix)) {
                monthSales += amt;
                monthCogs += cost;
            }
            if (d.startsWith(String(currentYear))) {
                const mIdx = Number(d.slice(5, 7)) - 1;
                if (mIdx >= 0 && mIdx < 12) {
                    monthlyTrend[mIdx].revenue += amt;
                    monthlyTrend[mIdx].cogs += cost;
                }
            }
            if (inDateRange(d, dateRange)) {
                rangePosRevenue += amt;
                rangePosCogs += cost;
                rangePosUnits += qty;
                const existing = productPerfMap.get(p.sku) || { sku: p.sku, name: p.name, category: cat, qty: 0, revenue: 0, cost: 0 };
                existing.qty += qty;
                existing.revenue += amt;
                existing.cost += cost;
                productPerfMap.set(p.sku, existing);

                const cEntry = categoryPerfMap.get(cat) || { category: cat, qty: 0, revenue: 0 };
                cEntry.qty += qty;
                cEntry.revenue += amt;
                categoryPerfMap.set(cat, cEntry);
            }
        }
    }

    // Process Online Orders
    let rangeOnlineRevenue = 0;
    let rangeOnlineProductRevenue = 0;
    let rangeOnlineCogs = 0;
    let rangeOnlineUnits = 0;
    let rangeOnlineCount = 0;
    let todayOrdersCount = 0;
    let allTimeOnlineRevenue = 0;
    let allTimeOnlineCogs = 0;

    let pendingOrders = 0;
    let deliveredOrders = 0;
    let cancelledOrders = 0;

    for (const o of orders) {
        if (["Order Placed", "Confirmed", "Processing", "Packed", "Shipped", "Out for Delivery"].includes(o.status)) {
            pendingOrders++;
        } else if (o.status === "Delivered") {
            deliveredOrders++;
        } else if (["Cancelled", "Refunded"].includes(o.status)) {
            cancelledOrders++;
        }
    }

    const paymentBreakdown = { APS: 0, CASH: 0, GPAY: 0, UPI: 0, RAZORPAY: 0, COD: 0 };

    for (const o of validOrders) {
        const d = o.orderDate || getISTDateString(new Date(o.createdAt));
        const prodRev = roundMoney(o.subtotal - (o.couponDiscount || 0));
        const cogs = (o.items || []).reduce((s, i) => s + (Number(i.costPrice || 0) * Number(i.quantity || 0)), 0);
        const units = (o.items || []).reduce((s, i) => s + Number(i.quantity || 0), 0);

        allTimeOnlineRevenue += o.grandTotal;
        allTimeOnlineCogs += cogs;

        if (d === todayStr) {
            todaySales += o.grandTotal;
            todayCogs += cogs;
            todayUnits += units;
            todayOrdersCount++;
        }
        if (d.startsWith(monthPrefix)) {
            monthSales += o.grandTotal;
            monthCogs += cogs;
        }
        if (d.startsWith(String(currentYear))) {
            const mIdx = Number(d.slice(5, 7)) - 1;
            if (mIdx >= 0 && mIdx < 12) {
                monthlyTrend[mIdx].revenue += o.grandTotal;
                monthlyTrend[mIdx].cogs += cogs;
                monthlyTrend[mIdx].orders += 1;
            }
        }
        if (inDateRange(d, dateRange)) {
            rangeOnlineRevenue += o.grandTotal;
            rangeOnlineProductRevenue += prodRev;
            rangeOnlineCogs += cogs;
            rangeOnlineUnits += units;
            rangeOnlineCount++;

            if (paymentBreakdown[o.paymentMethod] !== undefined) {
                paymentBreakdown[o.paymentMethod] += o.grandTotal;
            }

            for (const it of (o.items || [])) {
                const existing = productPerfMap.get(it.sku) || { sku: it.sku, name: it.name, category: "Online", qty: 0, revenue: 0, cost: 0 };
                existing.qty += it.quantity;
                existing.revenue += it.lineTotal;
                existing.cost += (it.costPrice || 0) * it.quantity;
                productPerfMap.set(it.sku, existing);
            }
        }
    }

    // Add POS / Aadhaar payments (avoid double counting online_order payments)
    for (const pay of payments) {
        const d = getISTDateString(new Date(pay.date));
        if (pay.source === "online_order") continue;
        if (inDateRange(d, dateRange) && paymentBreakdown[pay.type] !== undefined) {
            paymentBreakdown[pay.type] += Number(pay.amount || 0);
        }
    }

    // Operating expenses
    let rangeExpenses = 0;
    let monthExpenses = 0;
    const expenseByCat = {};
    for (const e of expenses) {
        const d = String(e.date || "").slice(0, 10);
        const amt = Number(e.amount || 0);
        if (d.startsWith(monthPrefix)) monthExpenses += amt;
        if (d.startsWith(String(currentYear))) {
            const mIdx = Number(d.slice(5, 7)) - 1;
            if (mIdx >= 0 && mIdx < 12) monthlyTrend[mIdx].expenses += amt;
        }
        if (inDateRange(d, dateRange)) {
            rangeExpenses += amt;
            expenseByCat[e.category] = (expenseByCat[e.category] || 0) + amt;
        }
    }

    for (const m of monthlyTrend) {
        m.revenue = roundMoney(m.revenue);
        m.cogs = roundMoney(m.cogs);
        m.expenses = roundMoney(m.expenses);
        m.grossProfit = roundMoney(m.revenue - m.cogs);
        m.netProfit = roundMoney(m.grossProfit - m.expenses);
    }

    const totalRevenue = roundMoney(rangePosRevenue + rangeOnlineRevenue);
    const productRevenueForMargin = roundMoney(rangePosRevenue + rangeOnlineProductRevenue);
    const totalCogs = roundMoney(rangePosCogs + rangeOnlineCogs);
    const grossProfit = roundMoney(productRevenueForMargin - totalCogs);
    const netProfit = roundMoney(grossProfit - rangeExpenses);
    const profitMargin = productRevenueForMargin > 0 ? roundMoney((netProfit / productRevenueForMargin) * 100) : 0;

    let topExpenseCategory = "—";
    let maxExp = 0;
    for (const [cat, amt] of Object.entries(expenseByCat)) {
        if (amt > maxExp) {
            maxExp = amt;
            topExpenseCategory = cat;
        }
    }

    const bestsellers = [...productPerfMap.values()]
        .map(p => ({ ...p, revenue: roundMoney(p.revenue), profit: roundMoney(p.revenue - p.cost) }))
        .sort((a, b) => b.qty - a.qty || b.revenue - a.revenue)
        .slice(0, 12);

    const categoryPerformance = [...categoryPerfMap.values()]
        .map(c => ({ ...c, revenue: roundMoney(c.revenue) }))
        .sort((a, b) => b.revenue - a.revenue);

    return {
        range: { key: range, ...dateRange },
        kpis: {
            totalRevenue,
            allTimeRevenue: roundMoney(allTimePosRevenue + allTimeOnlineRevenue),
            posRevenue: roundMoney(rangePosRevenue),
            onlineRevenue: roundMoney(rangeOnlineRevenue),
            totalOrders: rangeOnlineCount,
            allTimeOrders: orders.length,
            totalProducts: products.length,
            totalUnits,
            totalCustomers,
            todaySales: roundMoney(todaySales),
            todayProfit: roundMoney(todaySales - todayCogs),
            todayOrders: todayOrdersCount,
            monthRevenue: roundMoney(monthSales),
            monthGrossProfit: roundMoney(monthSales - monthCogs),
            monthExpenses: roundMoney(monthExpenses),
            monthNetProfit: roundMoney(monthSales - monthCogs - monthExpenses),
            pendingOrders,
            deliveredOrders,
            cancelledOrders,
            lowStockCount,
            outOfStockCount,
            productsSoldUnits: rangePosUnits + rangeOnlineUnits,
            totalCogs,
            grossProfit,
            totalExpenses: roundMoney(rangeExpenses),
            netProfit,
            profitMargin,
            topExpenseCategory,
            inventoryCostValue: roundMoney(inventoryCostValue),
            inventoryRetailValue: roundMoney(inventoryRetailValue)
        },
        paymentBreakdown: Object.fromEntries(Object.entries(paymentBreakdown).map(([k, v]) => [k, roundMoney(v)])),
        monthlyTrend,
        bestsellers,
        categoryPerformance,
        lowStockProducts: lowStockProducts.slice(0, 30),
        recentOrders: orders.slice(0, 10),
        recentPayments: payments.slice(0, 10),
        recentReports,
        formulas: {
            totalRevenue: "POS Sales + Online Order Grand Totals (excluding Cancelled/Refunded)",
            grossProfit: "(POS Sales + Online Product Subtotal net of Coupon) − Cost of Goods Sold (COGS)",
            netProfit: "Gross Profit − Operating Expenses",
            profitMargin: "(Net Profit / Product Revenue) × 100",
            inventoryValuation: "Cost: Σ(qty × cost_price) | Retail: Σ(qty × price)"
        }
    };
}

/**
 * Compute authoritative Daily Closing Snapshot for Close Shop & Telegram summary.
 */
async function buildDailyClosingSnapshot(dateStr = getISTDateString()) {
    const [products, orders, payments, expenses] = await Promise.all([
        Product.find({}).lean(),
        Order.find({ orderDate: dateStr, status: { $nin: ["Cancelled", "Refunded"] } }).lean(),
        Payment.find({}).lean(),
        Expense.find({ date: dateStr }).lean()
    ]);

    let posRevenue = 0;
    let posUnits = 0;
    let posCogs = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;

    for (const p of products) {
        const qty = p.variants?.length
            ? p.variants.reduce((s, v) => s + (v.quantity || 0), 0)
            : (p.quantity || 0);
        if (qty <= 0) outOfStockCount++;
        else if (qty <= (p.reorder_threshold ?? 5)) lowStockCount++;

        for (const s of (p.sales || [])) {
            if (s.orderNumber) continue;
            if (String(s.date || "").slice(0, 10) === dateStr) {
                posRevenue += Number(s.amount || 0);
                const u = Number(s.qty || 1);
                posUnits += u;
                posCogs += s.cost !== undefined ? Number(s.cost) : Number(p.cost_price || 0) * u;
            }
        }
    }

    let onlineOrdersRevenue = 0;
    let onlineProductRevenue = 0;
    let onlineUnits = 0;
    let onlineCogs = 0;
    const paySummary = { APS: 0, CASH: 0, GPAY: 0, UPI: 0, RAZORPAY: 0, COD: 0 };

    for (const o of orders) {
        onlineOrdersRevenue += Number(o.grandTotal || 0);
        onlineProductRevenue += Number(o.subtotal || 0) - Number(o.couponDiscount || 0);
        for (const i of (o.items || [])) {
            onlineUnits += Number(i.quantity || 0);
            onlineCogs += Number(i.costPrice || 0) * Number(i.quantity || 0);
        }
        if (paySummary[o.paymentMethod] !== undefined) {
            paySummary[o.paymentMethod] += Number(o.grandTotal || 0);
        }
    }

    for (const pay of payments) {
        if (pay.source === "online_order") continue;
        if (getISTDateString(new Date(pay.date)) === dateStr && paySummary[pay.type] !== undefined) {
            paySummary[pay.type] += Number(pay.amount || 0);
        }
    }

    const expensesTotal = expenses.reduce((s, e) => s + Number(e.amount || 0), 0);
    const totalRevenue = roundMoney(posRevenue + onlineOrdersRevenue);
    const grossProfit = roundMoney((posRevenue + onlineProductRevenue) - (posCogs + onlineCogs));
    const netProfit = roundMoney(grossProfit - expensesTotal);

    return {
        date: dateStr,
        totalRevenue,
        posRevenue: roundMoney(posRevenue),
        onlineOrdersRevenue: roundMoney(onlineOrdersRevenue),
        onlineOrdersCount: orders.length,
        productsSold: posUnits + onlineUnits,
        grossProfit,
        expensesTotal: roundMoney(expensesTotal),
        netProfit,
        lowStockCount,
        outOfStockCount,
        productCount: products.length,
        payments: Object.fromEntries(Object.entries(paySummary).map(([k, v]) => [k, roundMoney(v)]))
    };
}

module.exports = { getDashboardAnalytics, buildDailyClosingSnapshot, parseDateRange };
