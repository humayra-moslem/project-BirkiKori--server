import { createRemoteJWKSet, jwtVerify } from "jose";
import { getDB } from "../config/db.js";
import { normalizeRole, findUserById } from "../utils/helpers.js";

let JWKS;

function getJWKS() {
  if (JWKS) return JWKS;
  // JWTs are issued by THIS server's BetterAuth (/api/auth/jwks).
  const base =
    process.env.BETTER_AUTH_URL ||
    process.env.SERVER_BASE_URL ||
    process.env.CLIENT_URL ||
    "http://localhost:5000";
  JWKS = createRemoteJWKSet(new URL(`${base.replace(/\/+$/, "").replace(/^https:\/\/localhost/, "http://localhost")}/api/auth/jwks`));
  return JWKS;
}

async function resolveUser(payload) {
  const id = payload.sub || payload.id;
  const db = getDB();
  let user = null;
  if (id) user = await findUserById(db, id);
  if (!user && payload.email) user = await db.collection("user").findOne({ email: payload.email });
  return user;
}

/** Verify a real signed JWT (JWKS) and attach fresh DB user claims. Never trusts unverified payloads. */
export async function verifyToken(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader) return res.status(401).json({ success: false, message: "Authorization token is required" });
  const [scheme, token] = authHeader.split(" ");
  if (scheme !== "Bearer" || !token) return res.status(401).json({ success: false, message: "Use: Bearer <token>" });
  try {
    const { payload } = await jwtVerify(token, getJWKS());
    const dbUser = await resolveUser(payload).catch(() => null);
    if (dbUser?.isBanned) return res.status(403).json({ success: false, message: "This account has been banned" });
    req.user = {
      ...payload,
      ...(dbUser || {}),
      id: dbUser ? String(dbUser._id) : String(payload.sub || payload.id || ""),
      role: normalizeRole(dbUser?.role || payload.role),
      sellerStatus: dbUser?.sellerStatus || payload.sellerStatus || "none",
      email: dbUser?.email || payload.email,
    };
    next();
  } catch (error) {
    console.error("JWT verification failed:", error.message);
    return res.status(401).json({ success: false, message: "Invalid or expired token" });
  }
}

/** Attach req.user when a valid token is present, but never block the request. */
export async function optionalAuth(req, res, next) {
  if (!req.headers.authorization) return next();
  verifyToken(req, res, () => next());
}
