import { getDB } from "../../config/db.js";

export const notificationsCol = () => getDB().collection("notifications");

export async function createNotification(userId, title, message, type = "info") {
  if (!userId) return;
  try {
    await notificationsCol().insertOne({
      userId: String(userId), title, message, type,
      isRead: false, createdAt: new Date(),
    });
  } catch (e) { console.error("notification failed", e.message); }
}
