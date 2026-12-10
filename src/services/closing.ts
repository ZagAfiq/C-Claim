import mongoose from "mongoose";
import { z } from "zod";
import { Closure, Claim, Allocation, Component } from "@/models";
import { id, monthKey, text } from "@/lib/validation";
import { assert } from "@/lib/http";
import { Actor, audit, guardContract } from "./common";
import { report } from "./reporting";
export async function closeMonth(input: unknown, actor: Actor, reopen: boolean) {
  const value = z.object({ contractId: id, month: monthKey, reason: text }).parse(input);
  return mongoose.connection.transaction(async session => {
    await guardContract(value.contractId, session, value.month);
    const closure = await Closure.findOneAndUpdate({ contractId: value.contractId, month: value.month }, { $inc: { guard: 1 } }, { session, upsert: true, returnDocument: "after" });
    assert(closure.status === (reopen ? "FINALIZED" : "OPEN"), 409, "CLOSURE_STATE", "Month state changed; refresh before continuing");
    const before = closure.toObject();
    if (!reopen) {
      const activeComponents = await Component.find({ isActive: true }).select("_id").session(session).lean();
      const allocations = await Allocation.find({ contractId: value.contractId, componentId: { $in: activeComponents.map(c => c._id) } }).session(session).lean();
      assert(allocations.length, 422, "EMPTY_MONTH", "No allocations exist for this contract");
      const claims = await Claim.find({ contractId: value.contractId, month: value.month, status: "SAVED" }).session(session).lean();
      assert(allocations.every(a => claims.some(c => String(c.componentId) === String(a.componentId))), 422, "INCOMPLETE_MONTH", "Record each allocated item, including explicit zero-use rows, before finalizing");
      assert(claims.every(c => c.unitPriceSnapshotSen !== null), 422, "MISSING_PRICE", "Resolve missing snapshot prices before finalizing");
      const snapshot = await report({ contractId: value.contractId, from: value.month, to: value.month }, session);
      closure.revision++;
      closure.snapshots.push({ revision: closure.revision, generatedAt: new Date(), report: snapshot });
      closure.closedBy = new mongoose.Types.ObjectId(actor.actorId);
      closure.closedAt = new Date();
    }
    closure.status = reopen ? "OPEN" : "FINALIZED";
    await closure.save({ session });
    await audit(session, actor, "months", String(closure._id), reopen ? "REOPEN" : "FINALIZE", before, closure.toObject(), value.reason);
    return closure;
  });
}

