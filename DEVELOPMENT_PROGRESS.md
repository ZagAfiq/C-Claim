# Current development update — 2026-12-10

This section supersedes the original audit and old environment blockers below. The user confirmed no source code existed and authorized implementing the missing application. Node.js/npm now work (use npm.cmd in PowerShell). Existing configuration was retained.

Implemented source: src/app (App Router, login, protected workspace and API), src/models (all PRD collections plus sessions/throttle), src/lib (calculations, validation, authentication), src/services (master data, allocations/prices, atomic claims, reporting, closing, import and exports). UI reads actual APIs; no production mock records or default credentials were inserted.

Scripts: idempotent administrator/settings/index seed; persistent local development MongoDB helper; isolated test replica-set setup. README.md documents startup, operations, import and release gates.

Verification so far:
- Ten calculation unit tests PASSED.
- Production build PASSED before later test/lint changes; final rerun required.
- Lint and typecheck PASSED after correcting initial nullable-price/document-array, link and effect errors; latest dependency changes require reruns.
- Integration tests initially did not run because the first MongoDB download exceeded a 180-second setup timeout. Separate binary preparation is underway. Do not count the 15 skipped tests as passes.
- Playwright browser/API tests have been added but not yet executed.
- npm audit reported legacy dependency vulnerabilities; remediations and compatibility verification underway.

Remaining implementation/review:
- FR-01: verify browser login/logout, live role/deactivation enforcement, CSRF and throttling.
- FR-02/03/04: verify master forms, uniqueness, reference/history protection and closed-contract guards.
- FR-05/17: verify dated quota/price history and snapshots; add an explicit audited resolution for previously unknown snapshot prices.
- FR-06/07/08: verify paste/dirty/preview flow, atomic batch rollback, version conflicts, excess reasons and safe arithmetic.
- FR-09/10/11: verify filters, totals, sticky/drill-down UX; add recent dashboard changes.
- FR-12/15: verify cancellation/revisions and paginated audit/history permissions.
- FR-13: existing-master flat XLSX imports are implemented. Arbitrary legacy sheet layouts/master mapping and unknown GROUP/BER source references still need work; original workbook is unavailable. No legacy migration sign-off is claimed.
- FR-14/20: verify XLSX/CSV/PDF contents, metadata and layout against shared report totals.
- FR-16: verify concurrent close/save and retained report revisions; improve archived report access.
- FR-18: verify finalized-only forecast windows and explicit zero-use months.
- FR-19: verify BER master/reference flows; special financial policy remains deliberately unimplemented pending confirmation.
- FR-21: verify versioned settings, historical currency/snapshot stability and unconfirmed policy restrictions.

External release blockers:
- Original CLAIM KOMPONEN.xlsx / 65 verified component records / migration mapping and source sign-off were not supplied.
- D-01 through D-11 remain owner decisions; monitoring behavior is labeled indicative, with no payable or special BER/Dummy rules invented.
- Production administrator credentials must be supplied privately through environment variables; no production account was fabricated.
- Production replica-set deployment, UAT, staging performance, backup scheduling and restore drill remain unverified.

No FR is marked COMPLETED. Continue the written integration/E2E tests, fix failures and remaining module gaps, update the FR/AT rows with actual evidence, then rerun lint/typecheck/test/test:e2e/build. The historical initial audit below is retained for traceability and is not the current blocker state.

---
# C-Claim Development Progress

Audit date: 2026-12-10 (Asia/Kuala_Lumpur)
PRD: D:\User Files\Downloads\C-Claim-PRD.md, version 1.1; all sections reviewed.
Workspace: D:\User Files\Desktop\C-Claim

## Status definitions

NOT STARTED: no implementation work begun.
IN PROGRESS: implementation or remediation underway.
IMPLEMENTED: code exists; verification outstanding.
TESTED: relevant automated checks passed; release review outstanding.
COMPLETED: requirement and acceptance criteria implemented and verified.
BLOCKED: exact prerequisite preventing progress recorded below.

## Audit findings and blockers

B1 — Existing application source is absent from the selected workspace. Root enumeration and recursive file discovery including hidden/ignored files (excluding dependencies) found only package/configuration files. There is no src, app, pages, models, services, scripts, tests or .git directory. No completed or partial functional implementation can be verified. The user explicitly prohibits recreating the application from scratch. Supply the existing source folder or repository location before implementation continues. All FR statuses below are BLOCKED by B1; this is not a claim that code elsewhere is missing or defective.

Existing foundation: package.json/package-lock.json declare Next.js App Router-compatible Next.js, React, TypeScript, Mongoose, Zod, ExcelJS, authentication libraries, Vitest and styling/chart dependencies. Strict TypeScript, ESLint, Vitest alias configuration, Next configuration and a MongoDB replica-set Docker Compose definition exist. The seed command references scripts/seed.ts, which is absent. An environment template and private .env exist; private values were not printed. node_modules exists, but dependency completeness has not been verified. These files were preserved unchanged.

B2 — npm is not resolvable in the current PowerShell environment. All requested commands exited with CommandNotFoundException before their tools ran. Node.js/npm were also absent at C:\Program Files\nodejs. Restore a usable Node/npm runtime or provide its installed location. No TypeScript, lint or application error can be diagnosed from these command failures.

B3 — MongoDB integration and browser E2E cannot run without application source, tests and a usable runtime. A Compose definition is not evidence of a running replica set. Docker was absent at its standard Program Files executable path; database availability remains unverified. Use an isolated test database on a replica set and verify transactions/indexes before claiming integration success.

B4 — Original CLAIM KOMPONEN.xlsx, confirmed legacy mapping, business-policy decisions and owner sign-off were not supplied. These block verified production migration and official payable calculations, not development of the PRD's explicitly labeled monitoring behavior once source is available. Do not fabricate the 65 component records, prices, mappings or approvals.

## Functional requirements

Acceptance criteria below are preserved from the PRD. Implementation evidence for every row: no application source available in this workspace. Remaining work: inspect recovered source, classify existing implementation, repair defects, implement every listed criterion and link tests/evidence before advancing status.

| ID | Module / priority | Requirement and acceptance criteria (PRD text) | Status | Blocker |
|---|---|---|---|---|
| FR-01 | Authentication & RBAC / P0 | Login, logout, aktif/nyahaktif pengguna dan peranan Admin/Staff. Akses tanpa kebenaran ditolak di server. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-02 | Equipment Categories / P0 | Tambah, edit, cari dan nyahaktif kategori; kod kategori unik; kategori yang dirujuk sejarah tidak boleh dipadam secara fizikal. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-03 | Component Master / P0 | Kod komponen unik, nama, kategori, unit, status dan harga default opsyenal. Nama sama antara kategori disokong. Komponen inactive tidak boleh menerima rekod baharu, tetapi kekal dalam laporan sejarah. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-04 | Contract Management / P0 | Buat kontrak dengan tarikh mula/tamat, nama, status dan senarai bulan sah. Tuntutan wajib dipadankan dengan kontrak. Kontrak ditutup bersifat read-only. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-05 | Allocation Management / P0 | Tetapkan yearly quantity, harga kontrak dan monthly allocation opsyenal setiap item. Baki dan jumlah dikira daripada rekod sah. Perubahan kuota memerlukan sebab dan audit. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-06 | Bulk Monthly Entry / P0 | Pilih kontrak, bulan dan kategori; papar grid semua item dengan Pertukaran, Dummy, BER, harga, jumlah dan baki. Sokong paste data, validasi per sel, preview dan save atomik. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-07 | Single Item Entry / P0 | Edit satu ringkasan komponen bagi bulan dipilih. Menggunakan storage dan calculation engine sama seperti bulk; bukan rekod transaksi kedua. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-08 | Calculation Engine / P0 | Kira kuantiti, baki, utilization, nilai penggunaan dan lebihan. Hasil server menjadi sumber rasmi. Polisi kelayakan yang belum sah tidak boleh menghasilkan payable claim muktamad. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-09 | Claim Matrix / P0 | Papar row item dan kolum bulan mengikut kontrak, kuota, total, baki; penapis kategori, bulan, jenis tuntutan, quantity/RM; sticky header/column dan drill-down. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-10 | Quota Monitoring / P0 | Papar available/low/fully used/over quota/unallocated. Pengguna boleh menyusun mengikut penggunaan dan baki, termasuk sejarah negatif. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-11 | Dashboard / P0 | KPI jumlah item aktif, allocated quantity, recorded quantity, remaining, nilai penggunaan RM, bilangan item over/low quota; trend bulanan, pecahan jenis/kategori, perubahan terkini. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-12 | History & Correction / P0 | Papar rekod bulanan dan revision history; pembetulan menggantikan ringkasan lama dengan versi baharu; pembatalan mengekalkan audit dan mengeluarkan nilai daripada agregat aktif. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-13 | Excel Import / P0 | Preview, mapping, detect duplicate, invalid month, blank price, formula errors; semak total sumber vs computed; import yang sama tidak menggandakan data. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-14 | Reports / P0 | Laporan mengikut kontrak, bulan, kategori, komponen, jenis, kuota dan baki; eksport XLSX/CSV; jumlah sepadan dengan matrix bagi filter yang sama. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-15 | Audit Log / P0 | Rekod actor, action, masa, target, before/after, reason dan request ID. Pengguna biasa tidak boleh ubah audit log. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-16 | Monthly Closing / P1 | Admin finalizes bulan selepas validasi; bulan locked tidak boleh diedit melalui UI/API/import; reopen dengan sebab serta log dan versi laporan baharu. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-17 | Price & Allocation History / P1 | Papar sejarah perubahan harga/kuota, effective date, sebab; harga sejarah tidak berubah apabila master dikemas kini. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-18 | Forecasting / P1 | Anggar bulan kehabisan kuota menggunakan purata bulan finalized yang tersedia; paparkan insufficient data jika data tidak cukup. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-19 | BER Reference / P1 | Urus senarai model BER dan kaitkan rekod jika diperlukan; harga/kuota BER khas hanya diaktifkan selepas pengesahan. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-20 | PDF Export / P1 | Jana laporan berjudul, tempoh, filter, timestamp, unit dan subtotal; tiada kolum terpotong. | IN PROGRESS | Application/services/UI added; verification underway |
| FR-21 | Settings / P0 | Konfigurasi threshold amaran, mata wang dan polisi versi kontrak yang telah disahkan; tetapan tidak mengubah laporan sejarah secara senyap. | IN PROGRESS | Application/services/UI added; verification underway |
## Acceptance test tracking

No scenarios have been executed. Each scenario requires implementation review and automated coverage after source recovery. Unit tests alone cannot verify API authorization, transactions, persisted history, imports or concurrency.

| ID | Scenario | Expected result | Verification |
|---|---|---|---|
| AT-01 | Quota 80, opening 25, bulan 4 + 5 + 0, harga RM800 | Month 9, total 34, baki 46, nilai bulan RM7,200, utilization 42.5%. | IN PROGRESS — automated tests written; see latest verification below |
| AT-02 | Quota 100, penggunaan sebelumnya 95, penggunaan baru 9 | Penggunaan 104, baki -4, over 4; simpan penggunaan dengan warning/reason, jangan mengesahkan payable tanpa polisi. | IN PROGRESS — automated tests written; see latest verification below |
| AT-03 | Quota 0 dan penggunaan 2 | OVER_QUOTA, utilization N/A, over 2. | IN PROGRESS — automated tests written; see latest verification below |
| AT-04 | Harga null, penggunaan 3 | Quantity 3, nilai RM null, laporan incomplete; bukan RM0. | IN PROGRESS — automated tests written; see latest verification below |
| AT-05 | Kuantiti -1, 1.5, blank wajib, bulan di luar kontrak | Input ditolak dengan ralat medan yang jelas. | IN PROGRESS — automated tests written; see latest verification below |
| AT-06 | Tukar ringkasan bulan yang sama dari 9 ke 12 | Agregat bertambah 3 sahaja, bukan 12; audit menunjukkan before/after. | IN PROGRESS — automated tests written; see latest verification below |
| AT-07 | PC Motherboard dan Notebook Motherboard | Kedua-duanya kekal item berasingan. | IN PROGRESS — automated tests written; see latest verification below |
| AT-08 | Harga master bertukar RM800 kepada RM900 | Rekod terdahulu kekal RM800 per unit; harga efektif baru hanya digunakan untuk tempoh yang ditetapkan. | IN PROGRESS — automated tests written; see latest verification below |
| AT-09 | Dua operator edit version 1 yang sama | Satu berjaya, satu menerima 409; tiada lost update. | IN PROGRESS — automated tests written; see latest verification below |
| AT-10 | Bulk 65 item, satu invalid | Tiada perubahan disimpan; ralat pada item yang gagal. | IN PROGRESS — automated tests written; see latest verification below |
| AT-11 | Import fail sama dua kali | Tiada duplicate; hasil commit terdahulu dikenal pasti. | IN PROGRESS — automated tests written; see latest verification below |
| AT-12 | July 2027 / #REF! / source balance mismatch | Preview flag; memerlukan pembetulan atau pengesahan manual, tiada auto-fix. | IN PROGRESS — automated tests written; see latest verification below |
| AT-13 | Staff mengubah tuntutan; akses fungsi Admin ditolak | Tuntutan dibenarkan; akses users ditolak dengan 403. | IN PROGRESS — automated tests written; see latest verification below |
| AT-14 | Closing dan save berlaku serentak (P1) | Tiada write selepas bulan locked; reopen memerlukan sebab dan audit. | IN PROGRESS — automated tests written; see latest verification below |
| AT-15 | Dashboard, matrix dan eksport filter sama | Kuantiti, baki dan nilai sepadan dengan semantics/skop sama. | IN PROGRESS — automated tests written; see latest verification below |
| AT-16 | Opening used telah termasuk dalam rekod import | Reconciliation menolak double counting sebelum commit. | IN PROGRESS — automated tests written; see latest verification below |
| AT-17 | Forecast 3 bulan finalized, purata 15, baki 30 | Anggaran 2 bulan; data tidak cukup atau purata zero → N/A. | IN PROGRESS — automated tests written; see latest verification below |
| AT-18 | Pembatalan ringkasan aktif | Agregat mengecualikan rekod; sejarah kekal; versi bertambah. | IN PROGRESS — automated tests written; see latest verification below |
| AT-19 | Quota adjustment 100 + 20, usage 90 | Effective quota 120, baki 30 untuk tarikh efektif yang sesuai. | IN PROGRESS — automated tests written; see latest verification below |
## Unresolved decisions

Preserve source values independently of calculations. Unknown prices/quantities must not become zero. No production eligibility, special BER/Dummy policy, carry-forward or intra-month pricing rules have been invented. Monitoring values must remain indicative until policies are confirmed.

| ID | Decision required | PRD interim guidance |
|---|---|---|
| D-01 | Apakah definisi sebenar Claimable, Balance yearly dan Source Balance? | Preserve nilai sumber; computed fields berasingan; jangan guna formula COMPCLAIM secara automatik. |
| D-02 | Adakah Pertukaran, Dummy dan BER menggunakan kuota dan harga sama? | Baseline simulasi ya; pemilik proses perlu sahkan. |
| D-03 | Adakah peruntukan bulanan had, target atau baki yang dibawa? | Jadikan rujukan/warning; tiada carry-forward sehingga disahkan. |
| D-04 | Adakah lebihan layak dituntut? | Rekod penggunaan sebenar; eligible/payable ditangguh sehingga polisi sah. |
| D-05 | Tempoh kontrak asal dan label July 2027? | Cadangan pemetaan Dis 2025–Nov 2026 belum muktamad; sahkan tarikh sebenar dan data berkenaan. |
| D-06 | Maksud GROUP 1, GROUP 2 dan BER Model? | Simpan data mentah; asingkan harga/kuota khas daripada engine P0. |
| D-07 | Harga monitor Medical Grade dan blank quantity? | Unknown, bukan zero; semak dokumen kontrak. |
| D-08 | Adakah input perlu summary bulanan atau transaksi per tiket? | Summary bulanan sebagai reka bentuk teras; transaksi individu dengan reference ID ialah skop baharu jika diminta. |
| D-09 | Siapa boleh reopen bulan dan bila? | Admin, wajib sebab dan audit; P1. |
| D-10 | Harga berubah dalam bulan yang sama? | Baseline satu harga per item/bulan; jika perlu beberapa harga, guna line items berharga snapshot dan roll-up summary. |
| D-11 | Adakah pembetulan sejarah boleh mengubah jumlah finalized? | Reopen terkawal, revision laporan dan kira semula skop terjejas. |
## Verification results

| Command / check | Result |
|---|---|
| npm run lint | BLOCKED: npm CommandNotFoundException; ESLint never ran |
| npm run typecheck | BLOCKED: npm CommandNotFoundException; TypeScript never ran |
| npm run test | BLOCKED: npm CommandNotFoundException; Vitest never ran |
| npm run build | BLOCKED: npm CommandNotFoundException; Next.js never ran |
| MongoDB integration | BLOCKED: source/tests/runtime unavailable; replica set not verified |
| Browser E2E | BLOCKED: application and E2E tests unavailable |
| Performance targets | NOT STARTED: staging environment and working application required |
| Migration reconciliation / UAT / restore drill | BLOCKED: source dataset, working environment and owner participation required |

## Resume steps

1. Locate the existing application source using the user's supplied location; read any applicable AGENTS.md and preserve working code and local changes.
2. Restore access to Node/npm; inspect installed dependencies and lockfile without replacing the project configuration unnecessarily.
3. Audit actual pages, APIs, services, models and tests against all FR/AT rows above; record completed/partial/missing evidence individually.
4. Run baseline checks; fix existing errors before extending modules.
5. Verify all MongoDB models, references and indexes; implement safe seed scripts without fabricated production records.
6. Complete missing modules using one shared calculation engine, server RBAC, transaction-backed writes, optimistic versions, month guards and preserved histories. Update this file after every module.
7. Verify AT-01 through AT-19 plus login/bulk/matrix/import E2E against isolated MongoDB replica-set data; test rollback and concurrent close/save behavior.
8. Run all four requested commands, consistency/export checks and applicable release gates. Record actual results and remaining policy/data/infrastructure blockers. Do not declare completion prematurely.

## Changes in this audit

Created this progress document only. Existing configuration and application data were not changed. Project completion is not claimed.

