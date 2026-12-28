import "dotenv/config";
import { MongoClient } from "mongodb";

const DATABASE_NAME = process.env.MONGODB_DATABASE || "BuyandSell";
let client;
let database;
let connectionPromise;

export async function connectDB() {
  if (database) return database;
  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!mongoUri) throw new Error("MONGODB_URI / MONGO_URI is not configured");
  if (!connectionPromise) {
    client = new MongoClient(mongoUri);
    connectionPromise = client
      .connect()
      .then(() => {
        database = client.db(DATABASE_NAME);
        console.log(`Successfully connected to MongoDB (${DATABASE_NAME})`);
        return database;
      })
      .catch((error) => {
        client = undefined;
        connectionPromise = undefined;
        throw error;
      });
  }
  return connectionPromise;
}

export function getDB() {
  if (!database)
    throw new Error("Database is not connected. Call connectDB() first.");
  return database;
}
