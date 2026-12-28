import express from "express";
import { ObjectId } from "mongodb";
import { verifyToken } from "../../middleware/verifyToken.js";
import { requireAdmin } from "../../middleware/roles.js";
import { asyncHandler, ok, isValidId, ApiError } from "../../utils/helpers.js";
import { categoriesCol, listingsCol, ensureSeedCategories } from "./model.js";

const router = express.Router();

router.get("/", asyncHandler(async (req, res) => {
  await ensureSeedCategories();
  const items = await categoriesCol().find({ isActive: { $ne: false } }).sort({ name: 1 }).toArray();
  // attach listing counts via aggregation-friendly query
  const counts = await listingsCol().aggregate([
    { $match: { status: { $in: ["approved", "active"] } } },
    { $group: { _id: "$categoryId", count: { $sum: 1 } } },
  ]).toArray();
  const map = Object.fromEntries(counts.map((c) => [String(c._id), c.count]));
  ok(res, items.map((c) => ({ ...c, listingCount: map[String(c._id)] || 0 })));
}));

router.post("/", verifyToken, requireAdmin, asyncHandler(async (req, res) => {
  const { name, description, image } = req.body || {};
  if (!name?.trim()) throw new ApiError(400, "Category name is required");
  const now = new Date();
  const r = await categoriesCol().insertOne({ name: name.trim(), description: description || "", image: image || "", isActive: true, createdAt: now, updatedAt: now });
  ok(res, { _id: r.insertedId }, 201);
}));

router.patch("/:id", verifyToken, requireAdmin, asyncHandler(async (req, res) => {
  if (!isValidId(req.params.id)) throw new ApiError(400, "Invalid category id");
  const allowed = {};
  for (const k of ["name", "description", "image", "isActive"]) if (k in req.body) allowed[k] = req.body[k];
  if (!Object.keys(allowed).length) throw new ApiError(400, "Nothing to update");
  allowed.updatedAt = new Date();
  const r = await categoriesCol().updateOne({ _id: new ObjectId(req.params.id) }, { $set: allowed });
  if (!r.matchedCount) throw new ApiError(404, "Category not found");
  ok(res, { updated: true });
}));

router.delete("/:id", verifyToken, requireAdmin, asyncHandler(async (req, res) => {
  if (!isValidId(req.params.id)) throw new ApiError(400, "Invalid category id");
  const refs = await listingsCol().countDocuments({ categoryId: new ObjectId(req.params.id) });
  if (refs > 0) throw new ApiError(409, `Cannot delete: ${refs} listing(s) still use this category`);
  const r = await categoriesCol().deleteOne({ _id: new ObjectId(req.params.id) });
  if (!r.deletedCount) throw new ApiError(404, "Category not found");
  ok(res, { deleted: true });
}));

export default router;
