import Stripe from "stripe";
import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";
import { ApiError } from "../../utils/helpers.js";
import { createNotification } from "../notifications/model.js";

let stripe;
export function getStripe() {
  if (!process.env.STRIPE_SECRET_KEY) throw new ApiError(500, "Stripe is not configured on the server");
  stripe ??= new Stripe(process.env.STRIPE_SECRET_KEY);
  return stripe;
}

export const currency = () => (process.env.STRIPE_CURRENCY || "bdt").toLowerCase();
export const toCents = (amount) => Math.round(Number(amount) * 100);

/**
 * Finalize a payment ONLY after retrieving the Checkout Session from Stripe
 * and verifying amount/currency/order/buyer. Idempotent: conditional update
 * on payment.status != "paid" prevents duplicate processing.
 */
export async function finalizePaidSession(session, actorUserId) {
  const db = getDB();
  const meta = session.metadata || {};
  const orderId = meta.orderId || session.client_reference_id;
  if (!orderId || !/^[0-9a-fA-F]{24}$/.test(orderId)) throw new ApiError(400, "Session is missing a valid order reference");
  const order = await db.collection("orders").findOne({ _id: new ObjectId(orderId) });
  if (!order) throw new ApiError(404, "Order not found");
  if (meta.buyerId && actorUserId && String(meta.buyerId) !== String(actorUserId)) {
    throw new ApiError(403, "This payment session belongs to a different buyer");
  }
  if (session.client_reference_id && session.client_reference_id !== String(order._id)) {
    throw new ApiError(400, "Checkout session order mismatch");
  }
  const expected = toCents(order.amount);
  if (session.amount_total !== expected) throw new ApiError(400, `Amount mismatch: expected ${expected}, got ${session.amount_total}`, "AMOUNT_MISMATCH");
  if ((session.currency || "").toLowerCase() !== (order.currency || currency()).toLowerCase()) {
    throw new ApiError(400, "Currency mismatch", "CURRENCY_MISMATCH");
  }
  if (session.payment_status !== "paid") {
    // Not paid (unpaid / incomplete / expired): keep order pending & checkable.
    return { order, paid: false, paymentStatus: session.payment_status, stripeStatus: session.status };
  }
  const txnId = session.payment_intent || session.id;
  const upd = await db.collection("payments").updateOne(
    { orderId: order._id, status: { $ne: "paid" } },
    { $set: { status: "paid", transactionId: txnId, stripePaymentIntentId: txnId, gatewayResponse: { sessionId: session.id, paymentStatus: session.payment_status }, verifiedAt: new Date() } },
  );
  const alreadyPaid = upd.matchedCount === 0;
  if (!alreadyPaid) {
    await db.collection("orders").updateOne(
      { _id: order._id, paymentStatus: { $ne: "paid" } },
      { $set: { paymentStatus: "paid", status: "confirmed", transactionId: txnId, paidAt: new Date(), updatedAt: new Date() } },
    );
    await db.collection("listings").updateOne({ _id: order.listingId }, { $set: { status: "sold", updatedAt: new Date() } });
    await createNotification(order.buyerId, "Payment successful", `Payment received for "${order.listingTitle}".`, "payment_success");
    await createNotification(order.sellerId, "New order received", `You received an order for "${order.listingTitle}".`, "order_received");
  }
  const fresh = await db.collection("orders").findOne({ _id: order._id });
  return { order: fresh, paid: true, alreadyProcessed: alreadyPaid };
}

export async function retrieveAndFinalize(sessionId, actorUserId) {
  if (!sessionId?.startsWith("cs_")) throw new ApiError(400, "Invalid Stripe session id");
  let session;
  try {
    session = await getStripe().checkout.sessions.retrieve(sessionId);
  } catch (e) {
    // Temporary gateway errors must not mark anything failed/paid.
    throw new ApiError(502, `Could not reach Stripe: ${e.message}`, "STRIPE_UNAVAILABLE");
  }
  return finalizePaidSession(session, actorUserId);
}
