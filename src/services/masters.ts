import mongoose, { Model } from "mongoose";
import { hash } from "bcryptjs";
import { Category, Component, Contract, BerModel, User, Claim, Allocation, Closure, Setting } from "@/models";
import { masterSchemas, id } from "@/lib/validation";
import { assert } from "@/lib/http";
import { Actor, audit } from "./common";
import { months } from "@/lib/calculations";
export type MasterKind = keyof typeof masterSchemas;
const masterModels = { categories: Category, components: Component, contracts: Contract, "ber-models": BerModel, users: User };
type MasterRecord = { _id: mongoose.Types.ObjectId; version: number; [key: string]: unknown };
export function masterModel(kind: MasterKind) { return masterModels[kind] as unknown as Model<MasterRecord>; }
export async function saveMaster(kind: MasterKind, input: Record<string, unknown>, actor: Actor, entityId?: string) {
  const { expectedVersion, reason, ...fields } = input;
  const parsed = masterSchemas[kind].parse(fields);
  const data: Record<string, unknown> = { ...parsed };
  if (entityId) { id.parse(entityId); assert(Number.isSafeInteger(expectedVersion), 400, "VERSION_REQUIRED", "Expected version is required"); assert(typeof reason === "string" && reason.trim(), 400, "REASON_REQUIRED", "A reason is required for changes"); }
  if (kind === "users") {
    if (!entityId) assert(typeof data.password === "string", 400, "PASSWORD_REQUIRED", "Password is required");
    if (typeof data.password === "string") data.passwordHash = await hash(data.password, 12);
    delete data.password;
    assert(entityId !== actor.actorId || (data.isActive === true && data.role === "Admin"), 422, "SELF_LOCKOUT", "You cannot remove your own administrator access");
  }
  return mongoose.connection.transaction(async session => {
    const model = masterModel(kind);
    const before = entityId ? await model.findById(entityId).session(session).lean() : null;
    if (entityId) assert(before && before.version === expectedVersion, 409, "VERSION_CONFLICT", "Record changed. Refresh before editing.");
    if (data.categoryId) assert(await Category.exists({ _id: data.categoryId, isActive: true }).session(session), 422, "INVALID_CATEGORY", "Choose an active category");
    if (kind === "contracts") {
      if (!before) { const setting = await Setting.findOne({ key: "general" }).session(session); data.currency = setting?.value?.currency ?? "MYR"; }
      if (before?.status === "CLOSED") assert(data.status === "ACTIVE" && data.startDate === before.startDate && data.endDate === before.endDate && data.code === before.code && data.name === before.name, 409, "CLOSED_CONTRACT", "Reopen the contract before editing its details");
      if (entityId) {
        const validMonths = months(String(data.startDate).slice(0, 7), String(data.endDate).slice(0, 7));
        assert(!await Claim.exists({ contractId: entityId, month: { $nin: validMonths } }).session(session) && !await Closure.exists({ contractId: entityId, month: { $nin: validMonths } }).session(session), 422, "HISTORY_OUTSIDE_PERIOD", "The period cannot exclude existing history");
        if (data.startDate !== before?.startDate || data.endDate !== before?.endDate) assert(!await Allocation.exists({ contractId: entityId }).session(session), 422, "ALLOCATED_PERIOD", "Contract dates cannot change after allocations exist");
      }
    }
    const after = entityId ? await model.findOneAndUpdate({ _id: entityId, version: expectedVersion }, { $set: data, $inc: { version: 1 } }, { session, returnDocument: "after", runValidators: true }).lean() : (await model.create([data], { session }))[0].toObject();
    assert(after, 409, "VERSION_CONFLICT", "Record changed. Refresh before editing.");
    const redact = (value: unknown) => { if (!value || typeof value !== "object") return value; const safe = { ...value } as Record<string, unknown>; delete safe.passwordHash; delete safe.password; return safe; };
    await audit(session, actor, kind, String(after._id), entityId ? "UPDATE" : "CREATE", redact(before), redact(after), String(reason ?? ""));
    return redact(after);
  });
}

