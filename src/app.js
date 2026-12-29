import express from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import { databaseMiddleware } from "./middleware/databaseMiddleware.js";
import { errorHandler, notFound } from "./middleware/errorHandler.js";
import { auth } from "./config/auth.js";
import { ensureIndexes } from "./config/indexes.js";

import listingsRouter from "./modules/listings/route.js";
import categoriesRouter from "./modules/categories/route.js";
import usersRouter from "./modules/users/route.js";
import ordersRouter from "./modules/orders/route.js";
import paymentsRouter from "./modules/payments/route.js";
import reviewsRouter from "./modules/reviews/route.js";
import sellerApplicationsRouter from "./modules/sellerApplications/route.js";
import wishlistRouter from "./modules/wishlist/route.js";
import notificationsRouter from "./modules/notifications/route.js";
import dashboardRouter from "./modules/dashboard/route.js";
import aiAssistantRouter from "./modules/aiAssistant/route.js";
import uploadRouter from "./modules/upload/route.js";

const app = express();

const clientUrl = (process.env.CLIENT_URL );
const allowedOrigins = [
  "https://bikrikori-client.vercel.app",
  ...(clientUrl ? clientUrl.split(",").map((o) => o.trim()).filter(Boolean) : []),
];
// Local development (Next.js on http://localhost:3000 etc.) must be allowed too,
// otherwise the browser blocks every API response and the UI looks empty.
const isLocalDevOrigin = (origin) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin) || isLocalDevOrigin(origin)) {
      return callback(null, true);
    }
    return callback(new Error(`Origin ${origin} not allowed by CORS`));
  },
  credentials: true,
}));

// BetterAuth must see the raw request body — mount before express.json().
app.all("/api/auth/*splat", toNodeHandler(auth));

app.use(express.json({ limit: "2mb" }));

app.get("/", (req, res) => res.json({ success: true, data: { name: "BikriKori.com API", status: "running" } }));
app.get("/api/health", (req, res) => res.json({ success: true, data: { status: "ok" } }));

// Ensure the database (and indexes) are ready before module routes run.
app.use(databaseMiddleware);
let indexesReady = false;
app.use(async (req, res, next) => {
  if (!indexesReady) { indexesReady = true; ensureIndexes().catch(() => {}); }
  next();
});

app.use("/api/listings", listingsRouter);
app.use("/api/products", listingsRouter); // legacy alias
app.use("/api/categories", categoriesRouter);
app.use("/api", usersRouter);              // /api/me, /api/users/*
app.use("/api/orders", ordersRouter);
app.use("/api/payments", paymentsRouter);
app.use("/api/stripe", paymentsRouter);    // legacy alias (no webhooks)
app.use("/api/reviews", reviewsRouter);
app.use("/api/seller-applications", sellerApplicationsRouter);
app.use("/api/wishlist", wishlistRouter);
app.use("/api/notifications", notificationsRouter);
app.use("/api/dashboard", dashboardRouter);
app.use("/api/ai-assistant", aiAssistantRouter);
app.use("/api/upload", uploadRouter);

app.use(notFound);
app.use(errorHandler);

export default app;
