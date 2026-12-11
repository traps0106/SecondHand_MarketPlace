import { getDB } from "../config/db.js";
import { getSellerCommissionRate, getServiceFeeRate } from "../config/payments.js";
import { ORDER_STATUS, advanceSimulatedOrders } from "./orders.js";

// The marketplace's revenue, for the admin Revenue page. Parts Market earns
// money twice on every sale: the buyer's service fee on top of the price, and
// the seller's commission taken out of it. Only orders that count as sales are
// included: paid (or, without PayPal, placed) and not cancelled. A cancelled
// order was refunded, so it earns nothing.

const TIME_ZONE = process.env.STATS_TIME_ZONE || "Asia/Bahrain";
const DAY_MS = 24 * 60 * 60 * 1000;
const SALE_STATUSES = [ORDER_STATUS.PENDING, ORDER_STATUS.SHIPPED, ORDER_STATUS.COMPLETED];

const num = (field) => ({ $toDouble: { $ifNull: [field, 0] } });
const money = (value) => Math.round(value * 1000) / 1000; // BHD has 3 decimals
const dayKey = (field) => ({ $dateToString: { format: "%Y-%m-%d", date: field, timezone: TIME_ZONE } });

function lastDays(days, now = new Date()) {
    const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
    return Array.from({ length: days }, (_, i) => fmt.format(new Date(now.getTime() - (days - 1 - i) * DAY_MS)));
}

// Sums for a group of orders, in BHD.
const TOTALS = {
    orders: { $sum: 1 },
    sales: { $sum: num("$totalAmount") },
    fees: { $sum: num("$serviceFee") },
    commissions: { $sum: num("$sellerCommission") },
};

function totalsOut(row) {
    const sales = row?.sales ?? 0;
    const fees = row?.fees ?? 0;
    const commissions = row?.commissions ?? 0;
    return {
        orders: row?.orders ?? 0,
        sales: money(sales), // the parts' prices
        buyerFees: money(fees), // paid by buyers on top
        sellerCommissions: money(commissions), // kept from sellers
        earnings: money(fees + commissions), // what Parts Market keeps
        buyersPaid: money(sales + fees),
        paidToSellers: money(sales - commissions),
    };
}

export async function getRevenueReport({ days = 30, recent = 50 } = {}) {
    const db = getDB();
    await advanceSimulatedOrders(); // so order statuses are current
    const since = new Date(Date.now() - days * DAY_MS);
    const sales = { status: { $in: SALE_STATUSES } };
    const inPeriod = { ...sales, createdAt: { $gte: since } };

    const [allTime, period, byStatus, daily, sellers, rows, refunded] = await Promise.all([
        db.collection("orders").aggregate([{ $match: sales }, { $group: { _id: null, ...TOTALS } }]).toArray(),
        db.collection("orders").aggregate([{ $match: inPeriod }, { $group: { _id: null, ...TOTALS } }]).toArray(),
        // Completed orders are settled; pending and shipped ones can still be cancelled and refunded.
        db.collection("orders").aggregate([{ $match: inPeriod }, { $group: { _id: "$status", ...TOTALS } }]).toArray(),
        db.collection("orders").aggregate([
            { $match: { ...sales, createdAt: { $gte: new Date(since.getTime() - DAY_MS) } } },
            { $group: { _id: dayKey("$createdAt"), ...TOTALS } },
        ]).toArray(),
        db.collection("orders").aggregate([
            { $match: inPeriod },
            { $group: { _id: "$sellerId", ...TOTALS } },
            { $sort: { commissions: -1, sales: -1 } },
            { $limit: 5 },
            { $lookup: { from: "users", localField: "_id", foreignField: "_id", as: "seller", pipeline: [{ $project: { name: 1 } }] } },
        ]).toArray(),
        db.collection("orders").aggregate([
            { $match: inPeriod },
            { $sort: { createdAt: -1 } },
            { $limit: recent },
            { $lookup: { from: "users", localField: "buyerId", foreignField: "_id", as: "buyer", pipeline: [{ $project: { name: 1 } }] } },
            { $lookup: { from: "users", localField: "sellerId", foreignField: "_id", as: "seller", pipeline: [{ $project: { name: 1 } }] } },
        ]).toArray(),
        db.collection("orders").aggregate([
            { $match: { status: ORDER_STATUS.CANCELLED, createdAt: { $gte: since }, "payment.refundId": { $exists: true } } },
            { $group: { _id: null, orders: { $sum: 1 }, value: { $sum: { $add: [num("$totalAmount"), num("$serviceFee")] } } } },
        ]).toArray(),
    ]);

    const statusMap = Object.fromEntries(byStatus.map((r) => [r._id, r]));
    const settled = totalsOut(statusMap[ORDER_STATUS.COMPLETED]);
    const inProgress = totalsOut({
        orders: (statusMap.pending?.orders ?? 0) + (statusMap.shipped?.orders ?? 0),
        sales: (statusMap.pending?.sales ?? 0) + (statusMap.shipped?.sales ?? 0),
        fees: (statusMap.pending?.fees ?? 0) + (statusMap.shipped?.fees ?? 0),
        commissions: (statusMap.pending?.commissions ?? 0) + (statusMap.shipped?.commissions ?? 0),
    });
    const dayMap = Object.fromEntries(daily.map((r) => [r._id, r]));
    const nameOf = (list) => list?.[0]?.name ?? null;

    return {
        generatedAt: new Date(),
        timeZone: TIME_ZONE,
        days,
        rates: { serviceFee: getServiceFeeRate(), sellerCommission: getSellerCommissionRate() },
        period: totalsOut(period[0]),
        allTime: totalsOut(allTime[0]),
        settled,
        inProgress,
        refunded: { orders: refunded[0]?.orders ?? 0, value: money(refunded[0]?.value ?? 0) },
        daily: lastDays(days).map((date) => {
            const t = totalsOut(dayMap[date]);
            return { date, orders: t.orders, sales: t.sales, buyerFees: t.buyerFees, sellerCommissions: t.sellerCommissions, earnings: t.earnings };
        }),
        topSellers: sellers.map((s) => ({ sellerId: s._id?.toString() ?? null, seller: nameOf(s.seller), ...totalsOut(s) })),
        transactions: rows.map((o) => {
            const t = totalsOut({ orders: 1, sales: Number(o.totalAmount?.toString() ?? 0), fees: Number(o.serviceFee?.toString() ?? 0), commissions: Number(o.sellerCommission?.toString() ?? 0) });
            return {
                id: o._id.toString(),
                createdAt: o.createdAt,
                status: o.status,
                buyer: nameOf(o.buyer),
                seller: nameOf(o.seller),
                items: o.items.map((i) => i.title).join(", "),
                paidWith: o.payment?.provider ?? "simulated",
                sale: t.sales,
                buyerFee: t.buyerFees,
                sellerCommission: t.sellerCommissions,
                earnings: t.earnings,
                buyerPaid: t.buyersPaid,
                sellerReceives: t.paidToSellers,
            };
        }),
    };
}
