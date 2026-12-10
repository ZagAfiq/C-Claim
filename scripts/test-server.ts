import { MongoMemoryReplSet } from "mongodb-memory-server";
import mongoose from "mongoose";
import { hash } from "bcryptjs";
import { spawn } from "node:child_process";
import { models, User, Category, Component, Contract, Allocation, Price } from "../src/models";
async function main() {
  const server = await MongoMemoryReplSet.create({ binary: { version: "7.0.24" }, replSet: { count: 1, storageEngine: "wiredTiger" } });
  const uri = server.getUri(); await mongoose.connect(uri, { dbName: "cclaim_e2e_test" });
  for (const model of models) await model.createIndexes();
  const passwordHash = await hash("Cclaim-Test-Only-2026!", 10);
  const admin = await User.create({ name: "E2E Admin", email: "admin@example.test", role: "Admin", passwordHash });
  await User.create({ name: "E2E Staff", email: "staff@example.test", role: "Staff", passwordHash });
  const category = await Category.create({ name: "Personal Computer", code: "PC" });
  const contract = await Contract.create({ code: "E2E-2026", name: "Browser test contract", startDate: "2026-01-01", endDate: "2026-12-31" });
  for (const [code, name] of [["PC-CPU", "CPU"], ["PC-RAM", "RAM"]]) {
    const component = await Component.create({ code, name, categoryId: category._id });
    const allocation = await Allocation.create({ contractId: contract._id, componentId: component._id, yearlyQuantity: 100 });
    await Price.create({ allocationId: allocation._id, effectiveMonth: "2026-01", unitPriceSen: 80000, actorId: admin._id, reason: "Isolated E2E fixture" });
  }
  await mongoose.disconnect();
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--port", "3100"], { stdio: "inherit", env: { ...process.env, MONGODB_URI: uri, MONGODB_DB: "cclaim_e2e_test" } });
  let stopping = false;
  const stop = async () => { if (stopping) return; stopping = true; child.kill(); await server.stop(); process.exit(0); };
  process.on("SIGINT", stop); process.on("SIGTERM", stop); child.on("exit", stop);
}
main().catch(error => { console.error(error); process.exit(1); });
