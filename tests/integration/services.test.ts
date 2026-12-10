import { beforeAll, afterAll, beforeEach, describe, it, expect } from "vitest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import mongoose from "mongoose";
import ExcelJS from "exceljs";
import { connectDB } from "@/lib/db";
import { models, User, Category, Component, Contract, Allocation, Claim, Audit, Closure, Price } from "@/models";
import { saveMaster } from "@/services/masters";
import { saveAllocation } from "@/services/allocations";
import { saveBulk, resolveUnknownPrice } from "@/services/claims";
import { closeMonth } from "@/services/closing";
import { report } from "@/services/reporting";
import { previewImport, commitImport, defaultMapping } from "@/services/imports";
import { exportReport } from "@/services/exports";
import { previewMasterImport, masterMapping } from "@/services/master-import";
let server: MongoMemoryReplSet;
let actor: { actorId: string; requestId: string };
let contractId: string, componentId: string, categoryId: string;
beforeAll(async () => {
  server = await MongoMemoryReplSet.create({ binary: { version: "7.0.24" }, replSet: { count: 1, storageEngine: "wiredTiger" } });
  process.env.MONGODB_URI = server.getUri(); process.env.MONGODB_DB = "cclaim_integration_test";
  await connectDB(); for (const model of models) await model.createIndexes();
}, 900000);
afterAll(async () => { await mongoose.disconnect(); await server?.stop(); });
beforeEach(async () => {
  for (const collection of Object.values(mongoose.connection.collections)) await collection.deleteMany({});
  const user = await User.create({ name: "Test Admin", email: "admin@example.test", passwordHash: "test-only-not-used-for-login", role: "Admin" });
  actor = { actorId: String(user._id), requestId: "integration-test" };
  const category = await Category.create({ code: "PC", name: "Personal Computer" }); categoryId = String(category._id);
  const component = await Component.create({ code: "PC-CPU", name: "CPU", categoryId }); componentId = String(component._id);
  const contract = await Contract.create({ code: "TEST-2026", name: "Test contract", startDate: "2026-01-01", endDate: "2026-12-31" }); contractId = String(contract._id);
});
const allocate = (yearlyQuantity = 100, unitPriceSen: number | null = 80000, openingUsed = 0) => saveAllocation({ contractId, componentId, yearlyQuantity, unitPriceSen, openingUsed, openingVerified: openingUsed > 0, openingValueSen: null, effectiveMonth: "2026-01", reason: "Test fixture", expectedVersion: 0 }, actor);
const save = (replacement: number, expectedVersion = 0, month = "2026-01", remarks = "", status = "SAVED") => saveBulk({ contractId, month, items: [{ componentId, replacement, dummy: 0, ber: 0, expectedVersion, remarks, status }] }, actor);
async function workbook(rows: unknown[][]) { const w = new ExcelJS.Workbook(); const s = w.addWorksheet("Claims"); s.addRow(Object.values(defaultMapping)); rows.forEach(row => s.addRow(row)); return Buffer.from(await w.xlsx.writeBuffer()); }
describe("MongoDB replica-set integration / PRD acceptance", () => {
  it("creates required unique indexes and rejects duplicate component codes (AT-07)", async () => {
    const second = await Category.create({ code: "NB", name: "Notebook" });
    await Component.create({ code: "NB-CPU", name: "CPU", categoryId: second._id });
    await expect(Component.create({ code: "PC-CPU", name: "Other", categoryId })).rejects.toMatchObject({ code: 11000 });
    expect((await Claim.collection.indexes()).some(i => i.unique && i.key.contractId && i.key.componentId && i.key.month)).toBe(true);
  });
  it("AT-01/02: persists opening usage and requires excess reason", async () => {
    await allocate(100, 80000, 95);
    await expect(save(9)).rejects.toMatchObject({ code: "OVER_QUOTA_REASON" });
    expect(await Claim.countDocuments()).toBe(0);
    await save(9, 0, "2026-01", "Verified extra usage");
    expect((await report({ contractId })).rows[0]).toMatchObject({ yearlyRecorded: 104, remainingQuota: -4, eligibleValueSen: null });
  });
  it("AT-04: missing prices persist as null in summaries and exports", async () => {
    await allocate(100, null); await save(3);
    const data = await report({ contractId }); expect(data.rows[0].cells[0].valueSen).toBeNull(); expect(data.totals.periodMissingPrices).toBe(1);
    await expect(closeMonth({ contractId, month: "2026-01", reason: "Try close" }, actor, false)).rejects.toMatchObject({ code: "MISSING_PRICE" });
    await saveAllocation({ contractId, componentId, yearlyQuantity: 100, unitPriceSen: 80000, effectiveMonth: "2026-01", reason: "Verified contract price", expectedVersion: 1 }, actor);
    const claim = await Claim.findOne(); await resolveUnknownPrice(String(claim!._id), { expectedVersion: 1, reason: "Source price confirmed" }, actor);
    expect((await Claim.findOne())?.unitPriceSnapshotSen).toBe(80000); expect(await Audit.countDocuments({ action: "RESOLVE_UNKNOWN_PRICE" })).toBe(1);
    await expect(resolveUnknownPrice(String(claim!._id), { expectedVersion: 2, reason: "Attempt overwrite" }, actor)).rejects.toMatchObject({ code: "PRICE_ALREADY_KNOWN" });
  });
  it("AT-05: rejects an out-of-contract month", async () => { await allocate(); await expect(save(1, 0, "2027-07")).rejects.toMatchObject({ code: "INVALID_MONTH" }); expect(await Claim.countDocuments()).toBe(0); });
  it("AT-06/18: revisions replace summaries and cancellations retain audit", async () => {
    await allocate(); await save(9); await save(12, 1, "2026-01", "Correction");
    expect(await Claim.countDocuments()).toBe(1); expect((await report({ contractId })).totals.periodQty).toBe(12);
    const revision = await Audit.findOne({ action: "REVISE" }); expect(revision?.before.quantities.replacement).toBe(9); expect(revision?.after.quantities.replacement).toBe(12);
    await save(12, 2, "2026-01", "Duplicate source cancelled", "CANCELLED");
    expect((await report({ contractId })).totals.periodQty).toBe(0); expect((await Claim.findOne())?.version).toBe(3); expect(await Audit.countDocuments({ entityType: "claims" })).toBe(3);
  });
  it("AT-08: master and future price changes do not rewrite snapshots", async () => {
    await allocate(); await save(1);
    await saveMaster("components", { code: "PC-CPU", name: "CPU", categoryId, unit: "unit", defaultPriceSen: 90000, isActive: true, expectedVersion: 1, reason: "New default" }, actor, componentId);
    await saveAllocation({ contractId, componentId, yearlyQuantity: 100, unitPriceSen: 90000, effectiveMonth: "2026-02", reason: "New price", expectedVersion: 1 }, actor);
    await save(2, 1, "2026-01", "Quantity correction"); await save(1, 0, "2026-02");
    expect((await Claim.findOne({ month: "2026-01" }))?.unitPriceSnapshotSen).toBe(80000); expect((await Claim.findOne({ month: "2026-02" }))?.unitPriceSnapshotSen).toBe(90000);
  });
  it("AT-09: simultaneous edits produce one success and one version conflict", async () => {
    await allocate(); await save(1);
    const result = await Promise.allSettled([save(2, 1), save(3, 1)]);
    expect(result.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect((result.find(r => r.status === "rejected") as PromiseRejectedResult).reason.code).toBe("VERSION_CONFLICT");
    expect((await Claim.findOne())?.version).toBe(2);
  });
  it("AT-10: 65-item batch rolls back claims and audits on the final invalid row", async () => {
    const components = await Component.insertMany(Array.from({ length: 65 }, (_, i) => ({ code: `ITEM-${i}`, name: `Item ${i}`, categoryId })));
    await Allocation.insertMany(components.slice(0, 64).map(c => ({ contractId, componentId: c._id, yearlyQuantity: 100 })));
    const count = await Audit.countDocuments();
    await expect(saveBulk({ contractId, month: "2026-01", items: components.map(c => ({ componentId: String(c._id), expectedVersion: 0, replacement: 1, dummy: 0, ber: 0 })) }, actor)).rejects.toMatchObject({ code: "UNALLOCATED" });
    expect(await Claim.countDocuments()).toBe(0); expect(await Audit.countDocuments()).toBe(count); expect(await Closure.countDocuments()).toBe(0);
  }, 30000);
  it("AT-11: same import is idempotent and its prior commit is returned", async () => {
    await allocate(); const bytes = await workbook([["PC-CPU", "2026-01", 4, 5, 0, 800, 9, 91, "No", "Verified"]]);
    const preview = await previewImport(bytes, contractId, defaultMapping, actor); expect(preview.rows[0].errors).toEqual([]);
    await commitImport(String(preview._id), preview.version, true, actor);
    const repeat = await previewImport(bytes, contractId, defaultMapping, actor); expect(repeat.status).toBe("COMMITTED");
    await commitImport(String(repeat._id), repeat.version, true, actor); expect(await Claim.countDocuments()).toBe(1);
  });
  it("imports verified master/allocation rows atomically and preserves raw unknown references", async () => {
    const workbook = new ExcelJS.Workbook(); const sheet = workbook.addWorksheet("Master"); sheet.addRow(Object.values(masterMapping));
    sheet.addRow(["NB", "Notebook", "NB-MB", "Motherboard", "unit", 80, null, 25, null, 55, 25, 2070, 2500, "Unconfirmed model"]);
    const preview = await previewMasterImport(Buffer.from(await workbook.xlsx.writeBuffer()), contractId, masterMapping, actor);
    expect(preview.rows[0].errors).toEqual([]); await commitImport(String(preview._id), preview.version, true, actor);
    const component = await Component.findOne({ code: "NB-MB" }); expect(component).toBeTruthy();
    const allocation = await Allocation.findOne({ componentId: component!._id }); expect(allocation?.sourceSnapshot.raw.group1).toBe(2070); expect(allocation?.openingUsed).toBe(25);
    expect((await Price.findOne({ allocationId: allocation!._id }))?.unitPriceSen).toBeNull();
    await commitImport(String(preview._id), preview.version, true, actor); expect(await Component.countDocuments({ code: "NB-MB" })).toBe(1);
  });
  it("AT-12/16: flags dates, formula errors, balance mismatches and duplicate opening", async () => {
    await allocate(); const bytes = await workbook([["PC-CPU", "2027-07", { formula: "#REF!" }, 0, 0, null, 0, 100, "Yes", ""], ["PC-CPU", "2026-01", 9, 0, 0, 800, 9, 999, "No", ""]]);
    const preview = await previewImport(bytes, contractId, defaultMapping, actor); const errors = preview.rows.flatMap(r => r.errors).join(" "); expect(errors).toMatch(/Invalid month/); expect(errors).toMatch(/formula/); expect(errors).toMatch(/Opening/); expect(errors).toMatch(/balance mismatch/);
    await expect(commitImport(String(preview._id), preview.version, true, actor)).rejects.toMatchObject({ code: "RECONCILIATION_REQUIRED" }); expect(await Claim.countDocuments()).toBe(0);
  });
  it("AT-14: concurrent close/save serializes; reopen requires reason and preserves snapshot", async () => {
    await allocate(); await save(9);
    const results = await Promise.allSettled([closeMonth({ contractId, month: "2026-01", reason: "Reviewed" }, actor, false), save(10, 1)]);
    expect(results[0].status).toBe("fulfilled");
    const closure = await Closure.findOne(); expect(closure?.status).toBe("FINALIZED");
    const persisted = await Claim.findOne(); expect(closure?.snapshots[0].report.totals.periodQty).toBe(persisted?.quantities?.replacement);
    await expect(save(11, persisted!.version)).rejects.toMatchObject({ code: "MONTH_LOCKED" });
    await expect(closeMonth({ contractId, month: "2026-01", reason: "" }, actor, true)).rejects.toThrow();
    await closeMonth({ contractId, month: "2026-01", reason: "Approved correction" }, actor, true);
    await save(12, persisted!.version); await closeMonth({ contractId, month: "2026-01", reason: "Reviewed again" }, actor, false);
    expect((await Closure.findOne())?.snapshots).toHaveLength(2);
  });
  it("AT-15: matrix/report totals reconcile with XLSX/CSV; PDF is generated", async () => {
    await allocate(); await save(9); await save(3, 0, "2026-02");
    const result = await report({ contractId, from: "2026-01", to: "2026-01" });
    expect(result.totals.periodQty).toBe(9); expect(result.rows[0].remainingQuota).toBe(88);
    const xlsx = await exportReport(result, "xlsx"); const w = new ExcelJS.Workbook(); await w.xlsx.load(Buffer.from(xlsx.bytes) as unknown as Parameters<typeof w.xlsx.load>[0]); expect(w.worksheets[0].lastRow?.getCell(6).value).toBe(9); expect(w.worksheets[0].lastRow?.getCell(9).value).toBe(7200);
    const csv = await exportReport(result, "csv"); expect(Buffer.from(csv.bytes).toString()).toContain("7200");
    const pdf = await exportReport(result, "pdf"); expect(Buffer.from(pdf.bytes).subarray(0, 4).toString()).toBe("%PDF");
  });
  it("AT-17: forecast uses three finalized explicit months", async () => {
    await allocate(75);
    for (const month of ["2026-01", "2026-02", "2026-03"]) { await save(15, 0, month); await closeMonth({ contractId, month, reason: "Reviewed" }, actor, false); }
    expect((await report({ contractId })).rows[0].forecast.monthsRemaining).toBe(2);
  });
  it("AT-19: effective date and quota ledger remain consistent", async () => {
    await allocate(); await save(90);
    await saveAllocation({ contractId, componentId, yearlyQuantity: 120, unitPriceSen: 80000, effectiveMonth: "2026-02", reason: "Additional quota", expectedVersion: 1 }, actor);
    const row = (await report({ contractId })).rows[0]; expect(row.remainingQuota).toBe(30); expect(row.cells[0].remainingAsOfMonth).toBe(10); expect(row.cells[1].remainingAsOfMonth).toBe(30);
    expect(await Price.countDocuments()).toBe(2);
  });
  it("closed contracts and inactive components reject new usage", async () => { await allocate(); await Component.updateOne({ _id: componentId }, { isActive: false }); await expect(save(1)).rejects.toMatchObject({ code: "INACTIVE_COMPONENT" }); await Contract.updateOne({ _id: contractId }, { status: "CLOSED" }); await expect(save(1)).rejects.toMatchObject({ code: "CLOSED_CONTRACT" }); });
});
