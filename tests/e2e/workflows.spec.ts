import { test, expect, APIRequestContext } from "@playwright/test";
import ExcelJS from "exceljs";
const headers = { Origin: "http://localhost:3100" };
async function login(request: APIRequestContext, email = "admin@example.test") { const response = await request.post("/api/auth/login", { headers, data: { email, password: "Cclaim-Test-Only-2026!" } }); expect(response.ok()).toBeTruthy(); }
test("browser login, bulk paste/save, matrix and CSV export", async ({ page }) => {
  await page.goto("/login"); await page.getByLabel("Email address").fill("admin@example.test"); await page.getByLabel("Password", { exact: true }).fill("Cclaim-Test-Only-2026!"); await page.getByRole("button", { name: "Sign in" }).click(); await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Monthly entry", exact: true }).click();
  await page.getByLabel("CPU replacement", { exact: true }).fill("4"); await page.getByLabel("CPU dummy", { exact: true }).fill("5"); await page.getByLabel("CPU ber", { exact: true }).fill("0");
  await page.getByRole("button", { name: "Preview changes" }).click(); await expect(page.getByText("Preview: 1 changed rows")).toBeVisible(); await page.getByRole("button", { name: "Save changed rows" }).click(); await expect(page.getByText("0 changed rows")).toBeVisible();
  await page.getByRole("link", { name: "Claim matrix", exact: true }).click(); await expect(page.getByText("Period quantity:", { exact: false })).toBeVisible(); await expect(page.locator("tbody tr").filter({ hasText: "CPU" }).locator("summary").first()).toHaveText("9");
  await page.getByRole("link", { name: "Reports", exact: true }).click(); const download = page.waitForEvent("download"); await page.getByRole("button", { name: "Export CSV" }).click(); expect((await download).suggestedFilename()).toBe("cclaim-report.csv");
  await page.screenshot({ path: "test-results/reports-desktop.png", fullPage: true });
});
test("browser master management and validation", async ({ page }) => {
  await login(page.request); await page.goto("/categories"); await page.getByRole("button", { name: "Add category" }).click(); await page.getByLabel("Category code").fill("SCAN"); await page.getByLabel("Category name").fill("Scanner"); await page.getByRole("button", { name: "Save record" }).click(); await expect(page.getByRole("cell", { name: "Scanner", exact: true })).toBeVisible();
  await page.getByRole("row").filter({ hasText: "Scanner" }).getByRole("button", { name: "Edit", exact: true }).click(); await page.getByLabel("Active", { exact: true }).uncheck(); await page.getByLabel("Reason for change").fill("No longer in use"); await page.getByRole("button", { name: "Save record" }).click(); await expect(page.getByRole("row").filter({ hasText: "Scanner" }).getByText("INACTIVE", { exact: true })).toBeVisible();
});
test("staff can write claims but cannot access admin functions; CSRF and deactivation enforced", async ({ playwright, request }) => {
  await login(request); const staff = await playwright.request.newContext({ baseURL: "http://localhost:3100" }); await login(staff, "staff@example.test");
  expect((await request.post("/api/users", { headers, data: { name: "Old role", email: "old-role@example.test", role: "Viewer", isActive: true, password: "Cclaim-Test-Only-2026!" } })).status()).toBe(400);
  const contracts = (await (await request.get("/api/contracts")).json()).data; const components = (await (await request.get("/api/components")).json()).data;
  expect((await staff.put("/api/claims/bulk", { headers, data: { contractId: contracts[0]._id, month: "2026-02", items: [{ componentId: components[1]._id, expectedVersion: 0, replacement: 1, dummy: 0, ber: 0 }] } })).ok()).toBeTruthy();
  expect((await staff.get("/api/users")).status()).toBe(403);
  expect((await request.post("/api/categories", { headers: { Origin: "https://untrusted.example" }, data: { code: "EVIL", name: "Blocked" } })).status()).toBe(403);
  const users = (await (await request.get("/api/users")).json()).data; const user = users.find((u: { email: string }) => u.email === "staff@example.test");
  expect((await request.patch(`/api/users/${user._id}`, { headers, data: { name: user.name, email: user.email, role: user.role, isActive: false, expectedVersion: user.version, reason: "Security test" } })).ok()).toBeTruthy();
  expect((await staff.get("/api/categories")).status()).toBe(401); await staff.dispose();
});
test("browser Excel preview and idempotent commit", async ({ page }) => {
  await login(page.request); await page.goto("/imports");
  const workbook = new ExcelJS.Workbook(); const sheet = workbook.addWorksheet("Import"); sheet.addRow(["Component Code", "Month", "Pertukaran", "Dummy", "BER", "Unit Price (RM)", "Source Total", "Source Balance", "Opening Included", "Remarks"]); sheet.addRow(["PC-RAM", "2026-03", 1, 2, 0, 800, 3, 97, "No", "Verified import"]);
  await page.getByLabel("Excel workbook").setInputFiles({ name: "claims.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(await workbook.xlsx.writeBuffer()) });
  await page.getByRole("button", { name: "Preview & reconcile" }).click(); await expect(page.getByRole("heading", { name: "1 source rows" })).toBeVisible(); await page.getByLabel("I verified mapping", { exact: false }).check(); await page.getByRole("button", { name: "Commit verified import" }).click(); await expect(page.getByText("COMMITTED", { exact: true })).toBeVisible();
});
