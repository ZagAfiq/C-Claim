import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { Report } from "./reporting";
import { formatMoney } from "@/lib/calculations";
export async function exportReport(data: Report, format: string): Promise<{ bytes: Uint8Array; type: string; extension: string }> {
  const headings = ["Code", "Component", "Category", "Unit", "Quota", "Period quantity", "Contract used", "Contract remaining", "Period recorded value", "Missing prices", "Quota status"];
  const rows = data.rows.map(r => [r.code, r.name, r.category, r.unit, r.quota ?? "Unallocated", r.periodQty, r.yearlyRecorded, r.remainingQuota ?? "N/A", r.periodKnownValueSen / 100, r.periodMissingPrices, r.status]);
  const metadata = ["C-Claim — Recorded Usage Report", `Contract: ${data.contract.code} — ${data.contract.name}`, `Period: ${data.filter.from} to ${data.filter.to} | Currency: ${data.currency}`, `Filters: category ${data.filter.categoryId ?? "All"}; component ${data.filter.componentId ?? "All"}; type ${data.filter.type}; finalized only ${data.filter.finalized}`, `Generated: ${data.generatedAt}`, data.policy, `Known period value: ${formatMoney(data.totals.periodKnownValueSen, data.currency)}; missing-price rows: ${data.totals.periodMissingPrices}`];
  metadata.push(`Quota status: ${data.filter.quotaStatus ?? "All"}; contract balance range: ${data.filter.minBalance ?? "any"} to ${data.filter.maxBalance ?? "any"}. Quota/balance are full-contract, all-type values.`);
  if (format === "pdf") {
    const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 30 });
    const chunks: Buffer[] = [];
    const output = new Promise<Buffer>((resolve, reject) => { doc.on("data", c => chunks.push(c)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject); });
    const header = () => { doc.fontSize(15).text("C-Claim | Recorded Usage Report"); doc.fontSize(8); metadata.slice(1).forEach(line => doc.text(line)); doc.moveDown(); };
    header();
    // Fixed-width columns and measured wrapped row heights avoid clipped columns/names.
    const widths = [72, 170, 85, 42, 55, 65, 60, 70, 160];
    const labels = ["Code", "Component / category", "Unit", "Quota", "Period qty", "Used", "Remaining", "Known value", "Status / missing prices"];
    const line = (values: string[], bold = false) => {
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(8);
      const height = Math.max(...values.map((v, i) => doc.heightOfString(v, { width: widths[i] - 8 }))) + 12;
      if (doc.y + height > 550) { doc.addPage(); header(); }
      let x = 30; const y = doc.y;
      values.forEach((v, i) => { doc.text(v, x + 3, y + 3, { width: widths[i] - 8 }); x += widths[i]; });
      doc.moveTo(30, y + height).lineTo(809, y + height).strokeColor("#dddddd").stroke(); doc.y = y + height + 3;
    };
    line(labels, true);
    data.rows.forEach(r => line([r.code, `${r.name}\n${r.category}`, r.unit, String(r.quota ?? "N/A"), String(r.periodQty), String(r.yearlyRecorded), String(r.remainingQuota ?? "N/A"), formatMoney(r.periodKnownValueSen, data.currency), `${r.status}; ${r.periodMissingPrices} missing`]));
    line(["TOTAL", "", "", String(data.totals.allocatedQuantity), String(data.totals.periodQty), String(data.totals.recordedQuantity), String(data.totals.remaining), formatMoney(data.totals.periodKnownValueSen, data.currency), `${data.totals.periodMissingPrices} missing`], true);
    doc.end(); return { bytes: new Uint8Array(await output), type: "application/pdf", extension: "pdf" };
  }
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Recorded usage");
  metadata.forEach(line => sheet.addRow([line])); sheet.addRow([]); const head = sheet.addRow(headings); head.font = { bold: true };
  // Treat user strings as text, including CSV formula prefixes.
  const safe = (v: unknown) => typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  rows.forEach(row => sheet.addRow(row.map(safe)));
  sheet.addRow(["TOTAL", "", "", "", data.totals.allocatedQuantity, data.totals.periodQty, data.totals.recordedQuantity, data.totals.remaining, data.totals.periodKnownValueSen / 100, data.totals.periodMissingPrices]);
  sheet.columns.forEach((column, i) => { column.width = i === 1 ? 35 : 23; });
  const bytes = format === "csv" ? await workbook.csv.writeBuffer() : await workbook.xlsx.writeBuffer();
  return { bytes: new Uint8Array(bytes), type: format === "csv" ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", extension: format === "csv" ? "csv" : "xlsx" };
}
