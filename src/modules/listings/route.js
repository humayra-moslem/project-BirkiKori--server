import express from "express";
import { ObjectId } from "mongodb";
import { verifyToken } from "../../middleware/verifyToken.js";
import { requireAdmin, requireApprovedSeller } from "../../middleware/roles.js";
import { asyncHandler, ok, isValidId, ApiError, pagination, pageMeta, CONDITIONS, LISTING_STATUSES, PUBLIC_STATUSES } from "../../utils/helpers.js";
import { listingsCol, categoriesCol, buildPublicFilter, sortFor, enrich } from "./model.js";
import { createNotification } from "../notifications/model.js";
import { getDB } from "../../config/db.js";

const router = express.Router();
const pub = (l) => l; // enrich already applied upstream where needed

function validateBody(body, partial = false) {
  const out = {};
  if (!partial || "title" in body) { if (!body.title?.trim()) throw new ApiError(400, "Title is required"); out.title = body.title.trim(); }
  if (!partial || "description" in body) { if (!body.description?.trim()) throw new ApiError(400, "Description is required"); out.description = body.description.trim(); }
  if (!partial || "price" in body) {
    const price = Number(body.price);
    if (Number.isNaN(price) || price <= 0) throw new ApiError(400, "Price must be a positive number");
    out.price = price;
  }
  if (!partial || "categoryId" in body) {
    if (!isValidId(body.categoryId || "")) throw new ApiError(400, "A valid category is required");
    out.categoryId = new ObjectId(body.categoryId);
  }
  if ("condition" in body && body.condition) {
    if (!CONDITIONS.includes(body.condition)) throw new ApiError(400, `Condition must be one of: ${CONDITIONS.join(", ")}`);
    out.condition = body.condition;
  } else if (!partial) out.condition = "used";
  if ("location" in body) out.location = String(body.location || "").trim();
  else if (!partial) out.location = "";
  const images = body.images ?? (body.image ? [body.image] : undefined);
  if (images !== undefined) out.images = (Array.isArray(images) ? images : [images]).filter(Boolean).map(String);
  else if (!partial) out.images = [];
  if ("image" in body) out.image = body.image || out.images?.[0] || "";
  return out;
}

async function ownedOrAdmin(req, id) {
  const listing = await listingsCol().findOne({ _id: new ObjectId(id) });
  if (!listing) throw new ApiError(404, "Listing not found");
  if (req.user.role !== "admin" && String(listing.sellerId) !== req.user.id) throw new ApiError(403, "You can only manage your own listings");
  return listing;
}

// ---------- Public ----------
router.get("/", asyncHandler(async (req, res) => {
  const { page, limit, skip } = pagination(req.query);
  const filter = buildPublicFilter(req.query);
  const [items, total] = await Promise.all([
    listingsCol().find(filter).sort(sortFor(req.query.sort)).skip(skip).limit(limit).toArray(),
    listingsCol().countDocuments(filter),
  ]);
  const enriched = await enrich(items);
  ok(res, { listings: enriched, products: enriched, items: enriched, ...pageMeta(total, page, limit) });
}));

router.get("/mine", verifyToken, requireApprovedSeller, asyncHandler(async (req, res) => {
  const { page, limit, skip } = pagination(req.query, 20, 100);
  const filter = { sellerId: req.user.id };
  if (req.query.status) filter.status = req.query.status;
  const [items, total] = await Promise.all([
    listingsCol().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    listingsCol().countDocuments(filter),
  ]);
  ok(res, { listings: await enrich(items), ...pageMeta(total, page, limit) });
}));

router.get("/:id", asyncHandler(async (req, res) => {
  if (!isValidId(req.params.id)) throw new ApiError(400, "Invalid listing id");
  const listing = await listingsCol().findOne({ _id: new ObjectId(req.params.id) });
  if (!listing) throw new ApiError(404, "Listing not found");
  const isPublic = PUBLIC_STATUSES.includes(listing.status);
  const isMine = req.headers.authorization && String(listing.sellerId) === ""; // ownership checked below if token present
  // Non-public listings are visible only to their seller/admin (token optional for public).
  if (!isPublic) {
    let viewer = null;
    try {
      const { optionalAuth } = await import("../../middleware/verifyToken.js");
      await new Promise((resolve) => optionalAuth(req, res, resolve));
      viewer = req.user;
    } catch { /* ignore */ }
    if (!viewer || (viewer.role !== "admin" && viewer.id !== String(listing.sellerId))) {
      throw new ApiError(404, "Listing not found");
    }
  } else {
    await listingsCol().updateOne({ _id: listing._id }, { $inc: { views: 1 } }).catch(() => {});
    listing.views = (listing.views || 0) + 1;
  }
  const [enriched] = await enrich([listing]);
  const reviews = await getDB().collection("reviews").find({ listingId: listing._id }).sort({ createdAt: -1 }).limit(20).toArray();
  ok(res, { ...enriched, reviews });
}));

// ---------- Seller ----------
router.post("/", verifyToken, requireApprovedSeller, asyncHandler(async (req, res) => {
  const data = validateBody(req.body || {});
  const cat = await categoriesCol().findOne({ _id: data.categoryId });
  if (!cat) throw new ApiError(400, "Category does not exist");
  const now = new Date();
  const doc = {
    ...data, categoryName: cat.name, sellerId: req.user.id, sellerEmail: req.user.email,
    status: "pending", isFeatured: false, views: 0, createdAt: now, updatedAt: now,
  };
  const r = await listingsCol().insertOne(doc);
  const admins = await getDB().collection("user").find({ role: "admin" }).project({ _id: 1 }).toArray();
  await Promise.all(admins.map((a) => createNotification(a._id, "New listing pending approval", `"${doc.title}" was submitted by a seller.`, "listing_pending")));
  ok(res, { _id: r.insertedId, ...doc }, 201);
}));

const updateListing = asyncHandler(async (req, res) => {
  if (!isValidId(req.params.id)) throw new ApiError(400, "Invalid listing id");
  await ownedOrAdmin(req, req.params.id);
  const data = validateBody(req.body || {}, true);
  if (data.categoryId) {
    const cat = await categoriesCol().findOne({ _id: data.categoryId });
    if (!cat) throw new ApiError(400, "Category does not exist");
    data.categoryName = cat.name;
  }
  data.updatedAt = new Date();
  const r = await listingsCol().updateOne({ _id: new ObjectId(req.params.id) }, { $set: data });
  ok(res, { modified: r.modifiedCount });
});

// Frontend edit form sends PATCH; keep PUT for backward compatibility.
router.put("/:id", verifyToken, requireApprovedSeller, updateListing);
router.patch("/:id", verifyToken, requireApprovedSeller, updateListing);

router.delete("/:id", verifyToken, asyncHandler(async (req, res) => {
  if (!isValidId(req.params.id)) throw new ApiError(400, "Invalid listing id");
  if (req.user.role === "admin") {
    const r = await listingsCol().deleteOne({ _id: new ObjectId(req.params.id) });
    if (!r.deletedCount) throw new ApiError(404, "Listing not found");
  } else {
    if (req.user.role !== "seller") throw new ApiError(403, "Seller or admin access required");
    await ownedOrAdmin(req, req.params.id);
    // Orders keep a title/image snapshot, so removing the listing never destroys order history.
    await listingsCol().deleteOne({ _id: new ObjectId(req.params.id) });
  }
  ok(res, { deleted: true });
}));

// ---------- Admin ----------
router.get("/admin/all", verifyToken, requireAdmin, asyncHandler(async (req, res) => {
  const { page, limit, skip } = pagination(req.query, 20, 100);
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  if (req.query.search) filter.title = new RegExp(req.query.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  if (req.query.categoryId && isValidId(req.query.categoryId)) filter.categoryId = new ObjectId(req.query.categoryId);
  const [items, total] = await Promise.all([
    listingsCol().find(filter).sort(sortFor(req.query.sort)).skip(skip).limit(limit).toArray(),
    listingsCol().countDocuments(filter),
  ]);
  ok(res, { listings: await enrich(items), ...pageMeta(total, page, limit) });
}));

router.patch("/:id/status", verifyToken, requireAdmin, asyncHandler(async (req, res) => {
  if (!isValidId(req.params.id)) throw new ApiError(400, "Invalid listing id");
  const { status } = req.body || {};
  if (!LISTING_STATUSES.includes(status)) throw new ApiError(400, `Status must be one of: ${LISTING_STATUSES.join(", ")}`);
  const r = await listingsCol().updateOne({ _id: new ObjectId(req.params.id) }, { $set: { status, updatedAt: new Date() } });
  if (!r.matchedCount) throw new ApiError(404, "Listing not found");
  const listing = await listingsCol().findOne({ _id: new ObjectId(req.params.id) });
  if (listing) await createNotification(listing.sellerId, `Listing ${status}`, `"${listing.title}" is now ${status}.`, "listing_status");
  ok(res, { updated: true });
}));

router.patch("/:id/feature", verifyToken, requireAdmin, asyncHandler(async (req, res) => {
  if (!isValidId(req.params.id)) throw new ApiError(400, "Invalid listing id");
  const r = await listingsCol().updateOne({ _id: new ObjectId(req.params.id) }, { $set: { isFeatured: !!req.body?.isFeatured, updatedAt: new Date() } });
  if (!r.matchedCount) throw new ApiError(404, "Listing not found");
  ok(res, { updated: true });
}));

export default router;
