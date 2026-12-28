import express from "express";
import { verifyToken } from "../../middleware/verifyToken.js";
import { requireAdmin } from "../../middleware/roles.js";
import { asyncHandler, ok, ApiError, sanitizeUser, normalizeRole, escapeRegex, userFilter } from "../../utils/helpers.js";
import { getDB } from "../../config/db.js";
import { createNotification } from "../notifications/model.js";

const router = express.Router();
const users = () => getDB().collection("user");

// Legacy + current profile endpoints used by the frontend
const meHandler = asyncHandler(async (req, res) => {
  const u = await users().findOne(userFilter(req.user.id));
  if (!u) throw new ApiError(404, "User not found");
  ok(res, sanitizeUser({ ...u, role: normalizeRole(u.role) }));
});

router.get("/me", verifyToken, meHandler);
router.get("/users/me", verifyToken, meHandler);

router.patch("/me", verifyToken, asyncHandler(async (req, res) => {
  const allowed = {};
  const src = req.body || {};
  if (src.name !== undefined) allowed.name = String(src.name).trim();
  if (src.image !== undefined) allowed.image = src.image || null;
  if (src.profileImage !== undefined) allowed.image = src.profileImage;
  if (src.phone !== undefined) allowed.phone = src.phone;
  if (src.address !== undefined) allowed.address = src.address;
  if (src.businessName !== undefined) allowed.businessName = src.businessName;
  if (src.businessDescription !== undefined) allowed.businessDescription = src.businessDescription;
  if (!Object.keys(allowed).length) throw new ApiError(400, "Nothing to update");
  allowed.updatedAt = new Date();
  await users().updateOne(userFilter(req.user.id), { $set: allowed });
  const u = await users().findOne(userFilter(req.user.id));
  ok(res, sanitizeUser(u));
}));

router.get("/users", verifyToken, requireAdmin, asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.search) {
    const rx = new RegExp(escapeRegex(req.query.search), "i");
    filter.$or = [{ name: rx }, { email: rx }];
  }
  if (req.query.role) filter.role = req.query.role === "seller" ? { $in: ["seller", "vendor"] } : req.query.role;
  if (req.query.sellerStatus) filter.sellerStatus = req.query.sellerStatus;
  const items = await users().find(filter).sort({ createdAt: -1 }).limit(200).toArray();
  ok(res, items.map((u) => sanitizeUser(u)));
}));

router.get("/users/:id", verifyToken, asyncHandler(async (req, res) => {
  if (req.user.role !== "admin" && req.user.id !== req.params.id) throw new ApiError(403, "You can only view your own profile");
  const u = await users().findOne(userFilter(req.params.id));
  if (!u) throw new ApiError(404, "User not found");
  ok(res, sanitizeUser(u));
}));

router.patch("/users/:id/ban", verifyToken, requireAdmin, asyncHandler(async (req, res) => {
  const banned = !!req.body?.isBanned;
  const r = await users().updateOne(userFilter(req.params.id), { $set: { isBanned: banned } });
  if (!r.matchedCount) throw new ApiError(404, "User not found");
  await createNotification(req.params.id, banned ? "Account suspended" : "Account restored", banned ? "Your account has been suspended by an administrator." : "Your account has been restored.", "account");
  ok(res, { isBanned: banned });
}));

router.patch("/users/:id/promote-seller", verifyToken, requireAdmin, asyncHandler(async (req, res) => {
  const r = await users().updateOne(userFilter(req.params.id), { $set: { role: "seller", sellerStatus: "approved" } });
  if (!r.matchedCount) throw new ApiError(404, "User not found");
  await createNotification(req.params.id, "Seller approved", "You can now list products for sale.", "seller_approved");
  ok(res, { promoted: true });
}));

export default router;
