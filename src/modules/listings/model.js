import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";
import { escapeRegex, PUBLIC_STATUSES, idVariants } from "../../utils/helpers.js";

export const listingsCol = () => getDB().collection("listings");
export const usersCol = () => getDB().collection("user");
export const categoriesCol = () => getDB().collection("categories");

export function buildPublicFilter(q) {
  const filter = { status: { $in: PUBLIC_STATUSES } };
  if (q.search?.trim()) {
    const rx = new RegExp(escapeRegex(q.search.trim()), "i");
    filter.$or = [{ title: rx }, { description: rx }, { location: rx }];
  }
  if (q.categoryId && /^[0-9a-fA-F]{24}$/.test(q.categoryId)) filter.categoryId = new ObjectId(q.categoryId);
  if (q.category?.trim() && !filter.categoryId) filter.categoryName = new RegExp(`^${escapeRegex(q.category.trim())}$`, "i");
  if (q.condition) filter.condition = q.condition;
  if (q.location?.trim()) filter.location = new RegExp(escapeRegex(q.location.trim()), "i");
  const price = {};
  if (q.minPrice !== undefined && q.minPrice !== "") { const n = Number(q.minPrice); if (!Number.isNaN(n)) price.$gte = n; }
  if (q.maxPrice !== undefined && q.maxPrice !== "") { const n = Number(q.maxPrice); if (!Number.isNaN(n)) price.$lte = n; }
  if (Object.keys(price).length) filter.price = price;
  if (q.featured === "true") filter.isFeatured = true;
  if (q.sellerId) filter.sellerId = String(q.sellerId);
  return filter;
}

export function sortFor(s) {
  switch (s) {
    case "price-asc": return { price: 1 };
    case "price-desc": return { price: -1 };
    case "popular": return { views: -1, createdAt: -1 };
    default: return { createdAt: -1 };
  }
}

export async function enrich(listings) {
  if (!listings.length) return listings;
  const sellerIds = [...new Set(listings.map((l) => String(l.sellerId)))];
  const catIds = [...new Set(listings.map((l) => l.categoryId).filter(Boolean).map(String))];
  const [sellers, cats] = await Promise.all([
    usersCol().find({ _id: { $in: sellerIds.flatMap(idVariants) } }).project({ name: 1, image: 1, businessName: 1 }).toArray(),
    catIds.length ? categoriesCol().find({ _id: { $in: catIds.map((id) => new ObjectId(id)) } }).toArray() : [],
  ]);
  const sm = Object.fromEntries(sellers.map((s) => [String(s._id), s]));
  const cm = Object.fromEntries(cats.map((c) => [String(c._id), c]));
  return listings.map((l) => ({
    ...l,
    sellerName: sm[String(l.sellerId)]?.businessName || sm[String(l.sellerId)]?.name || "Seller",
    sellerImage: sm[String(l.sellerId)]?.image || null,
    category: l.categoryName || cm[String(l.categoryId)]?.name || "General",
    categoryImage: cm[String(l.categoryId)]?.image || null,
    images: l.images?.length ? l.images : l.image ? [l.image] : [],
    image: l.image || l.images?.[0] || "",
  }));
}
