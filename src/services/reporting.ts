import { ClientSession } from "mongoose";
import { z } from "zod";
import { Allocation, Adjustment, Category, Claim, Closure, Component, Contract, Price, Setting } from "@/models";
import { calculate, forecast, months, quantity, sum, money, Quantities } from "@/lib/calculations";
import { assert } from "@/lib/http";
import { id, monthKey } from "@/lib/validation";
export const reportFilter = z.object({ contractId: id, categoryId: id.optional(), componentId: id.optional(), from: monthKey.optional(), to: monthKey.optional(), type: z.enum(["all", "replacement", "dummy", "ber"]).default("all"), finalized: z.enum(["true", "false"]).default("false"), quotaStatus: z.enum(["UNALLOCATED", "AVAILABLE", "LOW_BALANCE", "FULLY_USED", "OVER_QUOTA"]).optional(), minBalance: z.coerce.number().int().optional(), maxBalance: z.coerce.number().int().optional() });
export async function report(raw: unknown, session?: ClientSession) {
  const filter = reportFilter.parse(raw);
  const contract = await Contract.findById(filter.contractId).session(session ?? null).lean();
  assert(contract, 404, "NOT_FOUND", "Contract not found");
  const allMonths = months(contract.startDate.slice(0, 7), contract.endDate.slice(0, 7));
  const from = filter.from ?? allMonths[0], to = filter.to ?? allMonths.at(-1)!;
  assert(from <= to && allMonths.includes(from) && allMonths.includes(to), 400, "INVALID_PERIOD", "Choose a period within the contract");
  const selectedMonths = allMonths.filter(m => m >= from && m <= to);
  const components = await Component.find({ ...(filter.categoryId ? { categoryId: filter.categoryId } : {}), ...(filter.componentId ? { _id: filter.componentId } : {}) }).sort({ code: 1 }).session(session ?? null).lean();
  const categories = await Category.find().session(session ?? null).lean();
  const allocations = await Allocation.find({ contractId: filter.contractId }).session(session ?? null).lean();
  const adjustments = await Adjustment.find({ allocationId: { $in: allocations.map(a => a._id) } }).session(session ?? null).lean();
  const prices = await Price.find({ allocationId: { $in: allocations.map(a => a._id) } }).sort({ effectiveMonth: 1 }).session(session ?? null).lean();
  const claims = await Claim.find({ contractId: filter.contractId }).session(session ?? null).lean();
  const closures = await Closure.find({ contractId: filter.contractId }).select("-snapshots").session(session ?? null).lean();
  const settings = await Setting.findOne({ key: "general" }).session(session ?? null).lean();
  const threshold = Number(settings?.value?.threshold ?? 80);
  const finalized = closures.filter(c => c.status === "FINALIZED").map(c => c.month);
  const selectedQuantity = (q: Quantities) => filter.type === "all" ? quantity(q) : q[filter.type];
  const rows = components.map(component => {
    const allocation = allocations.find(a => String(a.componentId) === String(component._id));
    const itemAdjustments = adjustments.filter(a => String(a.allocationId) === String(allocation?._id));
    const itemPrices = prices.filter(p => String(p.allocationId) === String(allocation?._id));
    const itemClaims = claims.filter(c => String(c.componentId) === String(component._id));
    const active = itemClaims.filter(c => c.status === "SAVED" && (filter.finalized !== "true" || finalized.includes(c.month)));
    const quota = allocation ? sum([allocation.yearlyQuantity, ...itemAdjustments.map(a => a.deltaQty)]) : null;
    const totals = calculate({ quota, openingUsed: allocation?.openingUsed, openingValueSen: allocation?.openingValueSen, threshold, claims: active.map(c => ({ ...c, unitPriceSnapshotSen: c.unitPriceSnapshotSen ?? null, quantities: c.quantities! })) });
    const cells = selectedMonths.map(month => {
      const claim = itemClaims.find(c => c.month === month);
      const included = claim?.status === "SAVED" && (filter.finalized !== "true" || finalized.includes(month));
      const recorded = included ? selectedQuantity(claim.quantities!) : null;
      const price = claim ? claim.unitPriceSnapshotSen ?? null : itemPrices.filter(p => p.effectiveMonth <= month).at(-1)?.unitPriceSen ?? null;
      const asOfQuota = allocation ? sum([allocation.yearlyQuantity, ...itemAdjustments.filter(a => a.effectiveMonth <= month).map(a => a.deltaQty)]) : null;
      const previousUsed = sum([allocation?.openingUsed ?? 0, ...active.filter(c => c.month < month).map(c => quantity(c.quantities!))]);
      return { month, quantity: recorded, valueSen: recorded === null ? null : money(recorded, price), unitPriceSen: price, claim: claim ?? null, monthlyQuota: allocation?.monthlyQuotas.find(q => q.month === month)?.quantity ?? null, previousUsed, quotaAsOfMonth: asOfQuota, remainingAsOfMonth: asOfQuota === null ? null : asOfQuota - previousUsed - (included ? quantity(claim.quantities!) : 0) };
    });
    const periodQty = sum(cells.map(c => c.quantity ?? 0));
    const periodKnownValueSen = sum(cells.map(c => c.valueSen ?? 0));
    const periodMissingPrices = cells.filter(c => c.quantity !== null && c.valueSen === null).length;
    const forecastMonths = finalized.filter(m => active.some(c => c.month === m)).sort();
    const usage = forecastMonths.flatMap(m => { const claim = active.find(c => c.month === m); return claim ? [quantity(claim.quantities!)] : []; });
    const prediction = forecast(usage, totals.remainingQuota);
    const lastMonth = forecastMonths.at(-1);
    let estimatedDate: string | null = null;
    if (prediction.monthsRemaining !== null && lastMonth) { const date = new Date(`${lastMonth}-01T00:00:00Z`); date.setUTCMonth(date.getUTCMonth() + 1); date.setUTCDate(date.getUTCDate() + Math.ceil(prediction.monthsRemaining * 30.4375)); estimatedDate = date.toISOString().slice(0, 10); }
    return { componentId: String(component._id), code: component.code, name: component.name, unit: component.unit, isActive: component.isActive, categoryId: String(component.categoryId), category: categories.find(c => String(c._id) === String(component.categoryId))?.name ?? "", allocation: allocation ?? null, quota, ...totals, periodQty, periodKnownValueSen, periodMissingPrices, cells, prices: itemPrices, adjustments: itemAdjustments, forecast: { ...prediction, estimatedDate, beyondContract: estimatedDate ? estimatedDate > contract.endDate : false, window: forecastMonths } };
  }).filter(row => (!filter.quotaStatus || row.status === filter.quotaStatus) && (filter.minBalance === undefined || row.remainingQuota !== null && row.remainingQuota >= filter.minBalance) && (filter.maxBalance === undefined || row.remainingQuota !== null && row.remainingQuota <= filter.maxBalance));
  const allocated = rows.filter(r => r.quota !== null);
  const allocatedQuantity = sum(allocated.map(r => r.quota!));
  return { contract, filter: { ...filter, from, to }, months: selectedMonths, allMonths, closures, threshold, currency: contract.currency, generatedAt: new Date().toISOString(), policy: "Monitoring only — indicative recorded value; eligibility unconfirmed", rows,
    totals: { activeItems: rows.filter(r => r.isActive).length, allocatedQuantity, recordedQuantity: sum(rows.map(r => r.yearlyRecorded)), remaining: sum(allocated.map(r => r.remainingQuota!)), overQuantity: sum(allocated.map(r => r.overQuotaQty!)), utilizationPct: allocatedQuantity ? sum(allocated.map(r => r.yearlyRecorded)) / allocatedQuantity * 100 : null, periodQty: sum(rows.map(r => r.periodQty)), periodKnownValueSen: sum(rows.map(r => r.periodKnownValueSen)), periodMissingPrices: sum(rows.map(r => r.periodMissingPrices)), contractKnownValueSen: sum(rows.map(r => r.knownValueSen)), incomplete: rows.some(r => r.incomplete), lowItems: rows.filter(r => r.status === "LOW_BALANCE").length, overItems: rows.filter(r => r.status === "OVER_QUOTA").length },
    recentChanges: [...claims].filter(c => rows.some(r => r.componentId === String(c.componentId))).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()).slice(0, 8).map(c => ({ month: c.month, component: components.find(x => String(x._id) === String(c.componentId))?.name ?? "", version: c.version, status: c.status, updatedAt: c.updatedAt, remarks: c.remarks })),
    trend: selectedMonths.map(month => ({ month, quantity: sum(rows.map(r => r.cells.find(c => c.month === month)?.quantity ?? 0)), valueSen: sum(rows.map(r => r.cells.find(c => c.month === month)?.valueSen ?? 0)) })),
    types: ["replacement", "dummy", "ber"].map(type => ({ type, quantity: sum(claims.filter(c => c.status === "SAVED" && selectedMonths.includes(c.month) && rows.some(r => r.componentId === String(c.componentId)) && (filter.finalized !== "true" || finalized.includes(c.month))).map(c => c.quantities![type as keyof Quantities])) })) };
}
export type Report = Awaited<ReturnType<typeof report>>;
