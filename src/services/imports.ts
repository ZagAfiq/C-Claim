import ExcelJS from "exceljs";
import { createHash } from "node:crypto";
import mongoose from "mongoose";
import { z } from "zod";
import { Allocation, Adjustment, Category, Claim, Component, Contract, ImportBatch, Price } from "@/models";
import { validateXlsxArchive } from "@/lib/xlsx-safety";
import { bulkSchema, id } from "@/lib/validation";
import { assert } from "@/lib/http";
import { months, quantity, sum } from "@/lib/calculations";
import { Actor, audit, guardContract } from "./common";
import { saveBulkInTransaction } from "./claims";
import { commitMasterRows } from "./master-import";
const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
export const defaultMapping = { componentCode: "Component Code", month: "Month", replacement: "Pertukaran", dummy: "Dummy", ber: "BER", sourcePrice: "Unit Price (RM)", sourceTotal: "Source Total", sourceBalance: "Source Balance", openingIncluded: "Opening Included", remarks: "Remarks", categoryCode: "Category Code", componentName: "Component Name", sourceClaimable: "Source Claimable", group1: "GROUP 1", group2: "GROUP 2", berModel: "BER Model" };
type ImportRow = { row: number; sheet: string; raw: Record<string, unknown>; componentId: string; month: string; replacement: number; dummy: number; ber: number; remarks: string; expectedVersion: number; errors: string[]; warnings: string[] };
export async function previewImport(buffer: Buffer, contractId: string, mappingInput: unknown, actor: Actor) {
  id.parse(contractId);
  validateXlsxArchive(buffer);
  const mapping = z.object(Object.fromEntries(Object.keys(defaultMapping).map(k => [k, z.string().min(1)])) as Record<keyof typeof defaultMapping, z.ZodString>).parse({ ...defaultMapping, ...(typeof mappingInput === "object" && mappingInput !== null ? mappingInput : {}) });
  const contract = await Contract.findById(contractId).lean();
  assert(contract && contract.status === "ACTIVE", 409, "CONTRACT_UNAVAILABLE", "Select an active contract");
  const sourceHash = digest(buffer), mappingHash = digest(JSON.stringify(mapping));
  const existing = await ImportBatch.findOne({ contractId, sourceHash, mappingHash }).lean();
  if (existing?.status === "COMMITTED") return existing;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  assert(workbook.worksheets.length > 0, 400, "EMPTY_WORKBOOK", "Workbook has no sheets");
  const components = await Component.find().lean();
  const categories = await Category.find().lean();
  const allocations = await Allocation.find({ contractId }).lean();
  const adjustments = await Adjustment.find({ allocationId: { $in: allocations.map(a => a._id) } }).lean();
  const prices = await Price.find({ allocationId: { $in: allocations.map(a => a._id) } }).lean();
  const previous = await Claim.find({ contractId }).lean();
  const validMonths = months(contract.startDate.slice(0, 7), contract.endDate.slice(0, 7));
  const rows: ImportRow[] = [], seen = new Set<string>();
  for (const sheet of workbook.worksheets) {
    const headers: Record<string, number> = {};
    sheet.getRow(1).eachCell((cell, column) => { headers[cell.text.trim()] = column; });
    const missing = ["month", "replacement", "dummy", "ber"].filter(k => !headers[mapping[k as keyof typeof mapping]]);
    if (!headers[mapping.componentCode] && !(headers[mapping.categoryCode] && headers[mapping.componentName])) missing.push("componentCode or categoryCode + componentName");
    assert(!missing.length, 400, "MAPPING_REQUIRED", `${sheet.name}: map required columns (${missing.join(", ")})`);
    sheet.eachRow((row, number) => {
      if (number === 1) return;
      const raw: Record<string, unknown> = {}, errors: string[] = [], warnings: string[] = [];
      for (const [key, heading] of Object.entries(mapping)) {
        const column = headers[heading]; const cell = column ? row.getCell(column) : null;
        raw[key] = cell ? cell.value : null;
        if (cell?.type === ExcelJS.ValueType.Formula || cell?.type === ExcelJS.ValueType.Error) errors.push(`${key} (${cell.address}): formula/error requires a verified literal value`);
      }
      const sourceCells: Record<string, unknown> = {}; row.eachCell({ includeEmpty: true }, cell => { sourceCells[cell.address] = cell.value; }); raw.sourceCells = sourceCells;
      const normalize = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");
      const category = categories.find(c => normalize(c.code) === normalize(raw.categoryCode));
      const matches = components.filter(c => raw.componentCode ? c.code === String(raw.componentCode).trim().toUpperCase() : category && String(c.categoryId) === String(category._id) && normalize(c.name) === normalize(raw.componentName));
      const component = matches.length === 1 ? matches[0] : undefined;
      if (matches.length > 1) errors.push("Ambiguous category/name match: supply the confirmed unique component code");
      if ([raw.group1, raw.group2, raw.berModel, raw.sourceClaimable].some(v => v !== null && v !== "")) warnings.push("Unconfirmed GROUP/BER/Claimable references preserved raw; excluded from financial and quota rules");
      if (!component || !component.isActive) errors.push("Component code is missing, unknown or inactive. Create/confirm the master record first.");
      const month = String(raw.month ?? "").trim();
      if (!validMonths.includes(month)) errors.push("Invalid month: explicitly correct the source or mapping; no automatic date conversion");
      const componentId = String(component?._id ?? "");
      const key = `${componentId}/${month}`;
      if (seen.has(key)) errors.push("Duplicate component/month in workbook"); seen.add(key);
      const allocation = allocations.find(a => String(a.componentId) === componentId);
      if (!allocation) errors.push("Component has no contract allocation");
      const quantities = { replacement: raw.replacement, dummy: raw.dummy, ber: raw.ber };
      for (const [key, value] of Object.entries(quantities)) if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) errors.push(`${key}: enter a non-negative integer; blank is not zero`);
      if (raw.openingIncluded !== null && ![false, 0, "No", "no", "false"].includes(raw.openingIncluded as string)) errors.push("Opening usage is included or ambiguous: reconcile it outside this import to prevent double counting");
      if (allocation?.openingUsed && !allocation.openingVerified) errors.push("Opening usage is not verified");
      const current = previous.find(c => String(c.componentId) === componentId && c.month === month);
      if (current) errors.push("A summary already exists. Use History/Monthly Entry to make an explicit audited correction; imports never overwrite it.");
      const price = prices.filter(p => String(p.allocationId) === String(allocation?._id) && p.effectiveMonth <= month).sort((a, b) => a.effectiveMonth.localeCompare(b.effectiveMonth)).at(-1)?.unitPriceSen ?? null;
      if (raw.sourcePrice === null || raw.sourcePrice === "") warnings.push("Source price is unknown; it has not been converted to zero");
      else if (typeof raw.sourcePrice !== "number" || Math.abs(raw.sourcePrice * 100 - Math.round(raw.sourcePrice * 100)) > 1e-6 || Math.round(raw.sourcePrice * 100) !== price) errors.push("Source price differs from effective contract price: reconcile master pricing before commit");
      if (price === null) warnings.push("Missing contract price: recorded financial value will be incomplete");
      if (!errors.some(e => e.includes("integer"))) {
        const total = quantity(quantities as { replacement: number; dummy: number; ber: number });
        if (raw.sourceTotal != null && raw.sourceTotal !== total) errors.push("Source total differs from computed quantity");
        if (raw.sourceBalance != null) warnings.push("Source balance requires explicit reconciliation against complete history; preserved as a source reference");
      }
      rows.push({ row: number, sheet: sheet.name, raw, componentId, month, replacement: raw.replacement as number, dummy: raw.dummy as number, ber: raw.ber as number, remarks: String(raw.remarks ?? ""), expectedVersion: 0, errors, warnings });
    });
  }
  assert(rows.length > 0 && rows.length <= 10000, 400, "ROW_LIMIT", "Import between 1 and 10,000 rows");
  // A supplied balance is only comparable when all earlier monthly quantities are available.
  for (const row of rows.filter(r => r.raw.sourceBalance != null && !r.errors.length)) {
    const allocation = allocations.find(a => String(a.componentId) === row.componentId)!;
    const usage = sum([allocation.openingUsed, ...previous.filter(c => String(c.componentId) === row.componentId && c.month <= row.month && c.status === "SAVED").map(c => quantity(c.quantities!)), ...rows.filter(r => r.componentId === row.componentId && r.month <= row.month && !r.errors.length).map(r => quantity(r))]);
    const effectiveQuota = sum([allocation.yearlyQuantity, ...adjustments.filter(a => String(a.allocationId) === String(allocation._id) && a.effectiveMonth <= row.month).map(a => a.deltaQty)]);
    if (row.raw.sourceBalance !== effectiveQuota - usage) row.errors.push("Source balance mismatch: reconcile against opening usage, monthly history and quota adjustments");
  }
  return mongoose.connection.transaction(async session => {
    await guardContract(contractId, session);
    const batch = await ImportBatch.findOneAndUpdate({ contractId, sourceHash, mappingHash, status: "PREVIEW" }, { $set: { rows, mapping, reconciliation: rows.map(r => ({ sheet: r.sheet, row: r.row, errors: r.errors, warnings: r.warnings })), actorId: actor.actorId }, $inc: { version: 1 } }, { upsert: true, returnDocument: "after", session });
    await audit(session, actor, "imports", String(batch._id), "PREVIEW", null, { sourceHash, mappingHash, rowCount: rows.length }, "Excel dry run");
    return batch;
  });
}
export async function commitImport(batchId: string, expectedVersion: number, confirmed: boolean, actor: Actor) {
  id.parse(batchId); assert(confirmed, 422, "CONFIRMATION_REQUIRED", "Confirm source mapping and reconciliation before committing");
  return mongoose.connection.transaction(async session => {
    const batch = await ImportBatch.findById(batchId).session(session);
    assert(batch, 404, "NOT_FOUND", "Import preview not found");
    if (batch.status === "COMMITTED") return batch;
    assert(batch.version === expectedVersion, 409, "VERSION_CONFLICT", "Preview changed. Review it again.");
    const rows = batch.rows as ImportRow[];
    assert(rows.every(r => r.errors.length === 0), 422, "RECONCILIATION_REQUIRED", "Resolve all preview errors before committing");
    if (batch.mapping?.mode === "masters") await commitMasterRows(batch, actor, session);
    else for (const month of [...new Set(rows.map(r => r.month))].sort()) {
      const value = bulkSchema.parse({ contractId: String(batch.contractId), month, items: rows.filter(r => r.month === month).map(r => ({ componentId: r.componentId, expectedVersion: r.expectedVersion, replacement: r.replacement, dummy: r.dummy, ber: r.ber, remarks: r.remarks })) });
      await saveBulkInTransaction(value, actor, session);
    }
    batch.status = "COMMITTED"; batch.version++; await batch.save({ session });
    await audit(session, actor, "imports", String(batch._id), "COMMIT", { status: "PREVIEW" }, { status: "COMMITTED", rows: rows.length }, "Mapping and reconciliation confirmed");
    return batch;
  });
}

