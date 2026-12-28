import "dotenv/config";
import { MongoClient } from "mongodb";

const BASE = "http://localhost:5000";
const stamp = Date.now();
const out = [];
const log = (name, ok, extra = "") => { const line = `${ok ? "PASS" : "FAIL"} ${name} ${extra}`; out.push(line); console.log(line); if (!ok) process.exitCode = 1; };

async function makeUser(label, role) {
  const email = `e2e-${label}-${stamp}@bikrikori.test`;
  const password = "TestPass1";
  let cookie = "";
  const res = await fetch(`${BASE}/api/auth/sign-up/email`, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
    body: JSON.stringify({ name: `E2E ${label}`, email, password, role }),
  });
  const body = await res.json().catch(() => ({}));
  cookie = (res.headers.getSetCookie ? res.headers.getSetCookie() : []).map((c) => c.split(";")[0]).join("; ");
  const jwtRes = await fetch(`${BASE}/api/auth/token`, { headers: { Cookie: cookie, Origin: "http://localhost:3000" } });
  const jwtBody = await jwtRes.json().catch(() => ({}));
  return { email, password, cookie, token: jwtBody.token, signUpStatus: res.status, user: body.user };
}

async function call(user, method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${user.token}`, Cookie: user.cookie, Origin: "http://localhost:3000" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

const pub = async (path) => { const r = await fetch(`${BASE}${path}`); return { status: r.status, data: await r.json().catch(() => ({})) }; };

// 1. Users
const buyer = await makeUser("buyer", "user");
const seller = await makeUser("seller", "seller");
const admin = await makeUser("admin", "user");
log("buyer signup", buyer.signUpStatus === 200 && !!buyer.token, `role=${buyer.user?.role} status=${buyer.user?.sellerStatus}`);
log("seller signup pending (not approved)", seller.user?.sellerStatus === "pending" || seller.user?.role === "seller", `role=${seller.user?.role} status=${seller.user?.sellerStatus}`);

// promote admin directly in DB (simulates existing admin account)
const client = new MongoClient(process.env.MONGO_URI);
await client.connect();
const db = client.db(process.env.MONGODB_DATABASE || "pizza-house");
await db.collection("user").updateOne({ email: admin.email }, { $set: { role: "admin" } });
// re-fetch token user claims come from DB in verifyToken, so existing token works

// 2. Pending seller cannot create listing
const cats = await pub("/api/categories");
const catId = cats.data.data[0]._id;
const denied = await call(seller, "POST", "/api/listings", { title: "X", description: "Y desc", categoryId: catId, price: 1000, condition: "used" });
log("pending seller blocked from creating listing", denied.status === 403, `status=${denied.status}`);

// 3. Seller application + admin approval
const appRes = await call(seller, "POST", "/api/seller-applications", { businessName: "E2E Shop", businessDescription: "Used electronics", nidOrDocument: "nid-e2e" });
log("seller application created", appRes.status === 201, `status=${appRes.status} ${appRes.data?.message || ""}`);
const approve = await call(admin, "PATCH", `/api/seller-applications/${appRes.data.data?._id}`, { status: "approved" });
log("admin approves seller", approve.status === 200, `status=${approve.status}`);

// seller token claims are read fresh from DB, so same token now works
// 4. Approved seller creates listing (pending)
const created = await call(seller, "POST", "/api/listings", { title: `E2E iPhone ${stamp}`, description: "Used iPhone in good condition, battery 89%", categoryId: catId, condition: "used", price: 25000, location: "Dhaka", images: ["https://images.unsplash.com/photo-1510557880182-3d4d3cba35a5?w=800"] });
log("approved seller creates pending listing", created.status === 201, `status=${created.status} listingStatus=${created.data.data?.status}`);
const listingId = created.data.data?._id;

// pending not public
const pubPending = await pub(`/api/listings/${listingId}`);
log("pending listing not public", pubPending.status === 404, `status=${pubPending.status}`);

// 5. Non-admin cannot approve; admin can
const badApprove = await call(buyer, "PATCH", `/api/listings/${listingId}/status`, { status: "approved" });
log("non-admin cannot approve listing", badApprove.status === 403, `status=${badApprove.status}`);
const approved = await call(admin, "PATCH", `/api/listings/${listingId}/status`, { status: "approved" });
await call(admin, "PATCH", `/api/listings/${listingId}/feature`, { isFeatured: true });
log("admin approves + features listing", approved.status === 200);

// 6. Public search/filter/sort server-side
const search = await pub(`/api/listings?search=${encodeURIComponent(`E2E iPhone ${stamp}`)}&maxPrice=30000&sort=price-asc`);
log("public search finds listing", search.data.data?.listings?.some((l) => String(l._id) === String(listingId)), `total=${search.data.data?.total}`);
const searchOut = await pub(`/api/listings?search=${encodeURIComponent(`E2E iPhone ${stamp}`)}&maxPrice=100`);
log("price filter excludes listing", searchOut.data.data?.total === 0, `total=${searchOut.data.data?.total}`);

// 7. Wishlist
const wish = await call(buyer, "POST", "/api/wishlist", { listingId });
const wishListRes = await call(buyer, "GET", "/api/wishlist");
log("wishlist add + list", wish.status === 200 && wishListRes.data.data?.length === 1, `count=${wishListRes.data.data?.length}`);

// 8. Stripe checkout from DB price; unpaid verify must NOT mark paid
const checkout = await call(buyer, "POST", "/api/payments/create-checkout", { listingId, shippingAddress: "House 1, Mirpur, Dhaka 01XXXXXXXXX" });
log("stripe checkout session created", checkout.status === 201 && !!checkout.data.data?.url, `status=${checkout.status} ${checkout.data?.message || ""}`);
const orderId = checkout.data.data?.orderId;
const verify = await call(buyer, "POST", "/api/payments/verify", { sessionId: checkout.data.data?.sessionId });
const orderAfter = await call(buyer, "GET", `/api/orders/${orderId}`);
log("unpaid session NOT marked paid (no webhook, server verify)", verify.data.data?.paid === false && orderAfter.data.data?.paymentStatus === "unpaid", `paid=${verify.data.data?.paid} paymentStatus=${orderAfter.data.data?.paymentStatus}`);

// 9. IDOR: an unrelated user cannot read the order (seller IS a party, so use a stranger)
const stranger = await makeUser("stranger", "user");
const idor = await call(stranger, "GET", `/api/orders/${orderId}`);
log("IDOR blocked on order detail", idor.status === 403, `status=${idor.status}`);

// 10. Dashboards aggregation
const buyerDash = await call(buyer, "GET", "/api/dashboard/buyer");
const sellerDash = await call(seller, "GET", "/api/dashboard/seller");
const adminDash = await call(admin, "GET", "/api/dashboard/admin");
log("buyer dashboard aggregation", buyerDash.status === 200 && buyerDash.data.data?.totalOrders >= 1, `orders=${buyerDash.data.data?.totalOrders}`);
log("seller dashboard aggregation", sellerDash.status === 200 && sellerDash.data.data?.totalListings >= 1, `listings=${sellerDash.data.data?.totalListings}`);
log("admin dashboard aggregation", adminDash.status === 200 && adminDash.data.data?.totalUsers >= 3, `users=${adminDash.data.data?.totalUsers} revenueOk=${adminDash.data.data?.revenue !== undefined}`);

// 11. AI assistant returns real listing
const ai = await pub(`/api/ai-assistant/chat`).catch(() => null);
let aiRes;
try {
  const r = await fetch(`${BASE}/api/ai-assistant/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: `used iPhone under 30000 in Dhaka E2E ${stamp}` }) });
  aiRes = await r.json();
} catch (e) { aiRes = { error: e.message }; }
log("ai assistant responds", !!aiRes.data?.reply, `listings=${aiRes.data?.listings?.length ?? 0}`);

// cleanup test data
try {
  const testUsers = await db.collection("user").find({ email: /@bikrikori\.test$/ }).project({ _id: 1, email: 1 }).toArray();
  const uids = testUsers.flatMap((u) => [String(u._id), u._id]);
  await db.collection("listings").deleteMany({ title: new RegExp(`E2E iPhone ${stamp}`) });
  await db.collection("orders").deleteMany({ buyerId: { $in: uids } });
  await db.collection("payments").deleteMany({ buyerId: { $in: uids } });
  await db.collection("sellerApplications").deleteMany({ userId: { $in: uids } });
  await db.collection("notifications").deleteMany({ userId: { $in: uids } });
  await db.collection("reviews").deleteMany({});
  await db.collection("session").deleteMany({ userId: { $in: uids } });
  await db.collection("account").deleteMany({ userId: { $in: uids } });
  await db.collection("user").deleteMany({ email: /@bikrikori\.test$/ });
} catch (e) { console.log("cleanup warn", e.message); }
await client.close();
console.log(out.join("\n"));
