import express from "express";
import { ObjectId } from "mongodb";
import { verifyToken } from "../../middleware/verifyToken.js";
import { asyncHandler, ok, isValidId, ApiError, userFilter } from "../../utils/helpers.js";
import { getDB } from "../../config/db.js";
import { enrich } from "../listings/model.js";

const router = express.Router();
router.use(verifyToken);
const users = () => getDB().collection("user");
const listings = () => getDB().collection("listings");

const wishlistIds = async (uid) => {
  const u = await users().findOne(userFilter(uid));
  return (u?.wishlist || []).map(String);
};

router.get("/", asyncHandler(async (req, res) => {
  const ids = await wishlistIds(req.user.id);
  const valid = ids.filter(isValidId);
  const items = valid.length ? await listings().find({ _id: { $in: valid.map((id) => new ObjectId(id)) } }).toArray() : [];
  const enriched = await enrich(items);
  const byId = Object.fromEntries(enriched.map((i) => [String(i._id), i]));
  ok(res, ids.map((id) => byId[id]).filter(Boolean));
}));

router.post("/", asyncHandler(async (req, res) => {
  const { listingId } = req.body || {};
  if (!isValidId(listingId || "")) throw new ApiError(400, "Valid listingId is required");
  const listing = await listings().findOne({ _id: new ObjectId(listingId) });
  if (!listing) throw new ApiError(404, "Listing not found");
  if (!["approved", "active"].includes(listing.status)) throw new ApiError(400, "Listing is not available");
  await users().updateOne(userFilter(req.user.id), { $addToSet: { wishlist: listingId } });
  ok(res, { added: true });
}));

router.post("/toggle", asyncHandler(async (req, res) => {
  const { listingId } = req.body || {};
  if (!isValidId(listingId || "")) throw new ApiError(400, "Valid listingId is required");
  const ids = await wishlistIds(req.user.id);
  if (ids.includes(listingId)) {
    await users().updateOne(userFilter(req.user.id), { $pull: { wishlist: listingId } });
    ok(res, { added: false });
  } else {
    req.body.listingId = listingId;
    const listing = await listings().findOne({ _id: new ObjectId(listingId) });
    if (!listing) throw new ApiError(404, "Listing not found");
    await users().updateOne(userFilter(req.user.id), { $addToSet: { wishlist: listingId } });
    ok(res, { added: true });
  }
}));

router.delete("/:listingId", asyncHandler(async (req, res) => {
  await users().updateOne(userFilter(req.user.id), { $pull: { wishlist: req.params.listingId } });
  ok(res, { removed: true });
}));

export default router;
