export type Quantities = { replacement: number; dummy: number; ber: number };
export type ClaimValue = { month: string; quantities: Quantities; unitPriceSnapshotSen: number | null; status: string };
export function integer(value: number, name = "Quantity", signed = false): number {
  if (!Number.isSafeInteger(value) || (!signed && value < 0)) throw new Error(`${name} must be a safe ${signed ? "" : "non-negative "}integer`);
  return value;
}
export function sum(values: number[]): number { return values.reduce((a, b) => integer(a + integer(b, "Value", true), "Total", true), 0); }
export function quantity(q: Quantities): number { return sum([integer(q.replacement), integer(q.dummy), integer(q.ber)]); }
export function money(qty: number, price: number | null): number | null { return price === null ? null : integer(integer(qty) * integer(price), "Recorded value"); }
export function months(start: string, end: string): string[] {
  const valid = (s: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
  if (!valid(start) || !valid(end) || start > end) throw new Error("Invalid contract month range");
  const result: string[] = [];
  for (let year = +start.slice(0, 4), month = +start.slice(5); ; ) {
    const key = `${year.toString().padStart(4, "0")}-${month.toString().padStart(2, "0")}`;
    if (key > end) break;
    result.push(key);
    if (++month > 12) { month = 1; year++; }
  }
  return result;
}
export function quotaStatus(quota: number | null, used: number, threshold = 80) {
  if (quota === null) return "UNALLOCATED";
  if (used > quota) return "OVER_QUOTA";
  if (used === quota) return "FULLY_USED";
  return used / quota * 100 >= threshold ? "LOW_BALANCE" : "AVAILABLE";
}
export function calculate(input: { quota: number | null; openingUsed?: number; openingValueSen?: number | null; claims: ClaimValue[]; threshold?: number }) {
  const active = input.claims.filter(c => c.status !== "CANCELLED");
  const recordedQty = sum(active.map(c => quantity(c.quantities)));
  const yearlyRecorded = sum([integer(input.openingUsed ?? 0), recordedQty]);
  const values = active.map(c => money(quantity(c.quantities), c.unitPriceSnapshotSen));
  const missingPrices = values.filter(v => v === null).length;
  const openingIncomplete = (input.openingUsed ?? 0) > 0 && input.openingValueSen == null;
  if (input.quota !== null) integer(input.quota, "Quota");
  return { recordedQty, yearlyRecorded, remainingQuota: input.quota === null ? null : input.quota - yearlyRecorded,
    utilizationPct: input.quota ? yearlyRecorded / input.quota * 100 : null,
    overQuotaQty: input.quota === null ? null : Math.max(0, yearlyRecorded - input.quota),
    knownValueSen: sum([...values.map(v => v ?? 0), input.openingValueSen ?? 0]), missingPrices,
    incomplete: missingPrices > 0 || openingIncomplete, status: quotaStatus(input.quota, yearlyRecorded, input.threshold),
    eligibleQty: null, eligibleValueSen: null };
}
export function forecast(usage: number[], remaining: number | null) {
  if (usage.length < 3 || remaining === null) return { average: null, monthsRemaining: null, reason: "Insufficient data" };
  const average = sum(usage) / usage.length;
  return { average, monthsRemaining: average ? Math.max(0, remaining) / average : null, reason: average ? null : "Zero average usage" };
}
export function formatMoney(sen: number | null, currency = "MYR") { return sen === null ? "Unknown" : new Intl.NumberFormat("en-MY", { style: "currency", currency }).format(sen / 100); }
