import express from "express";
import { ObjectId } from "mongodb";
import { verifyToken } from "../../middleware/verifyToken.js";
import { requireAdmin } from "../../middleware/roles.js";
import { asyncHandler, ok, isValidId, ApiError, userFilter } from "../../utils/helpers.js";
import { getDB } from "../../config/db.js";
import { getStripe, currency, toCents, retrieveAndFinalize } from "./service.js";
import { createNotification } from "../notifications/model.js";

const router = express.Router();
const orders = () => getDB().collection("orders");
const payments = () => getDB().collection("payments");
const listings = () => getDB().collection("listings");

/** Create order + Stripe Checkout Session. Price ALWAYS comes from MongoDB. */
router.post("/create-checkout", verifyToken, asyncHandler(async (req, res) => {
  const { listingId, shippingAddress } = req.body || {};
  if (!isValidId(listingId || "")) throw new ApiError(400, "Valid listingId is required");
  if (!shippingAddress || (typeof shippingAddress === "string" && !shippingAddress.trim()) || (typeof shippingAddress === "object" && !Object.keys(shippingAddress).length)) {
    throw new ApiError(400, "Shipping address is required");
  }
  const listing = await listings().findOne({ _id: new ObjectId(listingId) });
  if (!listing) throw new ApiError(404, "Listing not found");
  if (!["approved", "active"].includes(listing.status)) throw new ApiError(400, "Listing is not available for purchase");
  if (String(listing.sellerId) === req.user.id) throw new ApiError(400, "You cannot buy your own listing");

  // Reuse an existing unpaid order for this buyer+listing instead of duplicating.
  let order = await orders().findOne({ buyerId: req.user.id, listingId: listing._id, paymentStatus: "unpaid", status: "pending" });
  const now = new Date();
  if (!order) {
    const doc = {
      buyerId: req.user.id, buyerEmail: req.user.email, sellerId: String(listing.sellerId),
      listingId: listing._id, listingTitle: listing.title, listingImage: listing.image || listing.images?.[0] || "",
      amount: Number(listing.price), currency: currency(), status: "pending", paymentStatus: "unpaid",
      shippingAddress, createdAt: now, updatedAt: now,
    };
    const r = await orders().insertOne(doc);
    order = { _id: r.insertedId, ...doc };
  }

  const stripe = getStripe();
  const clientUrl = (process.env.CLIENT_URL || "http://localhost:3000").replace(/\/+$/, "").replace(/^https:\/\/localhost/, "http://localhost");
  let session;
  try {
    session = await stripe.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      line_items: [{
        quantity: 1,
        price_data: {
          currency: currency(),
          unit_amount: toCents(order.amount),
          product_data: { name: listing.title.slice(0, 200), images: listing.image ? [listing.image] : [] },
        },
      }],
      customer_email: req.user.email,
      client_reference_id: String(order._id),
      metadata: {
        orderId: String(order._id), listingId: String(listing._id), buyerId: req.user.id,
        sellerId: String(listing.sellerId), buyerEmail: req.user.email,
        productTitle: String(listing.title).slice(0, 120), amount: String(order.amount), currency: currency(),
      },
      success_url: `${clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}&orderId=${order._id}`,
      cancel_url: `${clientUrl}/payment/cancel?orderId=${order._id}`,
    });
  } catch (e) {
    throw new ApiError(502, `Stripe checkout failed: ${e.message}`, "STRIPE_UNAVAILABLE");
  }

  await payments().updateOne(
    { orderId: order._id },
    { $set: { orderId: order._id, buyerId: req.user.id, sellerId: String(listing.sellerId), listingId: listing._id, amount: order.amount, currency: currency(), method: "stripe", status: "pending", stripeSessionId: session.id, transactionId: session.id, gatewayResponse: { sessionId: session.id }, updatedAt: now }, $setOnInsert: { createdAt: now } },
    { upsert: true },
  );
  await orders().updateOne({ _id: order._id }, { $set: { stripeSessionId: session.id, updatedAt: now } });
  await createNotification(listing.sellerId, "Checkout started", `A buyer started checkout for "${listing.title}".`, "order_pending");
  ok(res, { url: session.url, sessionId: session.id, orderId: String(order._id) }, 201);
}));

/** Verify after Stripe redirect — server retrieves the session from Stripe itself. */
router.post("/verify", verifyToken, asyncHandler(async (req, res) => {
  const sessionId = req.body?.sessionId;
  const result = await retrieveAndFinalize(sessionId, req.user.id);
  ok(res, { paid: result.paid, alreadyProcessed: !!result.alreadyProcessed, order: result.order });
}));

router.post("/verify-payment", verifyToken, asyncHandler(async (req, res) => {
  const result = await retrieveAndFinalize(req.body?.sessionId, req.user.id);
  ok(res, { paid: result.paid, alreadyProcessed: !!result.alreadyProcessed, order: result.order });
}));

/** Protected status check; syncs a pending payment against Stripe (no webhook). */
router.get("/status/:orderId", verifyToken, asyncHandler(async (req, res) => {
  if (!isValidId(req.params.orderId)) throw new ApiError(400, "Invalid order id");
  const order = await orders().findOne({ _id: new ObjectId(req.params.orderId) });
  if (!order) throw new ApiError(404, "Order not found");
  const party = req.user.id === String(order.buyerId) || req.user.id === String(order.sellerId) || req.user.role === "admin";
  if (!party) throw new ApiError(403, "You cannot view another user's payment");
  if (order.paymentStatus === "paid") return ok(res, { order, paid: true });
  const payment = await payments().findOne({ orderId: order._id });
  if (!payment?.stripeSessionId) return ok(res, { order, paid: false });
  const result = await retrieveAndFinalize(payment.stripeSessionId, req.user.id);
  ok(res, { order: result.order, paid: result.paid });
}));

router.get("/payment-status", verifyToken, asyncHandler(async (req, res) => {
  const mine = await payments().find({ buyerId: req.user.id }).sort({ createdAt: -1 }).limit(100).toArray();
  ok(res, { payments: mine, premium: false });
}));

router.get("/admin/all", verifyToken, requireAdmin, asyncHandler(async (req, res) => {
  const items = await payments().find({}).sort({ createdAt: -1 }).limit(300).toArray();
  const enriched = await Promise.all(items.map(async (p) => {
    const [b, s] = await Promise.all([
      getDB().collection("user").findOne(userFilter(p.buyerId)),
      getDB().collection("user").findOne(userFilter(p.sellerId)),
    ]);
    return { ...p, buyerName: b?.name, buyerEmail: b?.email, sellerName: s?.name };
  }));
  ok(res, enriched);
}));

export default router;
