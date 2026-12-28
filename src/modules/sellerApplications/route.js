import express from "express";
import { ObjectId } from "mongodb";
import { verifyToken } from "../../middleware/verifyToken.js";
import { requireAdmin } from "../../middleware/roles.js";
import { asyncHandler, ok, isValidId, ApiError, userFilter } from "../../utils/helpers.js";
import { getDB } from "../../config/db.js";
import { createNotification } from "../notifications/model.js";

const router = express.Router();
const apps = () => getDB().collection("sellerApplications");
const users = () => getDB().collection("user");

router.post("/", verifyToken, asyncHandler(async (req, res) => {
  const { businessName, businessDescription, nidOrDocument } = req.body || {};
  if (!businessName?.trim()) throw new ApiError(400, "Business name is required");
  if (!businessDescription?.trim()) throw new ApiError(400, "Business description is required");
  if (!nidOrDocument?.trim()) throw new ApiError(400, "NID / document is required");
  const existing = await apps().findOne({ userId: req.user.id, status: "pending" });
  if (existing) throw new ApiError(409, "You already have a pending seller application", "APPLICATION_PENDING");
  const now = new Date();
  const doc = { userId: req.user.id, businessName: businessName.trim(), businessDescription: businessDescription.trim(), nidOrDocument: nidOrDocument.trim(), status: "pending", reviewedBy: null, reviewedAt: null, createdAt: now, updatedAt: now };
  const r = await apps().insertOne(doc);
  await users().updateOne(userFilter(req.user.id), { $set: { role: "seller", sellerStatus: "pending", businessName: doc.businessName, businessDescription: doc.businessDescription } });
  const admins = await users().find({ role: "admin" }).project({ _id: 1 }).toArray();
  await Promise.all(admins.map((a) => createNotification(a._id, "New seller application", `${req.user.email} applied to sell as "${doc.businessName}".`, "seller_application")));
  ok(res, { _id: r.insertedId, ...doc }, 201);
}));

router.get("/mine", verifyToken, asyncHandler(async (req, res) => {
  const mine = await apps().find({ userId: req.user.id }).sort({ createdAt: -1 }).toArray();
  ok(res, mine);
}));

router.get("/", verifyToken, requireAdmin, asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  const items = await apps().find(filter).sort({ createdAt: -1 }).limit(200).toArray();
  const enriched = await Promise.all(items.map(async (a) => {
    const u = await users().findOne(userFilter(a.userId));
    return { ...a, applicantName: u?.name, applicantEmail: u?.email, applicantImage: u?.image };
  }));
  ok(res, enriched);
}));

router.patch("/:id", verifyToken, requireAdmin, asyncHandler(async (req, res) => {
  if (!isValidId(req.params.id)) throw new ApiError(400, "Invalid application id");
  const { status } = req.body || {};
  if (!["approved", "rejected"].includes(status)) throw new ApiError(400, "Status must be approved or rejected");
  const appDoc = await apps().findOne({ _id: new ObjectId(req.params.id) });
  if (!appDoc) throw new ApiError(404, "Application not found");
  await apps().updateOne({ _id: appDoc._id }, { $set: { status, reviewedBy: req.user.id, reviewedAt: new Date(), updatedAt: new Date() } });
  if (status === "approved") {
    await users().updateOne(userFilter(appDoc.userId), { $set: { role: "seller", sellerStatus: "approved", businessName: appDoc.businessName, businessDescription: appDoc.businessDescription } });
  } else {
    // Rejected applicants remain buyers.
    await users().updateOne(userFilter(appDoc.userId), { $set: { role: "user", sellerStatus: "rejected" } });
  }
  await createNotification(appDoc.userId, status === "approved" ? "Seller application approved" : "Seller application rejected",
    status === "approved" ? `Your business "${appDoc.businessName}" is approved. You can now create listings.` : `Your seller application for "${appDoc.businessName}" was rejected. You remain a buyer on BikriKori.`,
    `seller_${status}`);
  ok(res, { updated: true });
}));

export default router;
