import { getDB } from "./db.js";

export async function ensureIndexes() {
  const db = getDB();
  await Promise.all([
    db.collection("reviews").createIndex({ orderId: 1 }, { unique: true }),
    db.collection("payments").createIndex({ stripeSessionId: 1 }, { unique: true, sparse: true, name: "stripeSessionId_sparse" }),
    db.collection("payments").createIndex({ transactionId: 1 }, { unique: true, sparse: true, name: "transactionId_sparse" }),
    db.collection("listings").createIndex({ status: 1, createdAt: -1 }),
    db.collection("listings").createIndex({ sellerId: 1 }),
    db.collection("orders").createIndex({ buyerId: 1, createdAt: -1 }),
    db.collection("orders").createIndex({ sellerId: 1, createdAt: -1 }),
    db.collection("sellerApplications").createIndex({ userId: 1, status: 1 }),
    db.collection("notifications").createIndex({ userId: 1, createdAt: -1 }),
    db.collection("user").createIndex({ email: 1 }, { unique: true, sparse: true }),
  ]).catch((e) => console.error("index creation warning:", e.message));
}
