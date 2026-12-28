import { ApiError } from "../utils/helpers.js";

export const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) return next(new ApiError(401, "Please log in first"));
  if (!roles.includes(req.user.role)) return next(new ApiError(403, `This action requires role: ${roles.join(" or ")}`));
  next();
};

export const requireAdmin = requireRole("admin");
export const requireUser = requireRole("user", "seller", "admin");
export const requireSeller = requireRole("seller", "admin");

/** Only sellers whose application was approved may use seller-only APIs. */
export function requireApprovedSeller(req, res, next) {
  if (!req.user) return next(new ApiError(401, "Please log in first"));
  if (req.user.role === "admin") return next();
  if (req.user.role !== "seller") return next(new ApiError(403, "Seller access is required"));
  if (req.user.sellerStatus !== "approved") {
    return next(new ApiError(403, `Your seller application is ${req.user.sellerStatus || "pending"}. You can create listings after admin approval.`, "SELLER_NOT_APPROVED"));
  }
  next();
}
