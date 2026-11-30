# Sort coverage manifest

Repo: `ngoquyen-erp` (branch `fix/sua-triet-de-sort-cot-bang`, uncommitted working tree). Paths below are repo-relative. Date: 2026-11-30.

## 1. Population (reproducible)

Run from repo root. Counts are rg hit lines over `*.tsx`.

| Pattern | Command | app | components | Notes |
|---|---|---|---|---|
| `<DataTable` | `rg -n "<DataTable" app components -g "*.tsx"` | 18 | 1 | 19 render sites |
| `<DataGrid` | `rg -n "<DataGrid" app components -g "*.tsx"` | 21 | 10 | 2 of the 10 are `<DataGridColumn` type lines (`components/ledger-grid/opening-grid.tsx:100`, `transaction-grid.tsx:151`). 29 render sites |
| `<table` | `rg -n "<table(\s\|>)" app components -g "*.tsx"` | 39 | 20 | `components/ui/table.tsx:13` excluded, so 58 |
| `<Table` | `rg -n "<Table(\s\|>)" app components -g "*.tsx"` | 5 | 1 | 6 (`components/data-table/table-shell.tsx:102` is the shared shell) |
| `ReportTable` JSX | `rg -n "<ReportTable" app components -g "*.tsx"` | | | 9 usages (6 print, 3 screen) |
| `SourceList` JSX | `rg -n "<SourceList\b" app components -g "*.tsx"` | | | 6 usages, each renders `SourceListTable` |

Total rendered-table occurrences listed below: 127 (19 + 29 + 58 + 6 + 9 + 6).

Wrapper usages: `components/data-table.tsx` `DataTable` dispatches to legacy (kind-based) or enhanced (`resourceSpec.sortable`) mode. `app/(app)/admin/import/[runId]/cutover-review-ui.tsx:68` `DataTable` sorts every column via `useSortableRows`. `components/du-an/dt-hd-tt/report-bits.tsx:38` `ReportTable` holds no sort state; the caller sorts. `SourceListTable` is at `app/(app)/du-an/[id]/hop-dong/[contractId]/contract-source-list-table.tsx:71`.

Sort-rule evidence: `lib/table/derive-spec.ts:108` skips columns without `kind`. `components/data-table/table-shell.tsx:108` uses `sortableKeys` in enhanced mode. `components/data-grid/data-grid.tsx:100` treats columns as sortable unless `sortable === false`; no caller sets it.

## 2. Occurrences

Legend: PASS = sortable by a mechanism. EXCLUDED = legitimate exclusion. GAP = list of data rows or columns a user would want to sort, not sortable. WRAPPER = shared implementation, counted by its callers.

### 2a. `<DataTable` (19)

| file:line | purpose | mechanism | status |
|---|---|---|---|
| app/(app)/admin/import/[runId]/cutover-review-dates-verification.tsx:81 | V1 date verification | DataTable wrapper (cutover-review-ui, useSortableRows) | PASS |
| app/(app)/admin/import/[runId]/cutover-review-mapping.tsx:217 | mapping keys | DataTable wrapper (useSortableRows) | PASS |
| app/(app)/admin/import/[runId]/cutover-review-pairs.tsx:153 | NCC x công trình pairs | DataTable wrapper (useSortableRows) | PASS |
| app/(app)/admin/import/[runId]/cutover-review-post-cutover.tsx:67 | round items | DataTable wrapper (useSortableRows) | PASS |
| app/(app)/admin/import/[runId]/cutover-review-post-cutover.tsx:119 | pickups after cutover | DataTable wrapper (useSortableRows) | PASS |
| app/(app)/admin/import/[runId]/cutover-review-post-cutover.tsx:121 | payments after cutover | DataTable wrapper (useSortableRows) | PASS |
| app/(app)/admin/import/[runId]/cutover-review-post-cutover.tsx:163 | diagnostic rows | DataTable wrapper (useSortableRows) | PASS |
| app/(app)/admin/import/[runId]/cutover-review-post-cutover.tsx:193 | delivery summary | DataTable wrapper (useSortableRows) | PASS |
| app/(app)/admin/import/[runId]/dt-hd-tt-review-sections.tsx:41 | NCC mapping (DT-HD-TT) | DataTable wrapper (useSortableRows) | PASS |
| app/(app)/admin/import/[runId]/dt-hd-tt-review-sections.tsx:98 | dự toán changes | DataTable wrapper (useSortableRows) | PASS |
| app/(app)/admin/import/[runId]/dt-hd-tt-review-sections.tsx:122 | checklist | DataTable wrapper (useSortableRows) | PASS |
| app/(app)/du-an/du-an-list-client.tsx:95 | project list | DataTable+ResourceSpec DU_AN_SPEC (server) | PASS |
| app/(app)/master-data/contractors/contractors-client.tsx:55 | contractors | DataTable+ResourceSpec CONTRACTOR_SPEC (server) | PASS |
| app/(app)/master-data/entities/entities-client.tsx:55 | legal entities | DataTable+ResourceSpec ENTITY_SPEC (server) | PASS |
| app/(app)/master-data/items/items-client.tsx:55 | items | DataTable+ResourceSpec ITEM_SPEC (server) | PASS |
| app/(app)/master-data/projects/projects-client.tsx:174 | projects | DataTable+ResourceSpec PROJECT_SPEC (server) | PASS (column GAP: entityId, see G4) |
| app/(app)/master-data/projects/[id]/project-detail-client.tsx:125 | hạng mục (categories) | DataTable legacy (kind-based, client) | PASS |
| app/(app)/master-data/suppliers/suppliers-client.tsx:56 | suppliers | DataTable+ResourceSpec SUPPLIER_SPEC (server) | PASS |
| components/tai-chinh/loan-list-client.tsx:146 | loans | DataTable+ResourceSpec LOAN_SPEC (server, _pending via LOAN_COMPUTED_SORTS) | PASS |

### 2b. `<DataGrid` render sites (29)

All use DataGrid (client, sortable columns by default). No column sets `sortable: false`.

| file:line | purpose | mechanism | status |
|---|---|---|---|
| app/(app)/__demo/data-grid/page.tsx:97 | demo grid | DataGrid | EXCLUDED (demo route, not a business table) |
| app/(app)/du-an/[id]/dong-tien-3-ben/dong-tien-3-ben-client.tsx:237 | dòng tiền 3 bên | DataGrid | PASS |
| app/(app)/du-an/[id]/dt-hd-tt/chi-thuc-te/chi-thuc-te-client.tsx:159 | chi thực tế | DataGrid | PASS |
| app/(app)/du-an/[id]/dt-hd-tt/dau-moi/dau-moi-client.tsx:224 | đầu mối | DataGrid | PASS |
| app/(app)/du-an/[id]/dt-hd-tt/dau-moi/dau-moi-suppliers.tsx:220 | NCC đầu mối | DataGrid | PASS |
| app/(app)/du-an/[id]/dt-hd-tt/hoa-don/hoa-don-client.tsx:179 | hóa đơn | DataGrid | PASS |
| app/(app)/du-an/[id]/dt-hd-tt/ma-nhom/ma-nhom-client.tsx:174 | mã nhóm | DataGrid | PASS |
| app/(app)/du-an/[id]/dt-hd-tt/thuc-te-nhap/thuc-te-nhap-client.tsx:166 | thực tế nhập | DataGrid | PASS |
| app/(app)/du-an/[id]/giao-dich/giao-dich-client.tsx:319 | giao dịch | DataGrid | PASS |
| app/(app)/du-an/[id]/giao-dich/ledger-rows-client.tsx:111 | dòng sổ | DataGrid | PASS |
| app/(app)/du-an/[id]/nghiem-thu/nghiem-thu-client.tsx:250 | nghiệm thu | DataGrid | PASS |
| app/(app)/du-an/[id]/phat-sinh/phat-sinh-client.tsx:302 | phát sinh (công nợ) | DataGrid | PASS |
| app/(app)/du-an/[id]/tien-do/tien-do-client.tsx:260 | tiến độ | DataGrid | PASS |
| app/(app)/sl-dt/cau-hinh/cau-hinh-client.tsx:76 | cấu hình điểm | DataGrid | PASS |
| app/(app)/sl-dt/danh-muc-lo/lot-catalog-client.tsx:129 | danh mục lô | DataGrid | PASS |
| app/(app)/sl-dt/nhap-thang-moi/tab-chi-tieu.tsx:113 | chỉ tiêu nhập tháng | DataGrid | PASS |
| app/(app)/sl-dt/nhap-thang-moi/tab-doanh-thu.tsx:103 | doanh thu nhập tháng | DataGrid | PASS |
| app/(app)/sl-dt/nhap-thang-moi/tab-san-luong.tsx:84 | sản lượng nhập tháng | DataGrid | PASS |
| app/(app)/sl-dt/nhap-thang-moi/tab-tien-do-xd.tsx:76 | tiến độ XD nhập tháng | DataGrid | PASS |
| app/(app)/tai-chinh/phan-loai-giao-dich/phan-loai-giao-dich-client.tsx:154 | phân loại giao dịch | DataGrid | PASS |
| app/(app)/vat-tu-ncc/[supplierId]/thang/thang-grid.tsx:65 | vật tư theo tháng | DataGrid | PASS |
| components/ledger-grid/opening-grid.tsx:165 | số dư đầu kỳ | DataGrid | PASS |
| components/ledger-grid/transaction-grid.tsx:238 | giao dịch sổ | DataGrid | PASS |
| components/tai-chinh/journal-grid-client.tsx:201 | sổ nhật ký | DataGrid | PASS |
| components/tai-chinh/loan-payment-schedule.tsx:141 | lịch trả vay | DataGrid | PASS |
| components/tai-chinh/obligation-period-matrix-client.tsx:181 | nghĩa vụ theo kỳ | DataGrid | PASS |
| components/tai-chinh/obligation-txn-grid-client.tsx:98 | giao dịch nghĩa vụ | DataGrid | PASS |
| components/tai-chinh/obligation-type-grid-client.tsx:92 | loại nghĩa vụ | DataGrid | PASS |
| components/vat-tu-ncc/delivery-grid.tsx:310 | phiếu giao | DataGrid | PASS |

### 2c. Raw `<table>` (58, components/ui/table.tsx excluded)

| file:line | purpose | mechanism | status |
|---|---|---|---|
| app/(app)/admin/import/[runId]/cutover-review-ui.tsx:88 | DataTable wrapper body | useSortableRows | WRAPPER (PASS) |
| app/(app)/admin/import/[runId]/page.tsx:141 | import errors | ServerSortableTableHead (URL) | PASS |
| app/(app)/admin/import/page.tsx:56 | import runs | ServerSortableTableHead (URL) | PASS |
| app/(app)/admin/nguoi-dung/user-grants-client.tsx:89 | user grants | useSortableRows | PASS |
| app/(app)/admin/permissions/modules/module-permission-grid.tsx:217 | module permissions | useSortableRows | PASS |
| app/(app)/admin/permissions/projects/project-permission-panel.tsx:246 | project permissions | useSortableRows | PASS |
| app/(app)/admin/permissions/roles/roles-client.tsx:85 | roles | useSortableRows | PASS |
| app/(app)/admin/phong-ban/department-client.tsx:208 | departments | useSortableRows | PASS |
| app/(app)/admin/phong-ban/department-client.tsx:271 | users in department | useSortableRows | PASS |
| app/(app)/cong-no-vt/tong-hop-cong-trinh/project-debt-pivot-table.tsx:74 | debt pivot | useSortableRows | PASS |
| app/(app)/du-an/[id]/can-doi-vat-tu/can-doi-vat-tu-client.tsx:208 | member transactions panel | useSortableRows | PASS |
| app/(app)/du-an/[id]/can-doi-vat-tu/can-doi-vat-tu-client.tsx:755 | Top 10 invoice worklist (no header row) | none | GAP (G1) |
| app/(app)/du-an/[id]/can-doi-vat-tu/can-doi-vat-tu-client.tsx:841 | grouped material balance | useGroupedSortableRows | PASS |
| app/(app)/du-an/[id]/cong-no/cong-no-client.tsx:119 | supplier debt | useSortableRows | PASS |
| app/(app)/du-an/[id]/dinh-muc/dinh-muc-client.tsx:384 | định mức | useGroupedSortableRows | PASS |
| app/(app)/du-an/[id]/dt-hd-tt/anh-xa/anh-xa-key-table.tsx:121 | ánh xạ keys | custom sortAnhXaRows + SortableTableHead (parent state) | PASS |
| app/(app)/du-an/[id]/dt-hd-tt/anh-xa/anh-xa-orphans.tsx:66 | orphan rows | useSortableRows | PASS |
| app/(app)/du-an/[id]/dt-hd-tt/anh-xa/anh-xa-source-lines.tsx:56 | source lines | useSortableRows | PASS |
| app/(app)/du-an/[id]/du-toan-dieu-chinh/du-toan-dieu-chinh-client.tsx:156 | dự toán điều chỉnh | useGroupedSortableRows | PASS |
| app/(app)/du-an/[id]/du-toan/du-toan-client.tsx:384 | dự toán | useGroupedSortableRows | PASS |
| app/(app)/sl-dt/chi-tieu/chi-tieu-client.tsx:339 | chỉ tiêu | useGroupedSortableRows | PASS |
| app/(app)/sl-dt/tien-do-nop-tien/payment-plan-client.tsx:58 | kế hoạch nộp tiền | useGroupedSortableRows | PASS |
| app/(app)/sl-dt/tien-do-xd/tien-do-xd-client.tsx:40 | tiến độ XD | useGroupedSortableRows | PASS |
| app/(app)/tai-chinh/bao-cao-thanh-khoan/page.tsx:73 | balances | ServerSortableTableHead (balanceSort) | PASS |
| app/(app)/tai-chinh/bao-cao-thanh-khoan/page.tsx:141 | forecast | ServerSortableTableHead (forecastSort) | PASS |
| app/(app)/thanh-toan/ke-hoach/[id]/round-detail-client.tsx:327 | round detail | useSortableRows | PASS |
| app/(app)/thanh-toan/ke-hoach/round-list-client.tsx:106 | rounds | useSortableRows | PASS |
| app/(app)/thanh-toan/tong-hop/tong-hop-client.tsx:161 | tổng hợp | useSortableRows | PASS |
| app/(app)/van-hanh/phieu-phoi-hop/list-client.tsx:138 | phiếu phối hợp list | SortHeader (URL, server allowedSorts) | PASS |
| app/(app)/van-hanh/phieu-phoi-hop/thong-ke-sla/page.tsx:192 | SLA summary | custom SortHead (URL summarySort) | PASS |
| app/(app)/van-hanh/phieu-phoi-hop/thong-ke-sla/page.tsx:214 | SLA detail | custom SortHead (URL detailSort) | PASS |
| app/(app)/vat-tu-ncc/[supplierId]/bao-gia/bao-gia-client.tsx:247 | báo giá | useSortableRows | PASS |
| app/(app)/vat-tu-ncc/[supplierId]/chot-ky/chot-ky-client.tsx:236 | chốt kỳ | useSortableRows | PASS |
| app/(app)/vat-tu-ncc/[supplierId]/doi-chieu/[reconciliationId]/page.tsx:173 | layHang reconciliation rows | ServerSortableTableHead (URL) + in-memory sort, disabled when signed | GAP (G2) |
| app/(app)/vat-tu-ncc/[supplierId]/doi-chieu/doi-chieu-client.tsx:133 | đối chiếu list | useSortableRows | PASS |
| app/(app)/vat-tu-ncc/[supplierId]/kiem-tra-khop/kiem-tra-khop-client.tsx:116 | orphan deliveries | useSortableRows | PASS |
| app/(app)/vat-tu-ncc/[supplierId]/kiem-tra-khop/kiem-tra-khop-client.tsx:144 | orphan events | useSortableRows | PASS |
| app/(app)/vat-tu-ncc/[supplierId]/kiem-tra-khop/kiem-tra-khop-client.tsx:172 | mismatches | useSortableRows | PASS |
| app/(app)/vat-tu-ncc/[supplierId]/thanh-toan/thanh-toan-client.tsx:353 | thanh toán | useSortableRows | PASS |
| components/vat-tu-ncc/project-pair-table.tsx:74 | NCC x công trình pairs | useSortableRows | PASS |
| components/vat-tu-ncc/material-project-table.tsx:45 | material x project | useSortableRows | PASS |
| components/van-hanh/member-table.tsx:34 | members | useSortableRows | PASS |
| components/sl-dt/sortable-doanh-thu-report-table.tsx:57 | báo cáo doanh thu | useGroupedSortableRows | PASS |
| components/sl-dt/sortable-san-luong-report-table.tsx:53 | báo cáo sản lượng | useGroupedSortableRows | PASS |
| components/tai-chinh/expense-filter-client.tsx:186 | expense journal | SortHeader (URL, server allowedSorts) | PASS |
| components/tai-chinh/cash-account-client.tsx:106 | cash accounts | useSortableRows | PASS |
| components/tai-chinh/pr-client.tsx:346 | PR list | useSortableRows | PASS |
| components/tai-chinh/loan-due-list-card.tsx:60 | loans due | useSortableRows | PASS |
| components/tai-chinh/obligation-report-table.tsx:97 | obligation report | useGroupedSortableRows | PASS |
| components/ledger/monthly-report.tsx:85 | monthly report | useSortableRows | PASS |
| components/ledger/detail-report-table.tsx:187 | detail report (cong-no-nc, cong-no-vt chi-tiet) | useGroupedSortableRows | PASS |
| components/ledger/debt-matrix.tsx:118 | debt matrix (cong-no-vt tong-hop) | useSortableRows | PASS |
| components/du-an/dt-hd-tt/dt-hd-screen.tsx:135 | DT-HD summary by block | useSortableRows (block-level) | PASS (column GAP G5) |
| components/du-an/dt-hd-tt/dt-hd-screen-block.tsx:187 | nested groups and lines inside an expanded block | none | GAP (G3) |
| components/du-an/dt-hd-tt/dt-hd-screen-part-b.tsx:37 | part B table | useSortableRows | PASS |
| components/du-an/dt-hd-tt/hd-tt-screen-table.tsx:177 | HĐ-TT screen | SortableTableHead + custom sortHdTtGroups (parent state) | PASS (column notes G6) |
| components/du-an/dt-hd-tt/report-bits.tsx:41 | ReportTable body | WRAPPER (sort supplied by caller) | WRAPPER |
| components/du-an/dt-hd-tt/tong-quan-over-budget-table.tsx:44 | over-budget table | useSortableRows | PASS |

### 2d. Raw `<Table>` shadcn (6)

| file:line | purpose | mechanism | status |
|---|---|---|---|
| app/(app)/du-an/[id]/hop-dong/[contractId]/contract-scan-section.tsx:167 | contract scan list | useSortableRows | PASS |
| app/(app)/du-an/[id]/hop-dong/[contractId]/contract-source-list-table.tsx:77 | SourceListTable body | useSortableRows | WRAPPER (PASS) |
| app/(app)/du-an/[id]/hop-dong/[contractId]/contract-unfulfilled-section.tsx:31 | unfulfilled figures, fixed labels, 2 value columns | none | EXCLUDED (fixed-label summary) |
| app/(app)/du-an/[id]/hop-dong/hoa-don-cdt/hoa-don-cdt-client.tsx:164 | CĐT invoices | useSortableRows | PASS |
| app/(app)/du-an/[id]/hop-dong/hop-dong-client.tsx:162 | contracts | useSortableRows | PASS |
| components/data-table/table-shell.tsx:102 | DataTable shell body | sortableKeys / SortHeader (enhanced) or onSortChange (legacy) | WRAPPER (PASS) |

### 2e. Wrapper call sites

| file:line | purpose | mechanism | status |
|---|---|---|---|
| components/du-an/dt-hd-tt/dt-hd-view.tsx:67 | print view DT-HD | ReportTable, print slot | EXCLUDED (print-only) |
| components/du-an/dt-hd-tt/dt-hd-view.tsx:119 | print view DT-HD second table | ReportTable, print slot | EXCLUDED (print-only) |
| components/du-an/dt-hd-tt/dt-tt-view.tsx:25 | print view DT-TT | ReportTable, print slot | EXCLUDED (print-only) |
| components/du-an/dt-hd-tt/dt-tt-view.tsx:96 | print view DT-TT | ReportTable, print slot | EXCLUDED (print-only) |
| components/du-an/dt-hd-tt/dt-tt-view.tsx:126 | print view DT-TT | ReportTable, print slot | EXCLUDED (print-only) |
| components/du-an/dt-hd-tt/hd-tt-view.tsx:60 | print view HĐ-TT | ReportTable, print slot | EXCLUDED (print-only) |
| components/du-an/dt-hd-tt/dt-tt-screen.tsx:126 | DT-TT Phần I | ReportTable + SortHeadRow + dt-tt-screen-sort.ts (custom, parent state) | PASS |
| components/du-an/dt-hd-tt/dt-tt-screen.tsx:173 | DT-TT Phần II | ReportTable + SortHeadRow + custom | PASS |
| components/du-an/dt-hd-tt/dt-tt-screen.tsx:201 | DT-TT Phần III | ReportTable + SortHeadRow + custom | PASS |
| app/(app)/du-an/[id]/hop-dong/[contractId]/contract-source-lists.tsx:62 | Lũy kế nghiệm thu | SourceList to SourceListTable (useSortableRows) | PASS |
| app/(app)/du-an/[id]/hop-dong/[contractId]/contract-source-lists.tsx:68 | Hóa đơn đã xuất | SourceList to SourceListTable | PASS |
| app/(app)/du-an/[id]/hop-dong/[contractId]/contract-source-lists.tsx:74 | Đã nhận từ CĐT | SourceList to SourceListTable | PASS |
| app/(app)/du-an/[id]/hop-dong/[contractId]/contract-source-lists.tsx:115 | Lấy hàng | SourceList to SourceListTable | PASS |
| app/(app)/du-an/[id]/hop-dong/[contractId]/contract-source-lists.tsx:121 | Lấy hóa đơn | SourceList to SourceListTable | PASS |
| app/(app)/du-an/[id]/hop-dong/[contractId]/contract-source-lists.tsx:129 | Chuyển tiền | SourceList to SourceListTable | PASS |

## 3. Print-only views (excluded by design)

- `components/du-an/dt-hd-tt/dt-hd-view.tsx` (2 tables), `dt-tt-view.tsx` (3), `hd-tt-view.tsx` (1). Rendered only in the `print` slot of `ReportPageLayout` (`components/du-an/dt-hd-tt/report-bits.tsx:103`, `hidden print:block`).

## 4. GAP list and resolution (30/11/2026)

Resolution: G4 fixed; G1, G2, G3, G5 and G6 are documented exclusions.

- G1 excluded: a top-10 ranking widget without a header row; its order is its meaning.
- G2 excluded: the frozen copy of a signed reconciliation is a signed document and shows rows exactly as signed. The month view of the same data stays sortable.
- G3 excluded: hierarchical detail (lines with invoices under each line); the block's summary row is the sort unit, as planned in phase 7.
- G4 fixed: sort key `entity.name` in `PROJECT_SPEC`, sorted in memory by the displayed entity name (`PROJECT_COMPUTED_SORTS`); unassigned projects last.
- G5 excluded: a set of count badges per row, with no single value to order by.
- G6 excluded: sorting by a column the user is typing into would move the row mid-edit.

Findings as reported:

- **G1** `app/(app)/du-an/[id]/can-doi-vat-tu/can-doi-vat-tu-client.tsx:755` — Top 10 invoice worklist. Ranked list of records, no header row, no sort. Strict GAP.
- **G2** `app/(app)/vat-tu-ncc/[supplierId]/doi-chieu/[reconciliationId]/page.tsx:173` — reconciliation rows. Sort is disabled when the period is signed (`frozen`, line 108; comment says the frozen copy is not sortable). Intentional in code, but a list of rows, so it is a GAP. Decision needed.
- **G3** `components/du-an/dt-hd-tt/dt-hd-screen-block.tsx:187` — nested group and line table inside each expanded block. Sorts only the parent block (module doc says this is intentional). Strict GAP.
- **G4** `app/(app)/master-data/projects/projects-client.tsx:40` — column "Chủ thể" (`entityId`), injected at line 135. No `kind`, not in `PROJECT_SPEC.sortable`, so header is not sortable. Column-level GAP.
- **G5** `components/du-an/dt-hd-tt/dt-hd-screen.tsx:142` — column "Tình trạng dòng DT" in the sortable summary table has no sort. Column-level GAP.
- **G6** `components/du-an/dt-hd-tt/hd-tt-screen-table.tsx:195` — H / S editable input columns are unsortable. Module doc says this is intentional. Column-level GAP, documented exclusion. Decision needed.

## 5. Notes

- Stale comment, not a gap: `lib/tai-chinh/loans/table-spec.ts:60` says `_pending` has no kind, but line 62 sets `kind: "number"`. The loan column is sortable.
- Unverified: per-column coverage was checked by plain-header heuristic only (plain `<th>` beside sort heads was STT, action, group, or link cells). Row-level sort correctness is not verified here.