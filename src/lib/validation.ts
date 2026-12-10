import { z } from "zod";
export const id = z.string().regex(/^[a-f\d]{24}$/i, "Invalid identifier");
export const qty = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const monthKey = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM");
export const text = z.string().trim().min(1).max(200);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v, "Invalid date");
export const masterSchemas = {
  categories: z.object({ code: text, name: text, isActive: z.boolean().default(true) }).strict(),
  components: z.object({ code: text, name: text, categoryId: id, unit: text, defaultPriceSen: qty.nullable(), isActive: z.boolean().default(true) }).strict(),
  contracts: z.object({ code: text, name: text, startDate: date, endDate: date, status: z.enum(["ACTIVE", "CLOSED"]).default("ACTIVE") }).strict().refine(v => v.startDate <= v.endDate, { path: ["endDate"], message: "End must follow start" }),
  "ber-models": z.object({ categoryId: id, modelName: text, sourceReference: z.string().max(2000).default(""), isActive: z.boolean().default(true) }).strict(),
  users: z.object({ name: text, email: z.string().email().transform(v => v.toLowerCase()), role: z.enum(["Admin", "Staff"]), isActive: z.boolean(), password: z.string().min(9).max(72).optional() }).strict(),
};
export const claimItem = z.object({ componentId: id, expectedVersion: qty, replacement: qty, dummy: qty, ber: qty, remarks: z.string().max(2000).default(""), berModelId: id.nullable().default(null), status: z.enum(["SAVED", "CANCELLED"]).default("SAVED") }).strict();
export const bulkSchema = z.object({ contractId: id, month: monthKey, items: z.array(claimItem).min(1).max(1000) }).strict().superRefine((v, ctx) => {
  const seen = new Set<string>();
  v.items.forEach((item, i) => { if (seen.has(item.componentId)) ctx.addIssue({ code: "custom", path: ["items", i, "componentId"], message: "Duplicate component" }); seen.add(item.componentId); });
});
export const allocationInput = z.object({ contractId: id, componentId: id, yearlyQuantity: qty, openingUsed: qty.default(0), openingValueSen: qty.nullable().default(null), openingVerified: z.boolean().default(false), monthlyQuotas: z.array(z.object({ month: monthKey, quantity: qty })).default([]), unitPriceSen: qty.nullable(), effectiveMonth: monthKey, reason: text, expectedVersion: qty }).strict();
