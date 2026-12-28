import express from "express";
import { ObjectId } from "mongodb";
import { verifyToken } from "../../middleware/verifyToken.js";
import { asyncHandler, ok, isValidId, ApiError } from "../../utils/helpers.js";
import { notificationsCol } from "./model.js";

const router = express.Router();
router.use(verifyToken);

router.get("/mine", asyncHandler(async (req, res) => {
  const items = await notificationsCol().find({ userId: req.user.id }).sort({ createdAt: -1 }).limit(50).toArray();
  ok(res, items);
}));

router.patch("/:id/read", asyncHandler(async (req, res) => {
  if (!isValidId(req.params.id)) throw new ApiError(400, "Invalid notification id");
  const r = await notificationsCol().updateOne(
    { _id: new ObjectId(req.params.id), userId: req.user.id }, { $set: { isRead: true } });
  if (!r.matchedCount) throw new ApiError(404, "Notification not found");
  ok(res, { updated: true });
}));

router.patch("/read-all", asyncHandler(async (req, res) => {
  await notificationsCol().updateMany({ userId: req.user.id }, { $set: { isRead: true } });
  ok(res, { updated: true });
}));

export default router;
