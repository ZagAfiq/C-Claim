# C-Claim

Next.js App Router / TypeScript / MongoDB / Mongoose application for contract-based monthly component usage. Production data is never seeded with sample claims. The application operates in **monitoring mode**: recorded values are indicative, not approved payable claims.

## Windows local startup

Install Node.js and reopen the terminal. Use `npm.cmd` if PowerShell blocks `npm.ps1`.

```powershell
npm.cmd install
```

Start a MongoDB **replica set**, using either the supplied Docker Compose file (`docker compose up -d`) or the local development helper:

```powershell
npm.cmd run db:local
```

The helper downloads MongoDB on first use and stores persistent local data in `.local-mongo/`. Keep its terminal open. It binds to loopback and is for local development, not production hosting. Do not run it alongside another database on port 27017. Production requires an operated replica set or Atlas, access controls and backups.

In a second terminal, create `.env` from `.env.example` if it does not already exist. Preserve existing private values. Configure:

```dotenv
MONGODB_URI=mongodb://127.0.0.1:27017/cclaim_db?replicaSet=rs0
MONGODB_DB=cclaim_db
SEED_ADMIN_EMAIL=your-admin-email
SEED_ADMIN_NAME=Your Name
SEED_ADMIN_PASSWORD=your-own-strong-password
```

Use a 9–72 character password. Never commit or share `.env`. No default login/password is provided. Sessions use cryptographically random server-stored tokens; the legacy AUTH_SECRET configuration is not used by this implementation.

```powershell
npm.cmd run seed
npm.cmd run dev
```

Open **http://localhost:3000**. Sign in with the account specified in your private environment. The seed creates indexes and initializes the administrator/settings atomically. Re-running it does not reset an existing password or create example business data. Remove the seed password from your environment after bootstrap.

The only account roles are **Admin** and **Staff**. Staff can manage daily claim entries; user management, settings, imports and audit logs are Admin-only. On an existing installation, running the seed migrates Operator accounts to Staff and changes former Viewer accounts to inactive Staff, so Viewer access is not silently elevated.

## Operational workflow

1. Create categories and components with unique codes. Duplicate names across categories are allowed.
2. Create the actual contract dates; do not assume the dates of the legacy spreadsheet.
3. Allocate components, enter contract prices in **sen**, and confirm any opening usage is excluded from monthly history. Blank prices remain unknown. Initial prices start in the first contract month.
4. Monthly entry: choose month/category, fill all three quantities, preview, then save changed rows. Paste tab-separated Excel quantities across Pertukaran/Dummy/BER. Explicit zero and blank are different. A one-row change edits the same summary as a bulk save.
5. Review the matrix, quota balances and reports. Period quantities respect period/type filters. Contract quota and balance columns always cover the full contract/all types and are labeled accordingly. Net balance and excess quantity are separate.
6. Corrections increment versions. A version conflict requires refresh; do not resubmit stale values blindly. Cancellation removes usage from active aggregates while preserving history.
7. Finalize a complete month, including explicit zero-use rows. Unknown snapshot prices prevent closing. Reopening requires an administrator and a reason. Prior report snapshots remain in Monthly Closing.
8. Add dated quota/price changes in Allocations. Existing claim prices remain unchanged. Use component detail for the ledger and prices; audit logs preserve before/after revisions.
9. Forecasts use at least three finalized, explicitly recorded months, including zero-use months. They estimate consumption, not payment eligibility.

## Import and reconciliation

The current importer accepts flat `.xlsx` rows with an editable header mapping. Create/verify categories, components and allocations first. Required headers default to `Component Code`, `Month` (literal YYYY-MM), `Pertukaran`, `Dummy`, and `BER`. Optional mapped headers: `Unit Price (RM)`, `Source Total`, `Source Balance`, `Opening Included`, `Remarks`.

Preview preserves source rows/sheet coordinates. It flags duplicate component/month keys, unknown components, blanks, formula/error cells, out-of-contract dates, price differences, source-total/balance differences and ambiguous opening usage. Correct the workbook or mapping and preview again. Existing monthly summaries are never silently overwritten by an import; correct them through Monthly Entry/History. Confirm reconciliation before committing; commits are transactional and repeat file/mapping hashes identify prior commits.

The original multi-sheet legacy `CLAIM KOMPONEN.xlsx` was not supplied. Its 65-item migration, irregular layout mapping, unknown GROUP/BER references and source sign-off remain outstanding; do not call a generic template import a completed legacy migration.

## Verification

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run test
npx.cmd playwright install chromium
npm.cmd run test:e2e
npm.cmd run build
```

Integration tests start an isolated MongoDB replica set and create/delete **test-only** records. E2E starts a separate replica set and Next.js on port 3100; test credentials exist only there. First runs require downloads. No tests target the configured production database. See `DEVELOPMENT_PROGRESS.md` for actual results and outstanding work; test presence alone is not a passing result.

## Deployment and recovery

- Run `npm run build`, then `npm start` behind HTTPS with a private MongoDB replica set/Atlas. Never expose development MongoDB to a network.
- Run the seed/index bootstrap against the intended database before allowing application traffic. Confirm compound unique indexes and transaction support.
- Use separate development, staging and production databases and secrets. Secure cookies are enabled in production. Server RBAC re-checks active users on each request; mutations require a matching Origin header. Reverse proxies must preserve the public request origin consistently.
- Schedule daily database backups, with the PRD's proposed 30-day retention. Use infrastructure-managed backup credentials. Restore to an isolated database and check users, unique indexes, totals, audit history and finalized snapshots before go-live. No backup job or restore drill has been executed by this code change.
- Monitor structured request failure logs and request IDs without passwords/tokens. Keep import source files and reconciliation approval records.
- Release requires owner-confirmed policies, real-source reconciliation, UAT, role verification, measured staging performance and a successful restore drill. Unconfirmed eligibility/BER/Dummy rules cannot generate official payable reports.
