import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { compare } from "bcryptjs";
import { connectDB } from "./db";
import { Session, User, LoginThrottle } from "@/models";
import { assert } from "./http";
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const supportedRoles = ["Admin", "Staff"] as const;
export async function currentUser() {
  const token = (await cookies()).get("cclaim_session")?.value;
  if (!token) return null;
  await connectDB();
  const session = await Session.findOne({ tokenHash: hashToken(token), expiresAt: { $gt: new Date() } });
  return session ? User.findOne({ _id: session.userId, isActive: true, role: { $in: supportedRoles } }).lean() : null;
}
export async function requireUser(roles = ["Admin", "Staff"]) {
  const user = await currentUser();
  assert(user, 401, "UNAUTHENTICATED", "Please sign in");
  assert(roles.includes(user.role), 403, "FORBIDDEN", "Your role cannot perform this action");
  return user;
}
export async function login(email: string, password: string) {
  await connectDB();
  const key = hashToken(email.toLowerCase());
  await LoginThrottle.deleteOne({ key, expiresAt: { $lte: new Date() } });
  const throttle = await LoginThrottle.findOneAndUpdate({ key }, { $inc: { attempts: 1 }, $setOnInsert: { expiresAt: new Date(Date.now() + 15 * 60_000) } }, { upsert: true, returnDocument: "after" });
  assert(throttle.attempts <= 10, 429, "RATE_LIMIT", "Too many attempts. Try again in 15 minutes.");
  const user = await User.findOne({ email: email.toLowerCase(), isActive: true, role: { $in: supportedRoles } }).select("+passwordHash");
  assert(user && await compare(password, user.passwordHash), 401, "INVALID_LOGIN", "Invalid email or password");
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 8 * 60 * 60_000);
  await Session.create({ tokenHash: hashToken(token), userId: user._id, expiresAt });
  await LoginThrottle.deleteOne({ key });
  (await cookies()).set("cclaim_session", token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", expires: expiresAt });
}
export async function logout() {
  const jar = await cookies();
  const token = jar.get("cclaim_session")?.value;
  if (token) { await connectDB(); await Session.deleteOne({ tokenHash: hashToken(token) }); }
  jar.delete("cclaim_session");
}

