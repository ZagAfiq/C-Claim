import { ClientSession } from "mongoose";
import { Audit, Contract, Closure } from "@/models";
import { assert } from "@/lib/http";
import { months } from "@/lib/calculations";
export type Actor = { actorId: string; requestId: string };
export async function audit(session: ClientSession, actor: Actor, entityType: string, entityId: string, action: string, before: unknown, after: unknown, reason = "") {
  await Audit.create([{ ...actor, entityType, entityId, action, before, after, reason }], { session });
}
export async function guardContract(contractId: string, session: ClientSession, month?: string) {
  const contract = await Contract.findOneAndUpdate({ _id: contractId, status: "ACTIVE" }, { $inc: { writeGuard: 1 } }, { session, returnDocument: "after" });
  assert(contract, 409, "CLOSED_CONTRACT", "Contract is closed or unavailable");
  if (month) assert(months(contract.startDate.slice(0, 7), contract.endDate.slice(0, 7)).includes(month), 422, "INVALID_MONTH", "Month is outside the contract period");
  return contract;
}
export async function guardMonth(contractId: string, month: string, session: ClientSession) {
  const closure = await Closure.findOneAndUpdate({ contractId, month }, { $inc: { guard: 1 }, $setOnInsert: { status: "OPEN", revision: 0 } }, { session, upsert: true, returnDocument: "after" });
  assert(closure.status === "OPEN", 409, "MONTH_LOCKED", "This month is finalized. An administrator must reopen it first.");
  return closure;
}

