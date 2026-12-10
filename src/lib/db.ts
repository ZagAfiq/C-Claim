import mongoose from "mongoose";
const cache = globalThis as typeof globalThis & { cclaimConnection?: Promise<typeof mongoose> };
export async function connectDB() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not configured");
  if (!cache.cclaimConnection) cache.cclaimConnection = mongoose.connect(uri, { dbName: process.env.MONGODB_DB || "cclaim_db", serverSelectionTimeoutMS: 5000 }).catch(error => { cache.cclaimConnection = undefined; throw error; });
  return cache.cclaimConnection;
}
