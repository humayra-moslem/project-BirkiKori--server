import express from "express";
import { optionalAuth } from "../../middleware/verifyToken.js";
import { asyncHandler, ok, ApiError, escapeRegex, PUBLIC_STATUSES } from "../../utils/helpers.js";
import { listingsCol, enrich } from "../listings/model.js";
import { getDB } from "../../config/db.js";

const router = express.Router();

const STOP = new Set("i me my a an the please find need want looking for under below within in on at dhaka bangladesh buy sell get show some any is are was were do you have".split(" "));

function parseIntent(message) {
  const out = { keywords: [], maxPrice: null, minPrice: null, location: null, condition: null };
  const low = message.toLowerCase();
  const under = low.match(/(?:under|below|within|budget(?: of)?)\s*(?:bdt|tk|৳)?\s*([\d,]+)/);
  if (under) out.maxPrice = Number(under[1].replace(/,/g, ""));
  for (const c of ["like-new", "like new", "used", "new", "refurbished"]) if (low.includes(c)) { out.condition = c === "like new" ? "like-new" : c; break; }
  out.keywords = low.replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w));
  return out;
}

async function searchListings(intent) {
  const filter = { status: { $in: PUBLIC_STATUSES } };
  if (intent.keywords.length) {
    const rx = new RegExp(intent.keywords.map(escapeRegex).join("|"), "i");
    filter.$or = [{ title: rx }, { description: rx }, { location: rx }, { categoryName: rx }];
  }
  if (intent.maxPrice) filter.price = { $lte: intent.maxPrice };
  if (intent.condition) filter.condition = intent.condition;
  const items = await listingsCol().find(filter).sort({ views: -1, createdAt: -1 }).limit(6).toArray();
  return enrich(items);
}

router.post("/chat", optionalAuth, asyncHandler(async (req, res) => {
  const message = String(req.body?.message || req.body?.messages?.at(-1)?.content || "").trim().slice(0, 1000);
  if (!message) throw new ApiError(400, "Message is required");
  const intent = parseIntent(message);
  const [matches, categories] = await Promise.all([
    searchListings(intent),
    getDB().collection("categories").find({ isActive: { $ne: false } }).project({ name: 1 }).limit(20).toArray(),
  ]);
  const publicData = matches.map((l) => ({ id: String(l._id), title: l.title, price: l.price, category: l.category, condition: l.condition, location: l.location, description: String(l.description).slice(0, 160) }));

  let reply = null;
  if (process.env.GEMINI_API_KEY) {
    try {
      const { GoogleGenAI } = await import("@google/genai");
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const prompt = `You are BikriKori Assistant, the shopping assistant for BikriKori.com (a Bangladeshi buy & sell marketplace).
Rules: Recommend ONLY the listings below. Never invent products, prices or availability. If nothing matches, say so plainly and suggest browsing categories. You may explain conditions (new/like-new/used/refurbished), help compare prices, and answer FAQs about buying, selling, payments (secure Stripe checkout, verified server-side) and reviews (only after delivery).
Categories on the platform: ${categories.map((c) => c.name).join(", ")}.
Matched listings (JSON): ${JSON.stringify(publicData)}
User: ${message}
Reply helpfully and briefly in the user's language (Bangla if they write Bangla).`;
      const result = await ai.models.generateContent({ model: process.env.GEMINI_MODEL || "gemini-2.5-flash", contents: prompt });
      reply = result.text?.trim() || null;
    } catch (e) {
      console.error("Gemini error (falling back):", e.message);
    }
  }
  if (!reply) {
    reply = matches.length
      ? `I found ${matches.length} matching listing(s)${intent.maxPrice ? ` under ৳${intent.maxPrice.toLocaleString()}` : ""}. ${matches.map((l) => `• ${l.title} — ৳${Number(l.price).toLocaleString()} (${l.condition}, ${l.location || "location not specified"})`).join("\n")}\nTap a card below to view details.`
      : `I couldn't find an available listing matching "${message}" right now. Try different keywords, or browse categories like ${categories.slice(0, 4).map((c) => c.name).join(", ")}.`;
  }
  ok(res, { reply, listings: matches, suggestedCategories: categories.map((c) => c.name) });
}));

export default router;
