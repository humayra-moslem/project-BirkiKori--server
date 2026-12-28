import express from "express";
import multer from "multer";
import { asyncHandler, ok, ApiError } from "../../utils/helpers.js";

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });

/** Image upload via ImgBB (existing IMGBB_API_KEY). Used pre-registration, so no auth required. */
router.post("/image", upload.single("image"), asyncHandler(async (req, res) => {
  const file = req.file;
  if (!file) throw new ApiError(400, "No image file provided");
  if (!file.mimetype.startsWith("image/")) throw new ApiError(400, "Only image files are allowed");
  if (!process.env.IMGBB_API_KEY) throw new ApiError(500, "Image upload is not configured (IMGBB_API_KEY missing)");
  const form = new FormData();
  form.append("image", new Blob([file.buffer], { type: file.mimetype }), file.originalname || "upload.jpg");
  const r = await fetch(`https://api.imgbb.com/1/upload?key=${process.env.IMGBB_API_KEY}`, { method: "POST", body: form });
  const payload = await r.json().catch(() => ({}));
  if (!r.ok || !payload?.data?.url) throw new ApiError(502, payload?.error?.message || "Image upload failed");
  ok(res, { url: payload.data.url }, 201);
}));

export default router;
