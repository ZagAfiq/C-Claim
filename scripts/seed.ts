import { loadEnvConfig } from "@next/env";
import { hash } from "bcryptjs";
import mongoose from "mongoose";
import { connectDB } from "../src/lib/db";
import { models, User, Setting, Audit } from "../src/models";
import { randomUUID } from "node:crypto";
loadEnvConfig(process.cwd());
async function seed() {
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password || password.length < 9 || password.length > 72) throw new Error("Set SEED_ADMIN_EMAIL and a 12–72 character SEED_ADMIN_PASSWORD in your private environment");
  const staffEmail = process.env.SEED_STAFF_EMAIL?.trim().toLowerCase();
  const staffPassword = process.env.SEED_STAFF_PASSWORD;
  if ((staffEmail || staffPassword) && (!staffEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(staffEmail) || !staffPassword || staffPassword.length < 12 || staffPassword.length > 72)) throw new Error("Set a valid SEED_STAFF_EMAIL and a 12–72 character SEED_STAFF_PASSWORD together");
  if (staffEmail === email) throw new Error("Admin and Staff must use different email addresses");
  await connectDB();
  for (const model of models) await model.createIndexes();
  let migratedUsers = 0;
  let deactivatedViewers = 0;
  let createdStaff = false;
  await mongoose.connection.transaction(async session => {
    let user = await User.findOne({ email }).session(session);
    if (user && user.role !== "Admin") throw new Error("SEED_ADMIN_EMAIL already belongs to a non-admin account; choose a different email");
    if (!user) {
      user = (await User.create([{ email, name: process.env.SEED_ADMIN_NAME || "Administrator", role: "Admin", isActive: true, passwordHash: await hash(password, 12) }], { session }))[0];
      await Audit.create([{ actorId: user._id, action: "BOOTSTRAP_ADMIN", entityType: "users", entityId: String(user._id), after: { email, role: "Admin" }, reason: "Explicit environment-based initial administrator", requestId: randomUUID() }], { session });
    }
    if (staffEmail && staffPassword) {
      let staff = await User.findOne({ email: staffEmail }).session(session);
      if (staff && staff.role !== "Staff") throw new Error("SEED_STAFF_EMAIL already belongs to a non-staff account");
      if (!staff) {
        staff = (await User.create([{ email: staffEmail, name: process.env.SEED_STAFF_NAME || "Staff", role: "Staff", isActive: true, passwordHash: await hash(staffPassword, 12) }], { session }))[0];
        createdStaff = true;
        await Audit.create([{ actorId: user._id, action: "BOOTSTRAP_STAFF", entityType: "users", entityId: String(staff._id), after: { email: staffEmail, role: "Staff" }, reason: "Explicit environment-based initial staff account", requestId: randomUUID() }], { session });
      }
    }
    const usersCollection = mongoose.connection.db!.collection("users");
    const legacyUsers = await usersCollection.find({ role: { $in: ["Operator", "Viewer"] } }, { session }).toArray();
    for (const legacyUser of legacyUsers) {
      if (String(legacyUser._id) === String(user._id)) continue;
      const wasViewer = legacyUser.role === "Viewer";
      const before = { email: legacyUser.email, role: legacyUser.role, isActive: legacyUser.isActive };
      const migration = await usersCollection.updateOne(
        { _id: legacyUser._id, role: legacyUser.role },
        { $set: { role: "Staff", ...(wasViewer ? { isActive: false } : {}) }, $inc: { version: 1 } },
        { session },
      );
      if (!migration.modifiedCount) continue;
      const after = await usersCollection.findOne({ _id: legacyUser._id }, { session });
      if (!after) throw new Error(`Could not read migrated user ${String(legacyUser._id)}`);
      migratedUsers++;
      if (wasViewer) deactivatedViewers++;
      await Audit.create([{ actorId: user._id, action: "ROLE_MIGRATION", entityType: "users", entityId: String(legacyUser._id), before, after: { email: after.email, role: after.role, isActive: after.isActive }, reason: wasViewer ? "Legacy Viewer migrated to inactive Staff to prevent privilege escalation" : "Legacy Operator migrated to Staff", requestId: randomUUID() }], { session });
    }
    if (!await Setting.exists({ key: "general" }).session(session)) {
      const setting = (await Setting.create([{ key: "general", value: { threshold: 80, currency: "MYR", policy: "MONITORING_UNCONFIRMED" }, version: 1 }], { session }))[0];
      await Audit.create([{ actorId: user._id, action: "INITIAL_SETTINGS", entityType: "settings", entityId: String(setting._id), after: setting.toObject(), reason: "PRD monitoring defaults; eligibility remains unconfirmed", requestId: randomUUID() }], { session });
    }
  });
  console.log(`Indexes and initial administrator/settings are ready. ${createdStaff ? "Initial Staff account created." : "No new Staff account created."} Migrated ${migratedUsers} legacy users; deactivated ${deactivatedViewers} former Viewers. No sample claims or master records were inserted. Existing passwords are unchanged.`);
}
seed().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => mongoose.disconnect());
