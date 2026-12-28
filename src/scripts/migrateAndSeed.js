import "dotenv/config";
import { connectDB, getDB } from "../config/db.js";
import { ensureIndexes } from "../config/indexes.js";
import { ensureSeedCategories } from "../modules/categories/model.js";

/** One-time migration of the legacy Pizza-House data to BikriKori roles/categories. Idempotent. */
const db = await connectDB();
const users = db.collection("user");

// legacy vendors -> sellers (premium vendors were already entitled to sell)
const vendorFix = await users.updateMany(
  { role: "vendor" },
  [
    { $set: {
      role: "seller",
      sellerStatus: { $cond: [{ $eq: ["$premium", true] }, "approved", "pending"] },
      wishlist: { $ifNull: ["$wishlist", []] },
    } },
  ],
);
const customerFix = await users.updateMany(
  { role: { $in: ["customer", null] } },
  [{ $set: { role: { $cond: [{ $eq: ["$role", "admin"] }, "admin", "user"] }, sellerStatus: { $ifNull: ["$sellerStatus", "none"] }, wishlist: { $ifNull: ["$wishlist", []] } } }],
);
await users.updateMany({ role: "admin" }, { $set: { sellerStatus: { $ifNull: ["$sellerStatus", "none"] } } });

await ensureSeedCategories();
await ensureIndexes();
console.log("vendor->seller migrated:", vendorFix.modifiedCount);
console.log("customer->user migrated:", customerFix.modifiedCount);
console.log("categories:", await db.collection("categories").countDocuments());
console.log("users by role:", await users.aggregate([{ $group: { _id: "$role", n: { $sum: 1 } } }]).toArray());
process.exit(0);
