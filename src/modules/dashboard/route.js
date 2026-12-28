import express from "express";
import { ObjectId } from "mongodb";
import { verifyToken } from "../../middleware/verifyToken.js";
import { requireAdmin } from "../../middleware/roles.js";
import { asyncHandler, ok, userFilter } from "../../utils/helpers.js";
import { getDB } from "../../config/db.js";
import { enrichOrders } from "../orders/model.js";

const router = express.Router();
const users = () => getDB().collection("user");
const listings = () => getDB().collection("listings");
const orders = () => getDB().collection("orders");
const apps = () => getDB().collection("sellerApplications");

const monthKey = { $dateToString: { format: "%Y-%m", date: "$createdAt" } };

async function monthly(col, match, field = "createdAt") {
  const key = { $dateToString: { format: "%Y-%m", date: `$${field}` } };
  return col.aggregate([
    { $match: match },
    { $group: { _id: key, count: { $sum: 1 }, total: { $sum: { $ifNull: ["$amount", 0] } } } },
    { $sort: { _id: -1 } }, { $limit: 6 }, { $sort: { _id: 1 } },
  ]).toArray();
}

router.get("/buyer", verifyToken, asyncHandler(async (req, res) => {
  const [agg] = await orders().aggregate([
    { $match: { buyerId: req.user.id } },
    { $group: { _id: null, totalOrders: { $sum: 1 }, totalSpent: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$amount", 0] } } } },
  ]).toArray();
  const me = await users().findOne(userFilter(req.user.id));
  const recentOrders = await enrichOrders(await orders().find({ buyerId: req.user.id }).sort({ createdAt: -1 }).limit(5).toArray());
  const recentReviews = await getDB().collection("reviews").find({ reviewerId: req.user.id }).sort({ createdAt: -1 }).limit(5).toArray();
  ok(res, {
    totalOrders: agg?.totalOrders || 0, totalSpent: agg?.totalSpent || 0,
    wishlistCount: me?.wishlist?.length || 0, recentOrders, recentReviews,
  });
}));

router.get("/seller", verifyToken, asyncHandler(async (req, res) => {
  const uid = req.user.id;
  const byStatus = await listings().aggregate([
    { $match: { sellerId: uid } }, { $group: { _id: "$status", count: { $sum: 1 } } },
  ]).toArray();
  const [sales] = await orders().aggregate([
    { $match: { sellerId: uid } },
    { $group: { _id: null, totalOrders: { $sum: 1 }, revenue: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$amount", 0] } }, pendingShipments: { $sum: { $cond: [{ $and: [{ $eq: ["$paymentStatus", "paid"] }, { $eq: ["$status", "confirmed"] }] }, 1, 0] } } } },
  ]).toArray();
  const counts = Object.fromEntries(byStatus.map((s) => [s._id, s.count]));
  const monthlySales = await monthly(orders(), { sellerId: uid, paymentStatus: "paid" });
  const recentOrders = await enrichOrders(await orders().find({ sellerId: uid }).sort({ createdAt: -1 }).limit(5).toArray());
  ok(res, {
    totalListings: byStatus.reduce((a, s) => a + s.count, 0),
    activeListings: (counts.approved || 0) + (counts.active || 0),
    pendingListings: counts.pending || 0, soldListings: counts.sold || 0, rejectedListings: counts.rejected || 0,
    totalOrders: sales?.totalOrders || 0, revenue: sales?.revenue || 0, pendingShipments: sales?.pendingShipments || 0,
    monthlySales, recentOrders,
  });
}));

router.get("/admin", verifyToken, requireAdmin, asyncHandler(async (req, res) => {
  const [roles, sellerApps, listingStatus, orderAgg, monthlyOrdersAll, monthlyListingsAll, popularCategories, sellerTrends] = await Promise.all([
    users().aggregate([{ $group: { _id: { $ifNull: ["$role", "user"] }, count: { $sum: 1 } } }]).toArray(),
    apps().aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]).toArray(),
    listings().aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]).toArray(),
    orders().aggregate([{ $group: { _id: null, total: { $sum: 1 }, revenue: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$amount", 0] } } } }]).toArray(),
    monthly(orders(), {}),
    monthly(listings(), {}),
    listings().aggregate([
      { $match: { status: { $in: ["approved", "active"] } } },
      { $group: { _id: "$categoryId", categoryName: { $first: "$categoryName" }, count: { $sum: 1 } } },
      { $sort: { count: -1 } }, { $limit: 6 },
    ]).toArray(),
    apps().aggregate([
      { $match: { status: "approved" } },
      { $group: { _id: monthKey, count: { $sum: 1 } } }, { $sort: { _id: -1 } }, { $limit: 6 }, { $sort: { _id: 1 } },
    ]).toArray(),
  ]);
  const roleMap = Object.fromEntries(roles.map((r) => [r._id === "vendor" ? "seller" : r._id, r.count]));
  const appMap = Object.fromEntries(sellerApps.map((r) => [r._id, r.count]));
  const monthlyRevenue = await orders().aggregate([
    { $match: { paymentStatus: "paid" } },
    { $group: { _id: monthKey, total: { $sum: "$amount" }, count: { $sum: 1 } } },
    { $sort: { _id: -1 } }, { $limit: 6 }, { $sort: { _id: 1 } },
  ]).toArray();
  const pendingSellers = await users().countDocuments({ role: { $in: ["seller", "vendor"] }, sellerStatus: "pending" });
  ok(res, {
    totalUsers: roles.reduce((a, r) => a + r.count, 0),
    totalSellers: (roleMap.seller || 0),
    totalBuyers: roleMap.user || 0,
    totalAdmins: roleMap.admin || 0,
    pendingSellers, approvedSellers: await users().countDocuments({ role: { $in: ["seller", "vendor"] }, sellerStatus: "approved" }),
    pendingApplications: appMap.pending || 0,
    totalListings: listingStatus.reduce((a, s) => a + s.count, 0),
    listingStatus: Object.fromEntries(listingStatus.map((s) => [s._id, s.count])),
    totalOrders: orderAgg[0]?.total || 0, revenue: orderAgg[0]?.revenue || 0,
    monthlyRevenue, monthlyOrders: monthlyOrdersAll, monthlyListings: monthlyListingsAll,
    popularCategories, sellerApprovalTrends: sellerTrends,
  });
}));

router.get("/me-stats", verifyToken, asyncHandler(async (req, res) => {
  // Compatibility shape for any legacy dashboard calls.
  const role = req.user.role;
  if (role === "admin") {
    const r = await (async () => {
      const rows = await orders().aggregate([{ $group: { _id: null, n: { $sum: 1 } } }]).toArray();
      return rows[0]?.n || 0;
    })();
    return ok(res, { totalOrders: r });
  }
  const endpoint = role === "seller" ? "/seller" : "/buyer";
  req.url = endpoint;
  router.handle(req, res, () => ok(res, {}));
}));

export default router;
