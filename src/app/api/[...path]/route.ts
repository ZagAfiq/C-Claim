import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { z } from "zod";
import { connectDB } from "@/lib/db";
import { requireUser, login, logout } from "@/lib/auth";
import { assert, errorResponse, sameOrigin, readJson } from "@/lib/http";
import { id, masterSchemas, qty } from "@/lib/validation";
import { Allocation, Audit, Claim, Closure, ImportBatch, Setting } from "@/models";
import { masterModel, MasterKind, saveMaster } from "@/services/masters";
import { saveAllocation, allocationHistory } from "@/services/allocations";
import { saveBulk, resolveUnknownPrice } from "@/services/claims";
import { report } from "@/services/reporting";
import { closeMonth } from "@/services/closing";
import { exportReport } from "@/services/exports";
import { commitImport, previewImport } from "@/services/imports";
import { audit } from "@/services/common";
import { previewMasterImport } from "@/services/master-import";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ path: string[] }> };
async function handle(request: Request, context: Context) {
  const requestId = randomUUID();
  try {
    const { path } = await context.params; const resource = path[0], action = path[1];
    const method = request.method; const query = Object.fromEntries(new URL(request.url).searchParams);
    if (method !== "GET") sameOrigin(request);
    if (resource === "auth" && action === "login" && method === "POST") { const input = z.object({ email: z.string().email(), password: z.string().min(1).max(72) }).parse(await readJson(request)); await login(input.email, input.password); return Response.json({ ok: true, requestId }); }
    if (resource === "auth" && action === "logout" && method === "POST") { await logout(); return Response.json({ ok: true, requestId }); }
    const adminResource = ["users", "audit-logs", "settings", "imports"].includes(resource) || resource === "claims" && path[2] === "resolve-price";
    const user = await requireUser(adminResource || (method !== "GET" && resource !== "claims") ? ["Admin"] : method !== "GET" ? ["Admin", "Staff"] : undefined);
    await connectDB();
    const actor = { actorId: String(user._id), requestId };
    let data: unknown;
    if (resource === "auth" && action === "me" && method === "GET") data = user;
    else if (resource in masterSchemas) {
      const kind = resource as MasterKind;
      if (method === "GET") data = action ? await masterModel(kind).findById(id.parse(action)).lean() : await masterModel(kind).find().sort({ name: 1 }).lean();
      else if (method === "POST" && !action || method === "PATCH" && action) data = await saveMaster(kind, await readJson(request), actor, action);
      else assert(false, 405, "METHOD_NOT_ALLOWED", "Method not allowed");
    } else if (resource === "allocations") {
      if (method === "GET") data = action ? await allocationHistory(id.parse(action)) : await Allocation.find({ contractId: id.parse(query.contractId) }).lean();
      else if (method === "PUT") data = await saveAllocation(await readJson(request), actor);
      else assert(false, 405, "METHOD_NOT_ALLOWED", "Method not allowed");
    } else if (resource === "claims" && path[2] === "resolve-price" && method === "POST") data = await resolveUnknownPrice(action, await readJson(request), actor);
    else if (resource === "claims" && action === "bulk" && method === "PUT") data = await saveBulk(await readJson(request), actor);
    else if (resource === "reports" && action === "archive" && method === "GET") {
      const closure = await Closure.findOne({ contractId: id.parse(query.contractId), month: query.month }).lean();
      const revision = z.coerce.number().int().min(1).parse(query.revision);
      const snapshot = closure?.snapshots.find(s => s.revision === revision); assert(snapshot?.report, 404, "NOT_FOUND", "Archived report revision not found");
      const output = await exportReport(snapshot.report, z.enum(["xlsx", "csv", "pdf"]).parse(query.format));
      return new Response(output.bytes as BodyInit, { headers: { "Content-Type": output.type, "Content-Disposition": `attachment; filename="cclaim-${query.month}-v${revision}.${output.extension}"`, "Cache-Control": "no-store" } });
    }
    else if (["dashboard", "quotas", "forecast", "reports"].includes(resource) || resource === "claims" && ["matrix", undefined].includes(action)) {
      assert(method === "GET", 405, "METHOD_NOT_ALLOWED", "Method not allowed");
      const result = await report(query);
      if (resource === "reports" && action === "export") {
        const format = z.enum(["xlsx", "csv", "pdf"]).parse(query.format);
        const output = await exportReport(result, format);
        return new Response(output.bytes as BodyInit, { headers: { "Content-Type": output.type, "Content-Disposition": `attachment; filename="cclaim-report.${output.extension}"`, "Cache-Control": "no-store", "X-Request-Id": requestId } });
      }
      data = result;
    } else if (resource === "claims" && action === "history" && method === "GET") {
      const page = z.coerce.number().int().min(1).default(1).parse(query.page); const filter = { contractId: id.parse(query.contractId), ...(query.componentId ? { componentId: id.parse(query.componentId) } : {}) };
      data = { rows: await Claim.find(filter).sort({ month: -1, updatedAt: -1 }).skip((page - 1) * 50).limit(50).lean(), total: await Claim.countDocuments(filter), page };
    } else if (resource === "claims" && action === "revisions" && method === "GET") {
      const claim = await Claim.findById(id.parse(query.claimId)); assert(claim && String(claim.contractId) === id.parse(query.contractId), 404, "NOT_FOUND", "Claim not found in this contract");
      data = await Audit.find({ entityType: "claims", entityId: query.claimId }).sort({ createdAt: -1 }).lean();
    } else if (resource === "months" && method === "POST" && ["close", "reopen"].includes(action)) data = await closeMonth(await readJson(request), actor, action === "reopen");
    else if (resource === "months" && action === "snapshots" && method === "GET") data = await Closure.find({ contractId: id.parse(query.contractId) }).select("month revision status snapshots").lean();
    else if (resource === "imports" && method === "POST" && action === "preview") {
      assert(Number(request.headers.get("content-length") ?? 0) <= 11 * 1024 * 1024, 413, "FILE_TOO_LARGE", "Maximum upload is 10 MB");
      const form = await request.formData(); const file = form.get("file");
      assert(file instanceof File && file.name.toLowerCase().endsWith(".xlsx") && file.size <= 10 * 1024 * 1024, 400, "INVALID_FILE", "Choose an .xlsx file up to 10 MB");
      const preview = form.get("mode") === "masters" ? previewMasterImport : previewImport;
      data = await preview(Buffer.from(await file.arrayBuffer()), String(form.get("contractId")), JSON.parse(String(form.get("mapping"))), actor);
    } else if (resource === "imports" && method === "POST" && path[2] === "commit") {
      const input = z.object({ expectedVersion: qty, confirmed: z.boolean() }).parse(await readJson(request)); data = await commitImport(action, input.expectedVersion, input.confirmed, actor);
    } else if (resource === "imports" && method === "GET") data = await ImportBatch.find({ contractId: id.parse(query.contractId) }).sort({ createdAt: -1 }).limit(25).lean();
    else if (resource === "audit-logs" && method === "GET") {
      const page = z.coerce.number().int().min(1).default(1).parse(query.page);
      const filter = query.entityType ? { entityType: query.entityType } : {};
      data = { rows: await Audit.find(filter).sort({ createdAt: -1 }).skip((page - 1) * 50).limit(50).lean(), page, total: await Audit.countDocuments(filter) };
    } else if (resource === "settings") {
      if (method === "GET") data = await Setting.findOne({ key: "general" }).lean();
      else if (method === "PUT") {
        const input = z.object({ threshold: z.number().min(1).max(99), currency: z.string().regex(/^[A-Z]{3}$/).refine(value => { try { new Intl.NumberFormat("en", { style: "currency", currency: value }); return true; } catch { return false; } }), expectedVersion: qty, reason: z.string().trim().min(1).max(2000) }).parse(await readJson(request));
        data = await mongoose.connection.transaction(async session => { const before = await Setting.findOne({ key: "general" }).session(session); assert((before?.version ?? 0) === input.expectedVersion, 409, "VERSION_CONFLICT", "Settings changed; refresh first"); const after = await Setting.findOneAndUpdate({ key: "general" }, { $set: { value: { threshold: input.threshold, currency: input.currency, policy: "MONITORING_UNCONFIRMED" } }, $inc: { version: 1 } }, { session, upsert: true, returnDocument: "after" }); await audit(session, actor, "settings", String(after._id), "UPDATE", before?.toObject(), after.toObject(), input.reason); return after; });
      } else assert(false, 405, "METHOD_NOT_ALLOWED", "Method not allowed");
    } else assert(false, 404, "NOT_FOUND", "Endpoint not found");
    return Response.json({ data, requestId }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return errorResponse(error, requestId); }
}
export { handle as GET, handle as POST, handle as PUT, handle as PATCH };


