import { ObjectId } from "mongodb";
import { getDB } from "../../config/db.js";
import { idVariants } from "../../utils/helpers.js";

export const ordersCol = () => getDB().collection("orders");
export const paymentsCol = () => getDB().collection("payments");

export async function findOrder(id) {
  if (!/^[0-9a-fA-F]{24}$/.test(id || "")) return null;
  return ordersCol().findOne({ _id: new ObjectId(id) });
}

export async function enrichOrders(orders) {
  if (!orders.length) return orders;
  const userIds = [...new Set(orders.flatMap((o) => [o.buyerId, o.sellerId]).filter(Boolean).map(String))];
  const users = await getDB().collection("user").find({ _id: { $in: userIds.flatMap(idVariants) } }).project({ name: 1, email: 1, image: 1 }).toArray();
  const um = Object.fromEntries(users.map((u) => [String(u._id), u]));
  return orders.map((o) => ({
    ...o,
    buyerName: um[String(o.buyerId)]?.name, buyerEmail: um[String(o.buyerId)]?.email,
    sellerName: um[String(o.sellerId)]?.name, sellerEmail: um[String(o.sellerId)]?.email,
    // legacy aliases the old frontend used
    customerName: um[String(o.buyerId)]?.name, customerEmail: um[String(o.buyerId)]?.email,
    productName: o.listingTitle, productImage: o.listingImage, price: o.amount, totalAmount: o.amount,
  }));
}
