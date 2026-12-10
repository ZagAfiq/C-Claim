import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { validateXlsxArchive } from "@/lib/xlsx-safety";
import { readJson, sameOrigin } from "@/lib/http";
describe("Untrusted upload and request boundaries", () => {
  it("accepts ordinary Excel workbooks and rejects non-ZIP content", async () => {
    const workbook = new ExcelJS.Workbook(); workbook.addWorksheet("Data").addRow(["Component Code", "Month"]);
    expect(() => validateXlsxArchive(Buffer.from("not an Excel workbook"))).toThrow();
    expect(() => validateXlsxArchive(Buffer.alloc(30))).toThrow();
    const bytes = Buffer.from(await workbook.xlsx.writeBuffer()); expect(() => validateXlsxArchive(bytes)).not.toThrow();
  });
  it("rejects advertised expansion over the upload memory budget", async () => {
    const workbook = new ExcelJS.Workbook(); workbook.addWorksheet("Data").addRow([1]);
    const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
    const entry = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); bytes.writeUInt32LE(60 * 1024 * 1024, entry + 24);
    expect(() => validateXlsxArchive(bytes)).toThrow(/50 MB/);
  });
  it("enforces same-origin mutations and limits JSON", async () => {
    expect(() => sameOrigin(new Request("http://localhost:3000/api/categories", { headers: { origin: "https://foreign.example" } }))).toThrow();
    expect(() => sameOrigin(new Request("http://localhost:3000/api/categories", { headers: { origin: "http://localhost:3000" } }))).not.toThrow();
    await expect(readJson(new Request("http://localhost/test", { method: "POST", body: "{" }))).rejects.toMatchObject({ code: "INVALID_JSON" });
    await expect(readJson(new Request("http://localhost/test", { method: "POST", body: " ".repeat(2 * 1024 * 1024 + 1) }))).rejects.toMatchObject({ code: "BODY_LIMIT" });
  });
});
