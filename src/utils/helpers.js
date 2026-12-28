import { ObjectId } from "mongodb";

export class ApiError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });

export const isValidId = (id) => typeof id === "string" && /^[0-9a-fA-F]{24}$/.test(id);
export const toObjectId = (id) => new ObjectId(id);
export const escapeRegex = (s = "") => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function pagination(query, defaultLimit = 12, maxLimit = 50) {
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || defaultLimit, 1), maxLimit);
  return { page, limit, skip: (page - 1) * limit };
}

export function pageMeta(total, page, limit) {
  const totalPages = Math.max(Math.ceil(total / limit), 1);
  return { page, limit, total, totalPages, pages: totalPages };
}

/** Strip fields that must never leave the server. */
export function sanitizeUser(u) {
  if (!u) return null;
  const { _id, password, ...rest } = u;
  return {
    ...rest,
    id: String(_id ?? u.id ?? ""),
    _id: String(_id ?? u.id ?? ""),
    role: normalizeRole(u.role),
  };
}

/** BetterAuth may store _id as ObjectId (new users) or string (legacy users). Match both forms. */
export function idVariants(id) {
  const s = String(id ?? "");
  const out = [s];
  if (/^[0-9a-fA-F]{24}$/.test(s)) out.push(new ObjectId(s));
  return out;
}
export const userFilter = (id) => ({ _id: { $in: idVariants(id) } });
export async function findUserById(db, id) {
  if (!id) return null;
  return db.collection("user").findOne({ $or: [{ _id: { $in: idVariants(id) } }, { id: String(id) }] });
}

export function normalizeRole(role) {
  if (role === "admin") return "admin";
  if (role === "seller" || role === "vendor") return "seller";
  return "user";
}

export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const CONDITIONS = ["new", "like-new", "used", "refurbished"];
export const LISTING_STATUSES = ["pending", "approved", "rejected", "sold", "active"];
export const PUBLIC_STATUSES = ["approved", "active"];
