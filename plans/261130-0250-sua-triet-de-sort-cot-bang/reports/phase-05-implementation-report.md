# Phase 5: Grouped-report call sites (implementation report)

Date: 2026-11-30. Branch: `fix/sua-triet-de-sort-cot-bang`. Nothing was committed.

Every file in the phase table now calls `useGroupedSortableRows` with a group path and an explicit `groupOrder`. No call site still relies on the hook's default.

## Per file

| File | groupPath | groupOrder | Group-label columns |
|---|---|---|---|
| `components/ledger/detail-report-table.tsx` | `[entityId, partyId]` | `by-aggregate` | `entityName` (Chủ thể, `groupLevel: 1`), `partyName` (NCC / Đội thi công, `groupLevel: 2`). Both headers are now `SortableTableHead`. |
| `components/tai-chinh/obligation-report-table.tsx` | `[category]` | `by-aggregate` | none |
| `app/(app)/du-an/[id]/du-toan/du-toan-client.tsx` | `[categoryTreeId]` | `fixed` | none |
| `app/(app)/du-an/[id]/du-toan-dieu-chinh/du-toan-dieu-chinh-client.tsx` | `[categoryTreeId]` | `fixed` | none |
| `app/(app)/du-an/[id]/can-doi-vat-tu/can-doi-vat-tu-client.tsx` | `[category:id, material:id \| row:id]` | `["fixed", "by-aggregate"]` | Text columns use `groupLevel: 2`. |
| `app/(app)/du-an/[id]/dinh-muc/dinh-muc-client.tsx` | `[category:id, material:id \| row:id]` | `["fixed", "by-aggregate"]` | Text columns and `% Đã dùng` use `groupLevel: 2`. |
| `app/(app)/sl-dt/chi-tieu/chi-tieu-client.tsx` | `[phaseCode, groupCode]` | `fixed` | none |
| `app/(app)/sl-dt/tien-do-nop-tien/payment-plan-client.tsx` | `[phaseCode, groupCode]` | `fixed` | none |
| `app/(app)/sl-dt/tien-do-xd/tien-do-xd-client.tsx` | `[phaseCode, groupCode]` | `fixed` | none |
| `components/sl-dt/sortable-doanh-thu-report-table.tsx` | `[phaseCode, groupCode]` | `fixed` | none |
| `components/sl-dt/sortable-san-luong-report-table.tsx` | `[phaseCode, groupCode]` | `fixed` | none |

New pure helpers:

- `lib/sl-dt/grouped-sort.ts` holds `slDtGroupPath`, `SL_DT_GROUP_ORDER` and `placeSortedLots`. `placeSortedLots` is the per-group slot merge that chi-tieu already used; doanh thu and sản lượng now use it too.
- `lib/du-an/grouped-report-sort.ts` holds `categoryTreeId`, `CATEGORY_GROUP_ORDER`, `materialBlockGroupPath`, `MATERIAL_BLOCK_GROUP_ORDER`, `materialBlockSortColumn` and `clusterMaterialBlocks`. `clusterMaterialBlocks` replaces two identical copies of the block-clustering loop.
- `lib/du-an/dinh-muc-sort-columns.ts` holds `buildDinhMucSortColumns`.

`project-debt-pivot-table.tsx` was not changed. The phase file says its behaviour is already correct, and moving it would need a proof that each group total equals the sum of its children. It was skipped under YAGNI.

## Decisions beyond the literal spec

1. **Text columns on the block screens.** With the path `[category, material|row]`, every ungrouped row is a one-row group. The engine never moves groups on a text column, so sorting Mã, Tên, ĐVT, Trạng thái or Cờ would have left the ungrouped rows where they were. That is a regression from today. These columns therefore set `groupLevel: 2`:
   - Units inside a hạng mục (blocks and single rows) are ordered by label, and the hạng mục stay fixed.
   - In Cân đối vật tư, a block's label is its first row, and its members keep their order.
   - The `groupOrder` values in the binding table are unchanged.
2. **Định mức.** A block is drawn as a NHÓM row that shows group values, so the block sorts by what that row shows:
   - **Money columns** use `by-aggregate`. The sum equals the NHÓM value, and members are sorted inside the block.
   - **Quantity columns** also use `by-aggregate`. For a mixed-unit group the NHÓM row shows "—", so its members count as empty and the block sorts last.
   - **% Đã dùng** is a ratio, not a sum. With `by-aggregate` a block showing 30 % could have been placed by 90 % + 10 %. It now sorts by the group % at `groupLevel: 2`, so members keep their order.
   - **Text columns** sort by the NHÓM row's label: "NHÓM", the group name, the group unit or "hỗn hợp", and the group flag.
   - A row whose material group is missing from the rollup is drawn on its own, so it also sorts on its own.
3. **Rows rebuilt into groups after sorting.**
   - `buildCategoryTree` regroups rows by `categoryId`. Rows from several deleted categories, all shown in "Không xác định", would have been split again into one run per category. `categoryTreeId` maps every unknown category to one tree id, and that id is used for both the sort and the tree. The sources are ordered by `categoryId`, so the default view does not change.
   - Ledger `buildGroups` and the obligation `categoryBlocks` build groups in first-appearance order. They keep the engine's contiguous groups whole and in order, which the tests check.
4. **Obligation default order.** The server orders rows by category code (bao_hiem, khac, thue). Rows are now put into block order (Thuế, Bảo hiểm, Khác) before the hook, and the table renders blocks in the sorted order. That lets money columns move the blocks. Unknown categories stay hidden, as before.

## Subtotal parity

| Report | Subtotal source | Engine total | Proof |
|---|---|---|---|
| Ledger detail | Server `computeSubtotals(rows)` over the same `rows` passed to the table (both pages pass `rows` and `subtotals` from one service result), as Decimal sums of `toFixed(0)` strings. | `Number(string)` summed over the same rows and fields. Exact below 2^53. | The test sums subtotals the server's way with BigInt. For all 8 money columns, in both directions, chủ thể order and NCC order within each chủ thể are monotone in those subtotals. |
| Obligation | `obligationTotals(catRows)` (`Number`), the displayed function. | Same accessor (`Number` of the decimal string) over the same rows. | For 4 columns × 2 directions, block order is monotone in `obligationTotals`. |
| Định mức | NHÓM row values from `rollupNormByGroup`. | See decision 2. | For 7 numeric columns × 2 directions, the value shown per unit is monotone within each hạng mục. For the same-unit group, the sum of the column accessor equals the NHÓM value for all 6 additive columns. |
| Dự toán, Dự toán điều chỉnh, SL-DT | n/a | Groups are `fixed`, so no total is used. | The SL-DT test checks that subtotal rows keep their index and identity in all three states. |
| Cân đối vật tư | No block subtotal row. The hạng mục subtotal comes from the server and the level is fixed. | n/a | n/a |

## Verification

- `npx tsc --noEmit -p .` reports no errors in owned or new files. The only errors are in `test/unit/dt-hd-tt-screen-sort.test.ts:105` and `test/unit/hd-tt-screen-table.test.ts:40` (missing `sort` / `onToggleSort` props). Those belong to the concurrent DT-HĐ-TT phase.
- `npx eslint <19 changed/new files>` is clean.
- `npx vitest run --project unit lib/table lib/du-an lib/sl-dt test/unit/ledger-detail-report-sort.test.ts test/unit/obligation-report-sort.test.ts` passed: 56 files, 618 tests.
- New tests: 27 cases across 5 files.
  - `lib/du-an/__tests__/grouped-report-sort.test.ts`: 8 cases
  - `lib/du-an/__tests__/dinh-muc-sort-columns.test.ts`: 7 cases
  - `lib/sl-dt/__tests__/grouped-sort.test.ts`: 3 cases
  - `test/unit/ledger-detail-report-sort.test.ts`: 6 cases
  - `test/unit/obligation-report-sort.test.ts`: 3 cases
- Full `npx vitest run --project unit`: 2 failures, both in DT-HĐ-TT screen tests (`hd-tt-screen-table`, `dt-hd-tt-screen-sort`). Neither touches the files in this phase.
- No browser checks were run (no dev server, per the constraints). The phase's dev checks are still open.

## Limitations

- **Cân đối vật tư, non-additive columns.** On %HĐ, %SL, unit prices and price differences, a material block moves by the sum of its members, which is not a meaningful number for those columns. There is no block subtotal row to match instead. A real fix needs an optional per-column group value in `lib/table/group-sort.ts`, which this phase does not own.
- **Members inside a block on label-ordered columns.** On Cân đối text columns and on Định mức text and % columns, the members keep their source order.
- **Định mức remaining quantity.** The engine sums Σ(qty − actual), while the NHÓM row shows Σqty − Σactual. They are equal in exact arithmetic but can differ in the last float bit for fractional quantities.
