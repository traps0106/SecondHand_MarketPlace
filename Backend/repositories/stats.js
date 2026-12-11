import { ROLES, USER_STATUS } from "../config/auth.js";
import { getDB } from "../config/db.js";
import { ORDER_STATUS, advanceSimulatedOrders } from "./orders.js";

// Figures for the admin dashboard, computed by MongoDB from the live data.
// Daily series are grouped by calendar day in the marketplace's time zone and
// include days with no activity as zeros, so charts have no gaps.

const TIME_ZONE = process.env.STATS_TIME_ZONE || "Asia/Bahrain";
const DAY_MS = 24 * 60 * 60 * 1000;

// Account type, read the same way as repositories/users.js (older records
// stored "buyer"/"seller" in `role`).
const ACCOUNT_TYPE = {
    $cond: [
        { $in: ["$accountType", ["buyer", "seller"]] },
        "$accountType",
        { $cond: [{ $eq: ["$role", "seller"] }, "seller", "buyer"] },
    ],
};

const dayKey = (field) => ({ $dateToString: { format: "%Y-%m-%d", date: field, timezone: TIME_ZONE } });

// The last `days` calendar days (oldest first) as "YYYY-MM-DD" in TIME_ZONE.
function lastDays(days, now = new Date()) {
    const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
    return Array.from({ length: days }, (_, i) => fmt.format(new Date(now.getTime() - (days - 1 - i) * DAY_MS)));
}

const money = (value) => Math.round(value * 1000) / 1000; // BHD has 3 decimals

export async function getDashboardStats({ days = 30 } = {}) {
    const db = getDB();
    await advanceSimulatedOrders(); // so order statuses are current
    const since = new Date(Date.now() - days * DAY_MS);
    const dayList = lastDays(days);

    const [userTypes, userTotals, signups, listingStatuses, orderStatuses, orderDays, categories] = await Promise.all([
        db.collection("users").aggregate([
            { $match: { role: { $ne: ROLES.ADMIN } } },
            { $group: { _id: ACCOUNT_TYPE, count: { $sum: 1 } } },
        ]).toArray(),
        db.collection("users").aggregate([
            {
                $group: {
                    _id: null,
                    admins: { $sum: { $cond: [{ $eq: ["$role", ROLES.ADMIN] }, 1, 0] } },
                    suspended: { $sum: { $cond: [{ $and: [{ $ne: ["$role", ROLES.ADMIN] }, { $eq: ["$status", USER_STATUS.SUSPENDED] }] }, 1, 0] } },
                    newUsers: { $sum: { $cond: [{ $and: [{ $ne: ["$role", ROLES.ADMIN] }, { $gte: ["$createdAt", since] }] }, 1, 0] } },
                },
            },
        ]).toArray(),
        db.collection("users").aggregate([
            { $match: { role: { $ne: ROLES.ADMIN }, createdAt: { $gte: new Date(since.getTime() - DAY_MS) } } },
            { $group: { _id: dayKey("$createdAt"), count: { $sum: 1 } } },
        ]).toArray(),
        db.collection("listings").aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]).toArray(),
        db.collection("orders").aggregate([
            {
                $group: {
                    _id: "$status",
                    count: { $sum: 1 },
                    value: { $sum: { $toDouble: "$totalAmount" } },
                    fees: { $sum: { $toDouble: { $ifNull: ["$serviceFee", 0] } } },
                    commissions: { $sum: { $toDouble: { $ifNull: ["$sellerCommission", 0] } } },
                },
            },
        ]).toArray(),
        db.collection("orders").aggregate([
            { $match: { createdAt: { $gte: new Date(since.getTime() - DAY_MS) } } },
            {
                $group: {
                    _id: dayKey("$createdAt"),
                    count: { $sum: 1 },
                    revenue: { $sum: { $cond: [{ $in: ["$status", [ORDER_STATUS.CANCELLED, ORDER_STATUS.AWAITING_PAYMENT]] }, 0, { $toDouble: "$totalAmount" }] } },
                    fees: { $sum: { $cond: [{ $in: ["$status", [ORDER_STATUS.CANCELLED, ORDER_STATUS.AWAITING_PAYMENT]] }, 0, { $toDouble: { $ifNull: ["$serviceFee", 0] } }] } },
                    commissions: { $sum: { $cond: [{ $in: ["$status", [ORDER_STATUS.CANCELLED, ORDER_STATUS.AWAITING_PAYMENT]] }, 0, { $toDouble: { $ifNull: ["$sellerCommission", 0] } }] } },
                },
            },
        ]).toArray(),
        db.collection("listings").aggregate([
            { $match: { status: "active" } },
            { $group: { _id: "$category", count: { $sum: 1 } } },
            { $sort: { count: -1 } },
        ]).toArray(),
    ]);

    const byId = (rows) => Object.fromEntries(rows.map((r) => [r._id ?? "unknown", r]));
    const types = byId(userTypes);
    const totals = userTotals[0] ?? { admins: 0, suspended: 0, newUsers: 0 };
    const signupMap = byId(signups);
    const orderDayMap = byId(orderDays);
    const listingMap = byId(listingStatuses);
    const orderMap = byId(orderStatuses);

    const daily = dayList.map((date) => ({
        date,
        signups: signupMap[date]?.count ?? 0,
        orders: orderDayMap[date]?.count ?? 0,
        revenue: money(orderDayMap[date]?.revenue ?? 0),
        fees: money(orderDayMap[date]?.fees ?? 0),
        commissions: money(orderDayMap[date]?.commissions ?? 0),
        earnings: money((orderDayMap[date]?.fees ?? 0) + (orderDayMap[date]?.commissions ?? 0)),
    }));

    const ordersByStatus = Object.fromEntries(Object.values(ORDER_STATUS).map((s) => [s, orderMap[s]?.count ?? 0]));
    const earning = Object.values(ORDER_STATUS).filter((s) => s !== ORDER_STATUS.CANCELLED && s !== ORDER_STATUS.AWAITING_PAYMENT);
    const lifetimeRevenue = earning.reduce((sum, s) => sum + (orderMap[s]?.value ?? 0), 0);
    const lifetimeFees = earning.reduce((sum, s) => sum + (orderMap[s]?.fees ?? 0), 0);
    const lifetimeCommissions = earning.reduce((sum, s) => sum + (orderMap[s]?.commissions ?? 0), 0);

    return {
        generatedAt: new Date(),
        timeZone: TIME_ZONE,
        days,
        users: {
            total: (types.buyer?.count ?? 0) + (types.seller?.count ?? 0),
            buyers: types.buyer?.count ?? 0,
            sellers: types.seller?.count ?? 0,
            suspended: totals.suspended,
            newInPeriod: totals.newUsers,
            admins: totals.admins,
        },
        listings: {
            total: listingStatuses.reduce((sum, r) => sum + r.count, 0),
            byStatus: Object.fromEntries(["pending", "active", "rejected", "inactive"].map((s) => [s, listingMap[s]?.count ?? 0])),
            activeByCategory: categories.map((c) => ({ category: c._id ?? "Uncategorised", count: c.count })),
        },
        orders: {
            total: orderStatuses.reduce((sum, r) => sum + r.count, 0),
            byStatus: ordersByStatus,
            inPeriod: daily.reduce((sum, d) => sum + d.orders, 0),
            revenueInPeriod: money(daily.reduce((sum, d) => sum + d.revenue, 0)),
            lifetimeRevenue: money(lifetimeRevenue),
            // The marketplace's own income, on orders that were paid and not cancelled:
            // buyers' service fees plus sellers' commissions.
            feesInPeriod: money(daily.reduce((sum, d) => sum + d.fees, 0)),
            commissionsInPeriod: money(daily.reduce((sum, d) => sum + d.commissions, 0)),
            earningsInPeriod: money(daily.reduce((sum, d) => sum + d.earnings, 0)),
            lifetimeFees: money(lifetimeFees),
            lifetimeCommissions: money(lifetimeCommissions),
            lifetimeEarnings: money(lifetimeFees + lifetimeCommissions),
        },
        daily,
    };
}
