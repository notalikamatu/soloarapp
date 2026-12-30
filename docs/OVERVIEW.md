# WessBids Platform Overview

This document explains what **WessBids** does, who uses it, how daily wholesale auction operations flow end to end, and how every screen in the Admin and Customer portals maps to the business lifecycle.

For low-level technical design, database schema, and middleware details, see [ARCHITECTURE.md](ARCHITECTURE.md).

---

## 1. Purpose & Problem Statement

Wholesale telecom device buyers receive daily inventory workbooks (for example, Verizon bid sheets such as `122126-1I.xlsx`, `122126-2T.xlsx`, `122126-3T.xlsx`, and `122126-4I.xlsx`) containing hundreds of device lots identified by `Listing Id`. Managing these auctions over ad-hoc spreadsheets and email leads to:

- Broken column schemas or accidental edits to original vendor files.
- Costly customer typo mistakes (e.g., entering `$5,200` instead of `$520`, or `$52` instead of `$520`).
- Tedious manual aggregation to find the highest customer bid per `Listing Id` across dozens of returned sheets.
- Error-prone margin deduction calculations before submitting consolidated offers back to Verizon, followed by manual add-back when Verizon returns the awarded winners list.
- Lack of customer bid isolation and missing audit trails.

**WessBids** replaces that entire manual pipeline with a single auditable platform while preserving the exact spreadsheet semantics buyers and vendors already rely on.

---

## 2. User Roles & Isolation

| Role | Access Scope | Primary Responsibilities |
| --- | --- | --- |
| **Administrator (`admin`)** | `/admin/*` and `/design-system` | Manage auctions and daily batches (with optional batch `reference_code` for file naming, plus Close/Reopen controls); upload, edit, validate, extract worksheets, and bulk-publish Verizon spreadsheets; manage customer accounts, offline bidder profiles, and auction allowlists; inspect competing bids, upload returned offline client bid sheets, and resolve ties; configure invisible margin deductions; export batch-scoped WESS, Verizon, consolidated, and individual workbooks; upload one or more Verizon Won-Bids files to reconcile winners and issue Award Invoices; tune Statistical Price Guard thresholds; review immutable audit logs. |
| **Customer (`customer`)** | `/customer/*` | Register (with email verification) or sign in to an admin-created account; receive real-time in-app and Resend email alerts when authorized batches open, reopen, or close; browse authorized live auctions and published inventory; bid on the active/newest batch inside an Excel-grid workspace (or upload an offline-filled sheet); receive real-time Statistical Price Guard mistake warnings; submit per-file or bulk bids and revise them while the batch is open; download own submitted bid files and Award Invoices; review personal bid history and won-lot outcomes. |

> **Privacy Boundary:** Customers can **never** view other customers' bids, competing offers, admin invisible deductions, or other customers' won lots. All isolation is enforced server-side in Rust handlers and SQL repositories.

---

## 3. End-to-End Operational Lifecycle

```mermaid
flowchart LR
    A["1. Upload Verizon Sheets<br/>(.xlsx / .xls / .csv)"] --> B["2. Edit, Map & Validate<br/>(Original File Preserved)"]
    B --> C["3. Publish Auction &<br/>Assign Customer Access"]
    C --> D["4a. Platform Customers Bid by File<br/>(Excel Grid + Price Guard)"]
    B --> O["4b. Offline Bidders Fill the<br/>Bid Sheet and Email It Back"]
    D --> E["5. Admin Reviews Highest Bids,<br/>Ties & Commission"]
    O --> E
    E --> F["6. Export WESS File or Verizon Sheet<br/>& Save Winner Snapshots"]
    F --> G["7. Upload Verizon Award File<br/>(Auto-Match + Commission Add-Back)"]
    G --> H["8. Award Invoices, Customer History<br/>& Price Guard Learning"]
```

### Stage 1: Auction, Batch & Workbook Intake (`/admin/auctions`, `/admin/imports`)
1. An administrator creates an auction event (with open/close timestamps, timezone, optional auction `reference_code`, and access scope: **All Active Customers** or **Invited Customers Only**) and creates one or more daily batches, each with an optional auto-uppercased **batch `reference_code`** (unique per auction) used automatically when naming every file exported or generated for that batch.
2. **Single Active Open Batch:** Creating a new batch inside an auction automatically closes any previous open batch (`draft`, `ready_for_review`, or `published`) and locks its active bids, ensuring customers always bid strictly on the newest active batch.
3. The administrator uploads one or multiple Verizon workbooks (`.xlsx`, `.xls`, or `.csv`) under the selected batch. WessBids computes a SHA-256 checksum and archives each **unmodified original file** permanently (`original_files`).
4. Inside the interactive Import Workspace, the administrator can switch worksheets, extract multiple worksheet tabs from a multi-sheet workbook into separate imports, add/rename/delete columns, add/edit rows, adjust column mappings (defaulting `Listing Id` as the unique item identifier and `Unit Offer Price` as the editable bid column), convert/download edited sheets as CSV or Excel, inspect validation/duplicate errors, and either confirm a single sheet or **select multiple files/sheets and publish them at a go** (`POST /api/v1/imports/bulk-confirm`).
5. **Bid Sheet for Bidders** (`version=bid_sheet`) converts Verizon's file into the clean seven-column Excel sheet sent to offline bidders, named `{BATCH_REF}_{sale}.xlsx` (falling back to `{sale}.xlsx` when the batch has no `reference_code`). Extra Verizon columns such as `Prop65 Warning` are dropped.

### Stage 2: Customer Bidding, Notifications & Price Guard (`/customer/auctions`, `/customer/bulk-bidding`, `/customer/items`)
1. Whenever an administrator publishes, closes, or reopens a batch, authorized online customers immediately receive both an **in-app notification** (surfaced via the header `NotificationBell` unread badge, slide-over inbox, and live toast) and a **Resend email alert**, and any open `/customer/bulk-bidding` screen syncs live to reflect the updated batch state.
2. Authorized customers open an active auction in the **Bid Sheets Workspace** (`/customer/bulk-bidding`), which targets the newest open batch automatically. Closed batches remain viewable for reference but cannot receive new or edited bids unless an administrator reopens the batch.
3. Each published Verizon file appears as a switchable sheet tab preserving its original filename and presenting the standardized 9-column platform layout (`Listing Id`, `OEM`, `SKU`, `Description`, `Disposition`, `Quantity`, `Unit_Offer_Price`, `Code`, `Sales Customer`) with **`Unit_Offer_Price`** as the editable column (`Code` defaults to `N/A`).
4. Edits auto-save as drafts (`customer_bid_drafts`). Customers may also upload an offline-filled `.xlsx`/`.csv` sheet to auto-populate offers by `Listing Id`.
5. As prices are entered—and again in a pre-submit review modal—the **Statistical Price Guard** validates every bid against historical pricing profiles and alerts the customer to potential typos or statistical outliers (`normal`, `low`, `high`, `severe`).
6. Customers can submit one file at a time or **bulk-submit all sheets** at once. Every submitted file attaches the customer's identifier in the `Sales Customer` column, names downloads with the batch `reference_code` when set (`{bidder} {BATCH_REF}_{sale}.xlsx`), and remains editable while the batch is open, with every edit logged in `bid_revisions`.
7. **Offline client bids:** When clients email filled bid sheets instead of bidding in the portal, an administrator drops those files on `/admin/bids` → **Upload Client Bids** (scoped to the chosen batch). WessBids automatically extracts the client's name from each filename (supporting prefixes like `MOBI 122226-4T.xlsx`, suffixes like `122126-4I_Acme_Wireless.xlsx`, or standalone names like `Acme Wireless Bids.xlsx`), confirms the match on screen, and saves the bids alongside platform bids so everything aggregates together. Re-uploading a sheet from the same bidder for the same sale replaces their earlier offers on that sale.

### Stage 3: Batch-Scoped Bid Aggregation, Close/Reopen & Invisible Deductions (`/admin/bids`)
1. Every view on `/admin/bids`—KPIs, aggregated highest bids, individual customer sheets, offline uploads, and margin deductions—is strictly filtered to the **selected batch**.
2. Administrators can **Close Batch** (locking active bids and notifying customers) or **Reopen Batch** (unlocking locked bids back to editable status, auto-closing any other currently open batch in the auction, and notifying customers) directly from `/admin/bids` or `/admin/auctions`.
3. The Bid Aggregation table displays the canonical 9-column WESS header order used across the entire platform:
   `Listing Id` · `OEM` · `SKU` · `Description` · `Disposition` · `Quantity` · `Unit_Offer_Price` · `Code` (`N/A` by default) · `Sales Customer`, plus competing-bid inspection, tie/outlier badges, and per-bidder sheet previews/downloads.
4. When two customers submit the exact same highest price on a `Listing Id`, the **earliest submission timestamp** wins by default, flagged with a **Tie** indicator and an admin manual override option (`auction_item_tie_overrides`).
5. An administrator can assign any lot to any of its bidders, set the Verizon price of a lot by hand, and edit or remove any bidder's bids. The **winner rule** decides whether lots go to the highest original bid (default) or to the highest bid after commission.
6. Administrators can configure **fixed-dollar invisible deductions** (commission) auction-wide, per bid file (within the selected batch), or per bidder (`auction_bid_deductions`). The bidder's amount is used first, then the file's, then the auction's. Nothing is applied unless an administrator enters it:
   - Exported Verizon price (`Unit_Offer_Price`) = `Customer Highest Bid - Deduction`.
   - **Option A Safety Floor:** If `Customer Highest Bid <= Deduction`, the deduction is automatically skipped (`Applied Deduction = $0.00`, original bid preserved) and flagged with an amber warning badge.
   - The deducted dollar amount is stored invisibly so it is never exposed to customers and can be added back automatically once Verizon awards winners.

### Stage 4: Batch-Scoped Consolidated Exports & Winner Snapshots (`/admin/exports`)
1. Exports are scoped to the chosen auction and batch. Administrators configure reusable default export settings (file format `xlsx`/`csv`, excluded columns, include/exclude unbid rows, apply invisible deductions ON by default) and custom filename patterns supporting `{original_name}`, `{batch_code}`, and `{auction_code}`.
2. By default, exports output the exact canonical 9 columns (`Listing Id`, `OEM`, `SKU`, `Description`, `Disposition`, `Quantity`, `Unit_Offer_Price`, `Code`, `Sales Customer`) with internal calculation columns (such as `Customer Highest Bid`, `Invisible Deduction`, and `Estimated Margin`) excluded unless explicitly enabled.
3. Generating an export writes an immutable **`highest_bid_snapshots`** record per `Listing Id` capturing the winning customer, original customer bid, applied invisible deduction, and Verizon-submitted price.
4. Single-sale vendor layouts follow batch-coded filenames (prefixing `{BATCH_REF}_` whenever the batch has a `reference_code`):
   - **WESS File** (`{BATCH_REF}_{sale}-WESS.xlsx` or `{sale}-WESS.xlsx`): the 9-column WESS submission with net Verizon prices in `Unit_Offer_Price`, `N/A` (or source code) in `Code`, and the winning bidder's file/identifier in `Sales Customer`.
   - **Verizon Sheet** (`{BATCH_REF}_{sale}.xlsx` or `{sale}.xlsx`): Verizon's seven-column layout populated with final net offer prices.

### Stage 5: Multi-File Verizon Won-Bids Reconciliation & Continuous Learning (`/admin/results`, `/customer/history`)
1. Once Verizon returns its awarded Won-Bids workbook(s), the administrator selects the target auction and **batch** on `/admin/results` and uploads **one or multiple Won-Bids files** (`.xlsx`/`.csv`) in a single batch run. WessBids reconciles each file sequentially against that batch's `highest_bid_snapshots` and displays combined KPIs plus a per-file breakdown.
2. A lot is **won** when Verizon's `Unit Awarded Price` equals the submitted price, **lost** when it is higher or the lot is missing from the file, and **needs review** when it is lower. Any result can be corrected by hand.
3. WessBids attributes each won `Listing Id` to its winning customer, **adds the invisible deduction back** to restore the customer's actual agreed billing price, and generates downloadable batch-coded winner summaries (`{BATCH_REF}_all_winners_internal.xlsx`, `{BATCH_REF}_won_{customer}.xlsx`) using the canonical 9-column layout.
4. Each winner gets one **Award Invoice** per sale (`{bidder} Award {BATCH_REF}_{sale}.xlsx` or `{bidder} Award {sale}.xlsx`) billed at the customer's original offer price with live Excel `Line Total` and `TOTAL` formulas. Platform customers download their own invoices from `/customer/history`. The invoice date uses the admin-configured date or falls back to the date encoded in the sale code.
5. Both submitted bids and reconciled Verizon winning prices feed into `price_observations` and recalculate `price_profiles` so the Statistical Price Guard continuously sharpens its market ranges.

---

## 4. Application Route Map

### Public & Authentication Routes
| Route | Description |
| --- | --- |
| `/` | Single-screen split landing page with animated left-pane auth transitions and live 3D-tilted SVG bid-sheet preview. |
| `/login` | Split-screen sign-in view (auto-redirects authenticated users to their portal). |
| `/register` | Customer account self-registration (email, username, password, confirm password, Terms & Privacy dialogs). |
| `/verify-email` | Resend verification link auto-confirm, manual token verification, and resend form. |
| `/reset-password` | Request password reset via Resend or complete reset with single-use token. |

### Administrator Portal (`/admin/*`)
| Route | Description |
| --- | --- |
| `/admin/dashboard` | Operational KPIs, live/closing auctions, analytics charts, quick actions (including UI Components link), and full-width recent activity feed. |
| `/admin/auctions` | Auction creation, editing, batch management (with optional batch `reference_code` and Close/Reopen/Publish controls), lifecycle actions (publish, close, archive), and customer access allowlists. |
| `/admin/imports` | Single & multi-file workbook upload, worksheet extraction, interactive spreadsheet editor, column mapping templates, validation errors, batch-coded format conversion, and single or bulk confirm-to-inventory. |
| `/admin/bids` | Batch-scoped aggregated highest bids (9-column WESS header order), Close/Reopen batch controls, competing bid inspection, winner and price overrides, **Upload Client Bids** offline-sheet intake, per-bidder sheet editing and downloads, price outlier badges, and commission per auction, file, or bidder. |
| `/admin/exports` | Batch-scoped WESS file, Verizon sheet, consolidated & per-customer CSV/Excel export builder with `{batch_code}` file naming, column exclusion checkboxes, saved default settings, and winner snapshot downloads. |
| `/admin/results` | Batch-scoped single & multi-file Verizon Won-Bids upload matcher, automatic deduction add-back, per-customer winner breakdown, result corrections, sale details, and batch-coded Award Invoices. |
| `/admin/customers` | Customer & admin user creation (role selector), search/filter, status transitions (suspend/reactivate), session revocation, password reset triggers, and bidder names (including offline bidders). |
| `/admin/audit-logs` | Searchable, filterable immutable audit log explorer with category summaries, forensic detail drawer, and CSV/Excel export. |
| `/admin/settings` | Admin profile, password/session management, and Statistical Price Guard threshold & learned profile controls. |
| `/design-system` | Admin-protected live UI Component Library showcase (`RoleGuard allowedRole="admin"`). |

### Customer Portal (`/customer/*`)
| Route | Description |
| --- | --- |
| `/customer/dashboard` | Live customer KPI summary, active authorized auctions, recent bid activity, and quick links to bid sheets. |
| `/customer/auctions` | Authorized live and recently closed auction directory with countdowns and sheet counts. |
| `/customer/items` | Searchable published inventory catalog with faceted filtering by batch, category, and grade. |
| `/customer/bulk-bidding` | Primary Excel-sheet bidding workspace targeting the newest open batch, with multi-file tabs, canonical 9-column sheet layout, draft autosave, offline price import, real-time Price Guard warnings, live batch open/close synchronization via the header `NotificationBell`, and single/bulk submission. |
| `/customer/my-bids` | Submitted bid files (batch-coded downloads with `Sales Customer` & `Code` columns), itemized bid list, revision history, and pre-close withdrawal. |
| `/customer/history` | Complete personal auction history, won/lost/pending outcomes, total won spend, Award Invoice downloads, and CSV/Excel history export. |
| `/customer/settings` | Customer profile, password change, active session revocation, and Light/Dark/System theme preferences. |
