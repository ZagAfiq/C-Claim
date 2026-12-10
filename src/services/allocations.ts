import mongoose from "mongoose";
import { Allocation, Adjustment, Price, Component, Closure, Claim } from "@/models";
import { allocationInput } from "@/lib/validation";
import { assert } from "@/lib/http";
import { months, sum, integer } from "@/lib/calculations";
import { Actor, audit, guardContract } from "./common";
export async function saveAllocation(input: unknown, actor: Actor) {
  const value = allocationInput.parse(input);
  return mongoose.connection.transaction(async session => {
    const contract = await guardContract(value.contractId, session, value.effectiveMonth);
    const validMonths = months(contract.startDate.slice(0, 7), contract.endDate.slice(0, 7));
    assert(new Set(value.monthlyQuotas.map(q => q.month)).size === value.monthlyQuotas.length && value.monthlyQuotas.every(q => validMonths.includes(q.month)), 422, "INVALID_MONTH", "Monthly quotas must have unique months inside the contract");
    assert(await Component.exists({ _id: value.componentId, isActive: true }).session(session), 422, "INACTIVE_COMPONENT", "Choose an active component");
    assert(value.openingUsed === 0 || value.openingVerified, 422, "OPENING_UNVERIFIED", "Opening usage must be reconciled and confirmed as outside monthly history");
    assert(value.openingUsed > 0 || value.openingValueSen === null || value.openingValueSen === 0, 422, "INVALID_OPENING", "An opening value requires opening usage");
    const before = await Allocation.findOne({ contractId: value.contractId, componentId: value.componentId }).session(session);
    assert((before?.version ?? 0) === value.expectedVersion, 409, "VERSION_CONFLICT", "Allocation changed. Refresh before editing.");
    if (!before) {
      assert(value.effectiveMonth === validMonths[0], 422, "INITIAL_PRICE_MONTH", "The initial allocation price starts in the first contract month");
      assert(!await Closure.exists({ contractId: value.contractId, status: "FINALIZED" }).session(session), 409, "MONTH_LOCKED", "Reopen finalized months before adding allocations");
      const allocation = (await Allocation.create([{ contractId: value.contractId, componentId: value.componentId, yearlyQuantity: value.yearlyQuantity, openingUsed: value.openingUsed, openingValueSen: value.openingValueSen, openingVerified: value.openingVerified, monthlyQuotas: value.monthlyQuotas }], { session }))[0];
      await Price.create([{ allocationId: allocation._id, effectiveMonth: value.effectiveMonth, unitPriceSen: value.unitPriceSen, reason: value.reason, actorId: actor.actorId }], { session });
      await audit(session, actor, "allocations", String(allocation._id), "CREATE", null, allocation.toObject(), value.reason);
      return allocation;
    }
    assert(before.openingUsed === value.openingUsed && before.openingValueSen === value.openingValueSen, 422, "OPENING_IMMUTABLE", "Opening balances cannot be changed through quota adjustments");
    assert(!await Closure.exists({ contractId: value.contractId, month: { $gte: value.effectiveMonth }, status: "FINALIZED" }).session(session), 409, "MONTH_LOCKED", "Reopen affected finalized months before adjustments");
    const adjustments = await Adjustment.find({ allocationId: before._id }).session(session).lean();
    const current = sum([before.yearlyQuantity, ...adjustments.filter(a => a.effectiveMonth <= value.effectiveMonth).map(a => a.deltaQty)]);
    const deltaQty = value.yearlyQuantity - current;
    for (const m of validMonths.filter(m => m >= value.effectiveMonth)) integer(sum([before.yearlyQuantity, deltaQty, ...adjustments.filter(a => a.effectiveMonth <= m).map(a => a.deltaQty)]), "Effective quota");
    const old = before.toObject();
    if (deltaQty) await Adjustment.create([{ allocationId: before._id, deltaQty, effectiveMonth: value.effectiveMonth, reason: value.reason, actorId: actor.actorId }], { session });
    const oldPrice = await Price.findOne({ allocationId: before._id, effectiveMonth: value.effectiveMonth }).session(session).lean();
    const newPrice = await Price.findOneAndUpdate({ allocationId: before._id, effectiveMonth: value.effectiveMonth }, { $set: { unitPriceSen: value.unitPriceSen, reason: value.reason, actorId: actor.actorId }, $inc: { version: 1 } }, { session, upsert: true, returnDocument: "after" });
    await audit(session, actor, "prices", String(newPrice._id), "PRICE_VERSION", oldPrice, newPrice.toObject(), value.reason);
    // Existing monthly claims retain their original price snapshots, including reopened months.
    if (JSON.stringify(before.monthlyQuotas.map(q => ({ month: q.month, quantity: q.quantity }))) !== JSON.stringify(value.monthlyQuotas)) assert(!await Closure.exists({ contractId: value.contractId, status: "FINALIZED" }).session(session), 409, "MONTH_LOCKED", "Reopen finalized months before changing monthly references");
    before.set("monthlyQuotas", value.monthlyQuotas);
    before.version++;
    await before.save({ session });
    await audit(session, actor, "allocations", String(before._id), "ADJUST", old, { ...before.toObject(), deltaQty, effectiveMonth: value.effectiveMonth }, value.reason);
    return before;
  });
}
export async function allocationHistory(allocationId: string) {
  return { adjustments: await Adjustment.find({ allocationId }).sort({ effectiveMonth: 1 }).lean(), prices: await Price.find({ allocationId }).sort({ effectiveMonth: 1 }).lean(), claims: await Claim.countDocuments({ componentId: (await Allocation.findById(allocationId))?.componentId }) };
}

