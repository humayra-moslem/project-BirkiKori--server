import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { jwt } from "better-auth/plugins";
import { connectDB } from "./db.js";

// auth.js is imported while app.js is being initialized, before server.js can
// run its startup code. Initialize the shared database before creating the
// BetterAuth adapter so getDB() is never called before a connection exists.
const database = await connectDB();

const strField = (over = {}) => ({ type: "string", required: false, input: true, ...over });

/**
 * BetterAuth runs on the Express server at /api/auth/* (same database the
 * existing Pizza-House users live in) and exposes signed JWTs via the jwt
 * plugin, which verifyToken.js verifies against this server's JWKS.
 * Role / sellerStatus are sanitized server-side: a client can never
 * self-assign "admin" or pre-approve itself as a seller.
 */

  export const auth = betterAuth({
  database: mongodbAdapter(database),

  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,

  trustedOrigins: [
    "https://bikrikori-client.vercel.app",
    // Local development frontend origins.
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    ...(process.env.CLIENT_URL ? process.env.CLIENT_URL.split(",").map((o) => o.trim()).filter(Boolean) : []),
  ],

  advanced: {
    defaultCookieAttributes: {
      sameSite: "none",
      secure: true,
      httpOnly: true,
    },
  },
  
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 6,
    maxPasswordLength: 128,
  },
  ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
    ? {
        socialProviders: {
          google: {
            clientId: process.env.GOOGLE_CLIENT_ID,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET,
          },
        },
      }
    : {}),
  plugins: [jwt()],
  user: {
    additionalFields: {
      role: strField({ defaultValue: "user" }),
      sellerStatus: strField({ defaultValue: "none" }),
      phone: strField(),
      address: strField(),
      businessName: strField(),
      businessDescription: strField(),
      premium: { type: "boolean", required: false, defaultValue: false, input: false },
      isBanned: { type: "boolean", required: false, defaultValue: false, input: false },
    },
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          const requested = user.role === "seller" || user.role === "vendor" ? "seller" : "user";
          return {
            data: {
              ...user,
              role: requested,
              // Buyers are active immediately; sellers await admin approval.
              sellerStatus: requested === "seller" ? "pending" : "none",
              premium: false,
              isBanned: false,
            },
          };
        },
      },
    },
  },
});
