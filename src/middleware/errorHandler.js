import { ApiError } from "../utils/helpers.js";

export function notFound(req, res) {
  res.status(404).json({ success: false, message: `Route not found: ${req.method} ${req.originalUrl}` });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (err instanceof ApiError) {
    return res.status(err.status).json({ success: false, message: err.message, code: err.code });
  }
  if (err?.code === 11000) {
    return res.status(409).json({ success: false, message: "Duplicate record already exists", code: "DUPLICATE" });
  }
  console.error(err);
  res.status(err.status || 500).json({ success: false, message: err.message || "Internal server error" });
}
