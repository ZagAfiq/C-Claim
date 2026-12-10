import ExcelJS from "exceljs";
import mongoose, { ClientSession } from "mongoose";
import { createHash } from "node:crypto";
import { z } from "zod";
import { Allocation, Category, Component, Contract, ImportBatch, Price } from "@/models";
import { id, qty, text } from "@/lib/validation";
import { validateXlsxArchive } from "@/lib/xlsx-safety";
import { assert } from "@/lib/http";
import { Actor, audit, guardContract } from "./common";
export const masterMapping = { categoryCode: "Category Code", categoryName: "Category Name", componentCode: "Component Code", componentName: "Component Name", unit: "Unit", yearlyQuantity: "Yearly Quantity", unitPriceSen: "Unit Price (Sen)", openingUsed: "Opening Used", openingValueSen: "Opening Value (Sen)", sourceBalance: "Source Balance", sourceClaimable: "Source Claimable", group1: "GROUP 1", group2: "GROUP 2", berModel: "BER Model" };
const masterRowSchema = z.object({ categoryCode: text.transform(s => s.toUpperCase()), categoryName: text, componentCode: text.transform(s => s.toUpperCase()), componentName: text, unit: text, yearlyQuantity: qty, unitPriceSen: qty.nullable(), openingUsed: qty, openingValueSen: qty.nullable() });
type MasterRow = { row: number; sheet: string; raw: Record<string, unknown>; values: z.infer<typeof masterRowSchema> | null; errors: string[]; warnings: string[] };
export async function previewMasterImport(buffer: Buffer, contractId: string, mappingInput: unknown, actor: Actor) {
  id.parse(contractId); validateXlsxArchive(buffer);
  const mapping = z.object(Object.fromEntries(Object.keys(masterMapping).map(k => [k, text])) as Record<keyof typeof masterMapping, z.ZodString>).parse({ ...masterMapping, ...(typeof mappingInput === "object" && mappingInput ? mappingInput : {}) });
  const contract = await Contract.findById(contractId); assert(contract?.status === "ACTIVE", 409, "CONTRACT_UNAVAILABLE", "Choose an active contract");
  const sourceHash = createHash("sha256").update(buffer).digest("hex"), mappingHash = createHash("sha256").update(JSON.stringify({ mode: "masters", mapping })).digest("hex");
  const existing = await ImportBatch.findOne({ contractId, sourceHash, mappingHash }); if (existing?.status === "COMMITTED") return existing;
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  const categories = await Category.find().lean(), components = await Component.find().lean(), allocations = await Allocation.find({ contractId }).lean();
  const rows: MasterRow[] = []; const codes = new Set<string>();
  for (const sheet of workbook.worksheets) {
    const headers: Record<string, number> = {}; sheet.getRow(1).eachCell((cell, n) => { headers[cell.text.trim()] = n; });
    sheet.eachRow((row, n) => {
      if (n === 1) return;
      const raw: Record<string, unknown> = {}, errors: string[] = [], warnings: string[] = [];
      for (const [key, header] of Object.entries(mapping)) { const cell = headers[header] ? row.getCell(headers[header]) : null; raw[key] = cell?.value ?? null; if (cell?.type === ExcelJS.ValueType.Formula || cell?.type === ExcelJS.ValueType.Error) errors.push(`${cell.address}: replace formula/error with a verified literal`); }
      const cells: Record<string, unknown> = {}; row.eachCell({ includeEmpty: true }, cell => { cells[cell.address] = cell.value; }); raw.sourceCells = cells;
      const parsed = masterRowSchema.safeParse(raw);
      if (!parsed.success) errors.push(...parsed.error.issues.map(i => `${i.path.join(".")}: ${i.message}`));
      const values = parsed.success ? parsed.data : null;
      if (values) {
        if (codes.has(values.componentCode)) errors.push("Duplicate component code in workbook"); codes.add(values.componentCode);
        const category = categories.find(c => c.code === values.categoryCode), component = components.find(c => c.code === values.componentCode);
        if (category && (category.name !== values.categoryName || !category.isActive)) errors.push("Existing category differs or is inactive; reconcile it before importing");
        if (component && (component.name !== values.componentName || component.unit !== values.unit || !component.isActive || String(component.categoryId) !== String(category?._id))) errors.push("Existing component differs; no silent master overwrite is allowed");
        if (component && allocations.some(a => String(a.componentId) === String(component._id))) errors.push("Allocation already exists; use audited adjustments instead of import overwrite");
        if (values.openingUsed > 0) warnings.push("Opening usage must be verified as outside the imported monthly history");
        if (values.unitPriceSen === null) warnings.push("Unknown price remains null; financial reports will be incomplete");
        if (!values.openingUsed && values.openingValueSen !== null && values.openingValueSen !== 0) errors.push("An opening value requires opening usage");
        if (raw.sourceBalance !== null || raw.sourceClaimable !== null) warnings.push("Source Balance/Claimable retained separately; their meaning is not assumed to determine opening usage");
        if ([raw.group1, raw.group2, raw.berModel].some(v => v !== null)) warnings.push("Raw GROUP/BER references retained without special pricing or quota rules");
      }
      rows.push({ row: n, sheet: sheet.name, raw, values, errors, warnings });
    });
  }
  assert(rows.length > 0 && rows.length <= 10000, 400, "ROW_LIMIT", "Import between 1 and 10,000 master rows");
  return mongoose.connection.transaction(async session => { await guardContract(contractId, session); const batch = await ImportBatch.findOneAndUpdate({ contractId, sourceHash, mappingHash, status: "PREVIEW" }, { $set: { rows, mapping: { mode: "masters", columns: mapping }, reconciliation: rows.map(r => ({ row: r.row, sheet: r.sheet, errors: r.errors, warnings: r.warnings })), actorId: actor.actorId }, $inc: { version: 1 } }, { upsert: true, returnDocument: "after", session }); await audit(session, actor, "imports", String(batch._id), "PREVIEW", null, { mode: "masters", rows: rows.length, sourceHash }, "Master data reconciliation"); return batch; });
}
export async function commitMasterRows(batch: { contractId: mongoose.Types.ObjectId; rows: unknown[] }, actor: Actor, session: ClientSession) {
  const contract = await guardContract(String(batch.contractId), session);
  const { Closure } = await import("@/models");
  assert(!await Closure.exists({ contractId: batch.contractId, status: "FINALIZED" }).session(session), 409, "MONTH_LOCKED", "Reopen finalized months before adding contract allocations");
  for (const source of batch.rows as MasterRow[]) {
    const value = masterRowSchema.parse(source.values);
    let category = await Category.findOne({ code: value.categoryCode }).session(session);
    if (!category) { category = (await Category.create([{ code: value.categoryCode, name: value.categoryName }], { session }))[0]; await audit(session, actor, "categories", String(category._id), "IMPORT_CREATE", null, category.toObject(), "Verified workbook mapping"); }
    assert(category.name === value.categoryName && category.isActive, 409, "MASTER_CHANGED", "Category changed since preview");
    let component = await Component.findOne({ code: value.componentCode }).session(session);
    if (!component) { component = (await Component.create([{ code: value.componentCode, name: value.componentName, categoryId: category._id, unit: value.unit, defaultPriceSen: value.unitPriceSen }], { session }))[0]; await audit(session, actor, "components", String(component._id), "IMPORT_CREATE", null, component.toObject(), "Verified workbook mapping"); }
    assert(component.name === value.componentName && component.unit === value.unit && component.isActive && String(component.categoryId) === String(category._id), 409, "MASTER_CHANGED", "Component changed since preview");
    assert(!await Allocation.exists({ contractId: batch.contractId, componentId: component._id }).session(session), 409, "ALLOCATION_EXISTS", "An allocation was created after preview; import cannot overwrite it");
    const allocation = (await Allocation.create([{ contractId: batch.contractId, componentId: component._id, yearlyQuantity: value.yearlyQuantity, openingUsed: value.openingUsed, openingVerified: value.openingUsed > 0, openingValueSen: value.openingValueSen, sourceSnapshot: { sheet: source.sheet, row: source.row, raw: source.raw } }], { session }))[0];
    const price = (await Price.create([{ allocationId: allocation._id, effectiveMonth: contract.startDate.slice(0, 7), unitPriceSen: value.unitPriceSen, reason: "Verified master workbook import", actorId: actor.actorId }], { session }))[0];
    await audit(session, actor, "allocations", String(allocation._id), "IMPORT_CREATE", null, allocation.toObject(), "Opening balances explicitly confirmed outside monthly history");
    await audit(session, actor, "prices", String(price._id), "IMPORT_CREATE", null, price.toObject(), "Verified workbook pricing");
  }
}

