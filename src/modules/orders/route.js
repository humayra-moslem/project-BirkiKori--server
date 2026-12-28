import express from "express";
import { ObjectId } from "mongodb";
import { verifyToken } from "../../middleware/verifyToken.js";
import { requireAdmin } from "../../middleware/roles.js";
import { asyncHandler, ok, isValidId, ApiError, escapeRegex } from "../../utils/helpers.js";
import { ordersCol, findOrder, enrichOrders } from "./model.js";
import { createNotification } from "../notifications/model.js";
import { getDB } from "../../config/db.js";

const router = express.Router();

// valid transitions per actor
const TRANSITIONS = {
  buyer: { shipped: ["delivered"], pending: ["cancelled"], confirmed: ["cancelled"] },
  seller: { confirmed: ["shipped"], pending: ["cancelled"] },
};

async function assertAccess(req, order) {
  if (!order) throw new ApiError(404, "Order not found");
  const mine = req.user.id === String(order.buyerId) || req.user.id === String(order.sellerId) || req.user.role === "admin";
  if (!mine) throw new ApiError(403, "You cannot access another user's order");
}

async function changeStatus(req, res) {
  if (!isValidId(req.params.id)) throw new ApiError(400, "Invalid order id");
  const { status } = req.body || {};
  const order = await findOrder(req.params.id);
  await assertAccess(req, order);
  const actor = req.user.role === "admin" ? "admin" : req.user.id === String(order.buyerId) ? "buyer" : "seller";
  if (actor !== "admin") {
    const allowedFrom = TRANSITIONS[actor]?.[order.status] || [];
    if (!allowedFrom.includes(status)) throw new ApiError(400, `Cannot move order from ${order.status} to ${status}`);
  } else if (!["pending", "confirmed", "shipped", "delivered", "cancelled", "refunded"].includes(status)) {
    throw new ApiError(400, "Invalid order status");
  }
  const update = { status, updatedAt: new Date() };
  if (status === "refunded") update.paymentStatus = "refunded";
  await ordersCol().updateOne({ _id: order._id }, { $set: update });
  const other = actor === "buyer" ? order.sellerId : order.buyerId;
  await createNotification(other, "Order update", `Order for "${order.listingTitle}" is now ${status}.`, "order_status");
  if (actor === "seller") await createNotification(order.buyerId, "Order update", `Your order "${order.listingTitle}" is now ${status}.`, "order_status");
  ok(res, { status });
}

router.get("/mine", verifyToken, asyncHandler(async (req, res) => {
  const filter = { buyerId: req.user.id };
  if (req.query.status) filter.status = req.query.status;
  const items = await ordersCol().find(filter).sort({ createdAt: -1 }).limit(200).toArray();
  ok(res, await enrichOrders(items));
}));

router.get("/seller", verifyToken, asyncHandler(async (req, res) => {
  const filter = { sellerId: req.user.id };
  if (req.query.status) filter.status = req.query.status;
  const items = await ordersCol().find(filter).sort({ createdAt: -1 }).limit(200).toArray();
  ok(res, await enrichOrders(items));
}));

router.get("/admin/all", verifyToken, requireAdmin, asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  if (req.query.paymentStatus) filter.paymentStatus = req.query.paymentStatus;
  if (req.query.search) {
    const rx = new RegExp(escapeRegex(req.query.search), "i");
    filter.$or = [{ listingTitle: rx }, { buyerEmail: rx }];
  }
  const items = await ordersCol().find(filter).sort({ createdAt: -1 }).limit(300).toArray();
  ok(res, await enrichOrders(items));
}));

router.get("/:id", verifyToken, asyncHandler(async (req, res) => {
  if (!isValidId(req.params.id)) throw new ApiError(400, "Invalid order id");
  const order = await findOrder(req.params.id);
  await assertAccess(req, order);
  const [enriched] = await enrichOrders([order]);
  const payment = await getDB().collection("payments").findOne({ orderId: order._id });
  const review = await getDB().collection("reviews").findOne({ orderId: order._id });
  ok(res, { ...enriched, payment, review });
}));

router.get("/:id/receipt", verifyToken, asyncHandler(async (req, res) => {
  if (!isValidId(req.params.id)) throw new ApiError(400, "Invalid order id");
  const order = await findOrder(req.params.id);
  await assertAccess(req, order);
  if (order.paymentStatus !== "paid") throw new ApiError(400, "Receipt is available only for paid orders");
  const token = req.query.format === "text" ? "text" : "json";
  const receipt = {
    receiptFor: "BikriKori.com", orderId: String(order._id), listing: order.listingTitle,
    amount: order.amount, currency: order.currency || "bdt", paymentStatus: order.paymentStatus,
    orderStatus: order.status, buyerEmail: order.buyerEmail, sellerId: order.sellerId,
    transactionId: payment_tx(order), paidAt: order.paidAt || order.updatedAt, shippingAddress: order.shippingAddress,
  };
  function payment_tx(o) { return o.transactionId || ""; }
  if (token === "text") {
    res.setHeader("Content-Type", "text/plain");
    return res.send(Object.entries(receipt).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join("\n"));
  }
  ok(res, receipt);
}));

router.patch("/:id/status", verifyToken, asyncHandler(changeStatus));
router.patch("/:id/cancel", verifyToken, asyncHandler(async (req, res) => { req.body = { status: "cancelled" }; await changeStatus(req, res); }));
router.patch("/:id/deliver", verifyToken, asyncHandler(async (req, res) => { req.body = { status: "delivered" }; await changeStatus(req, res); }));
router.patch("/:id/shipped", verifyToken, asyncHandler(async (req, res) => { req.body = { status: "shipped" }; await changeStatus(req, res); }));

export default router;
