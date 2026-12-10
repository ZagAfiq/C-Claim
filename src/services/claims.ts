import mongoose, { ClientSession } from "mongoose";
import { z } from "zod";
import { Allocation, Adjustment, Price, Component, Claim, BerModel } from "@/models";
import { bulkSchema, id, qty, text } from "@/lib/validation";
import { assert } from "@/lib/http";
import { quantity, sum, money } from "@/lib/calculations";
import { Actor, audit, guardContract, guardMonth } from "./common";
export async function saveBulkInTransaction(value: z.infer<typeof bulkSchema>, actor: Actor, session: ClientSession) {
  const contract = await guardContract(value.contractId, session, value.month);
  await guardMonth(value.contractId, value.month, session);
  const results = [];
  for (const [index, item] of value.items.entries()) {
    const component = await Component.findById(item.componentId).session(session);
    assert(component, 422, "INACTIVE_COMPONENT", `Row ${index + 1}: component is missing`);
    const allocation = await Allocation.findOne({ contractId: value.contractId, componentId: item.componentId }).session(session);
    assert(allocation, 422, "UNALLOCATED", `Row ${index + 1}: allocate this component first`);
    if (item.berModelId) assert(await BerModel.exists({ _id: item.berModelId, categoryId: component.categoryId, isActive: true }).session(session), 422, "BER_MODEL", `Row ${index + 1}: BER model does not match the category`);
    const before = await Claim.findOne({ contractId: value.contractId, componentId: item.componentId, month: value.month }).session(session);
    assert(component.isActive || before, 422, "INACTIVE_COMPONENT", `Row ${index + 1}: inactive components cannot receive new summaries`);
    assert((before?.version ?? 0) === item.expectedVersion, 409, "VERSION_CONFLICT", `Row ${index + 1}: another user changed this record; refresh first`);
    assert(item.status !== "CANCELLED" || (before && item.remarks.trim()), 422, "CANCELLATION_REASON", "Cancellation requires an existing record and a reason");
    const adjustments = await Adjustment.find({ allocationId: allocation._id }).session(session).lean();
    const allClaims = await Claim.find({ contractId: value.contractId, componentId: item.componentId, status: "SAVED", month: { $ne: value.month } }).session(session).lean();
    const quantities = { replacement: item.replacement, dummy: item.dummy, ber: item.ber };
    const total = quantity(quantities);
    const effectiveQuota = sum([allocation.yearlyQuantity, ...adjustments.map(a => a.deltaQty)]);
    const used = sum([allocation.openingUsed, ...allClaims.map(c => quantity(c.quantities!)), item.status === "SAVED" ? total : 0]);
    const asOfQuota = sum([allocation.yearlyQuantity, ...adjustments.filter(a => a.effectiveMonth <= value.month).map(a => a.deltaQty)]);
    const asOfUsed = sum([allocation.openingUsed, ...allClaims.filter(c => c.month <= value.month).map(c => quantity(c.quantities!)), item.status === "SAVED" ? total : 0]);
    if (item.status === "SAVED" && (used > effectiveQuota || asOfUsed > asOfQuota)) assert(item.remarks.trim(), 422, "OVER_QUOTA_REASON", `Row ${index + 1}: over-quota usage requires a reason`);
    const price = await Price.findOne({ allocationId: allocation._id, effectiveMonth: { $lte: value.month } }).sort({ effectiveMonth: -1 }).session(session);
    const unitPriceSnapshotSen = before ? before.unitPriceSnapshotSen ?? null : price?.unitPriceSen ?? null;
    const recordedValueSen = money(total, unitPriceSnapshotSen);
    const data = { quantities, unitPriceSnapshotSen, policyVersion: before?.policyVersion ?? contract.policyVersion, status: item.status, remarks: item.remarks, berModelId: item.berModelId, updatedBy: actor.actorId };
    const after = before ? await Claim.findOneAndUpdate({ _id: before._id, version: item.expectedVersion }, { $set: data, $inc: { version: 1 } }, { returnDocument: "after", session, runValidators: true }) : (await Claim.create([{ ...data, contractId: value.contractId, componentId: item.componentId, month: value.month, createdBy: actor.actorId }], { session }))[0];
    assert(after, 409, "VERSION_CONFLICT", "Record changed");
    await audit(session, actor, "claims", String(after._id), item.status === "CANCELLED" ? "CANCEL" : before ? "REVISE" : "CREATE", before?.toObject() ?? null, after.toObject(), item.remarks);
    const monthlyQuota = allocation.monthlyQuotas.find(q => q.month === value.month)?.quantity ?? null;
    results.push({ ...after.toObject(), calculated: { total, recordedValueSen, remainingQuota: effectiveQuota - used, remainingAsOfMonth: asOfQuota - asOfUsed, monthlyBalance: monthlyQuota === null ? null : monthlyQuota - total }, warnings: [used > effectiveQuota || asOfUsed > asOfQuota ? "OVER_QUOTA" : null, unitPriceSnapshotSen === null ? "MISSING_PRICE" : null, monthlyQuota !== null && total > monthlyQuota ? "MONTHLY_REFERENCE_EXCEEDED" : null].filter(Boolean) });
  }
  return results;
}
export async function saveBulk(input: unknown, actor: Actor) { const value = bulkSchema.parse(input); return mongoose.connection.transaction(session => saveBulkInTransaction(value, actor, session)); }
export async function resolveUnknownPrice(claimId: string, input: unknown, actor: Actor) {
  id.parse(claimId);
  const value = z.object({ expectedVersion: qty, reason: text }).parse(input);
  return mongoose.connection.transaction(async session => {
    const claim = await Claim.findById(claimId).session(session);
    assert(claim, 404, "NOT_FOUND", "Claim not found");
    await guardContract(String(claim.contractId), session, claim.month); await guardMonth(String(claim.contractId), claim.month, session);
    assert(claim.version === value.expectedVersion, 409, "VERSION_CONFLICT", "Claim changed; refresh first");
    assert(claim.unitPriceSnapshotSen == null, 422, "PRICE_ALREADY_KNOWN", "Known historical prices cannot be replaced");
    const allocation = await Allocation.findOne({ contractId: claim.contractId, componentId: claim.componentId }).session(session);
    const price = await Price.findOne({ allocationId: allocation?._id, effectiveMonth: { $lte: claim.month } }).sort({ effectiveMonth: -1 }).session(session);
    assert(price?.unitPriceSen != null, 422, "MISSING_PRICE", "Set a verified effective contract price in Allocations first");
    money(quantity(claim.quantities!), price.unitPriceSen);
    const before = claim.toObject(); claim.unitPriceSnapshotSen = price.unitPriceSen; claim.version++; claim.updatedBy = new mongoose.Types.ObjectId(actor.actorId);
    await claim.save({ session }); await audit(session, actor, "claims", claimId, "RESOLVE_UNKNOWN_PRICE", before, claim.toObject(), value.reason); return claim;
  });
}

