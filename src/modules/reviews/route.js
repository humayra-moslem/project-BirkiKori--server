import express from "express";
import { ObjectId } from "mongodb";
import { verifyToken } from "../../middleware/verifyToken.js";
import { requireAdmin } from "../../middleware/roles.js";
import { asyncHandler, ok, isValidId, ApiError, userFilter } from "../../utils/helpers.js";
import { getDB } from "../../config/db.js";

const router = express.Router();
const reviews = () => getDB().collection("reviews");
const orders = () => getDB().collection("orders");

router.post("/", verifyToken, asyncHandler(async (req, res) => {
  const { orderId, rating, comment } = req.body || {};
  const r = Number(rating);
  if (!Number.isInteger(r) || r < 1 || r > 5) throw new ApiError(400, "Rating must be between 1 and 5");
  if (!isValidId(orderId || "")) throw new ApiError(400, "Valid orderId is required");
  const order = await orders().findOne({ _id: new ObjectId(orderId) });
  if (!order) throw new ApiError(404, "Order not found");
  if (String(order.buyerId) !== req.user.id) throw new ApiError(403, "Only the buyer of this order can review it");
  if (order.status !== "delivered") throw new ApiError(400, "You can review only after the order is delivered");
  const existing = await reviews().findOne({ orderId: order._id });
  if (existing) throw new ApiError(409, "This order already has a review", "DUPLICATE_REVIEW");
  const now = new Date();
  const doc = { orderId: order._id, reviewerId: req.user.id, sellerId: String(order.sellerId), listingId: order.listingId, rating: r, comment: String(comment || "").trim(), createdAt: now };
  const ins = await reviews().insertOne(doc);
  ok(res, { _id: ins.insertedId, ...doc }, 201);
}));

router.get("/mine", verifyToken, asyncHandler(async (req, res) => {
  ok(res, await reviews().find({ reviewerId: req.user.id }).sort({ createdAt: -1 }).toArray());
}));

router.get("/listing/:id", asyncHandler(async (req, res) => {
  if (!isValidId(req.params.id)) throw new ApiError(400, "Invalid listing id");
  const items = await reviews().find({ listingId: new ObjectId(req.params.id) }).sort({ createdAt: -1 }).toArray();
  const outs = await Promise.all(items.map(async (rv) => {
    const u = await getDB().collection("user").findOne(userFilter(rv.reviewerId));
    return { ...rv, reviewerName: u?.name };
  }));
  ok(res, outs);
}));

router.get("/seller/:id", asyncHandler(async (req, res) => {
  ok(res, await reviews().find({ sellerId: String(req.params.id) }).sort({ createdAt: -1 }).limit(100).toArray());
}));

router.delete("/:id", verifyToken, asyncHandler(async (req, res) => {
  if (!isValidId(req.params.id)) throw new ApiError(400, "Invalid review id");
  const rv = await reviews().findOne({ _id: new ObjectId(req.params.id) });
  if (!rv) throw new ApiError(404, "Review not found");
  if (req.user.role !== "admin" && String(rv.reviewerId) !== req.user.id) throw new ApiError(403, "You can only delete your own review");
  await reviews().deleteOne({ _id: rv._id });
  ok(res, { deleted: true });
}));

router.get("/admin/all", verifyToken, requireAdmin, asyncHandler(async (req, res) => {
  ok(res, await reviews().find({}).sort({ createdAt: -1 }).limit(300).toArray());
}));

export default router;
