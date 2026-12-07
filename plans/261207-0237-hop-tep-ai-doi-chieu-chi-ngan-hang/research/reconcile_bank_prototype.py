"""Đối chiếu chi ngân hàng (TK 331 trong Sổ tiền gửi Ngân hàng, mã TCVN3) với thanh toán NCC trong ERP (bản dev).

Dùng: python -P reconcile_bank.py <bank.xlsx> <erp_dir> <out.xlsx> <dev_cutoff YYYY-MM-DD>
"""
import csv, sys, re, itertools, datetime as dt
from collections import defaultdict
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment
from tcvn3 import conv

bank_path, erp_dir, out_path, cutoff_s, source_label = sys.argv[1:6]
CUTOFF = dt.date.fromisoformat(cutoff_s)

# ── 1. Sổ ngân hàng: dòng chi có TK đối ứng 331x ─────────────────────────────
def parse_date(s):
    return dt.datetime.strptime(str(s).strip(), "%d/%m/%Y").date()

def classify(desc):
    """(nhóm, mã dự án ERP hoặc None, ghi chú) suy từ diễn giải."""
    d = desc.lower()
    if re.search(r"nộp tiền (điện|nước)|cọc tiền nước", d):
        return "Điện nước", ("TC" if "trại chuối" in d else "DCX - GT05|DCX" if "cây xanh" in d else None), ""
    material = re.search(r"trả tiền (vật tư|lđ|cước|thi công|lấy mẫu)|tạm ứng tiền theo hđ số 2606", d)
    if not material:
        return "Chi phí công ty / dịch vụ", None, ""
    if "hiệu bộ" in d:
        return "NCC công trình", "MNTC-GĐ2", ""
    if "nhà lớp học" in d or "trường mn trại chuối" in d:
        return "NCC công trình", "MNTC-GD1", ""
    if "cây xanh" in d:
        return "NCC công trình", "DCX - GT05|DCX", ("Gói 01 phá dỡ — ERP chỉ có dự án Gói 05 Dải cây xanh" if "phá dỡ" in d else "")
    if "tiên thanh" in d or "gt số 18" in d:
        if "sông hồng" in d and "việt úc" not in d:
            return "NCC công trình", "TL-SH", ""
        if "việt úc" in d and "sông hồng" not in d:
            return "NCC công trình", "TL-VU", ""
        return "NCC công trình", "TL-VU|TL-SH", "Gói 18 — diễn giải không nói Việt Úc hay Sông Hồng"
    if "ktx" in d:
        return "NCC công trình", "ĐHHP-KTX", ""
    if "trại chuối" in d:
        return "NCC công trình", "TC", ("Hạ tầng kỹ thuật — ERP gộp vào Trại Chuối" if "hạ tầng" in d else "")
    return "NCC công trình", None, "Không suy được công trình"

wb = openpyxl.load_workbook(bank_path, data_only=True)
ws = wb.worksheets[0]
bank = []
for r, row in enumerate(ws.iter_rows(min_row=10, values_only=True), 10):
    tk, chi = str(row[3]), row[8] or 0
    if not tk.startswith("331") or tk.startswith("3331") or not chi:
        continue
    desc = conv(row[2] or "").strip()
    group, proj, note = classify(desc)
    bank.append(dict(row=r, date=parse_date(row[0]), voucher=row[1], tk=tk, amount=int(round(chi)),
                     desc=desc, group=group, proj=proj, note=note, match=None))

# ── 2. ERP (bản dev) ─────────────────────────────────────────────────────────
def read_csv(name):
    with open(f"{erp_dir}/{name}", encoding="utf-8") as f:
        return list(csv.DictReader(f))

entities = {r["id"]: r["name"] for r in read_csv("erp_entities.csv")}
ledger = []
for r in read_csv("erp_ledger.csv"):
    ledger.append(dict(src="Sổ công nợ VT", id=int(r["id"]), date=dt.date.fromisoformat(r["date"]), proj=r["proj"],
                       sup=r["sup"], tt=int(round(float(r["tt"]))), hd=int(round(float(r["hd"]))),
                       content=(r["content"] + " " + r["note"]).strip(), entity=entities.get(r["entityId"], ""), used=False))
# Một lần trả bị ghi thành 2 dòng (TT-riêng + HĐ-riêng, cùng NCC × dự án × ngày × số tiền) → gộp thành một khoản
merged, by_key = [], defaultdict(list)
for x in ledger:
    by_key[(x["sup"], x["proj"], x["date"])].append(x)
for rows in by_key.values():
    tt_only = [x for x in rows if x["tt"] and not x["hd"]]
    hd_only = [x for x in rows if x["hd"] and not x["tt"]]
    if not tt_only or not hd_only:
        continue
    # TT là số thực trả (có thể trừ phần NCC hoàn), HĐ là số trả theo hóa đơn: cùng một lần chuyển khoản
    head, rest = tt_only[0], tt_only[1:] + hd_only
    head["tt"] = sum(x["tt"] for x in tt_only)
    head["hd"] = sum(x["hd"] for x in hd_only)
    for x in rest:
        x["merged"] = True
    ids = "+".join(str(x["id"]) for x in tt_only + hd_only)
    head["content"] = (head["content"] + f" [gộp dòng TT-riêng/HĐ-riêng #{ids}]").strip()
ledger = [x for x in ledger if not x.get("merged")]
pcp = []
for r in read_csv("erp_pcp.csv"):
    if float(r["bank"]) <= 0 or not r["date"]:
        continue
    pcp.append(dict(src="Chi tiền Dự án", id=int(r["id"]), date=dt.date.fromisoformat(r["date"]), proj=r["proj"],
                    sup=r["sup"], amount=int(round(float(r["bank"]))), section=r["section"], content=r["content"], used=False))

def proj_ok(bank_proj, erp_proj):
    return bank_proj is None or erp_proj in bank_proj.split("|")

FAMILIES = [{"TL-VU", "TL-SH", "TL-CDC"}, {"MNTC-GD1", "MNTC-GĐ2"}, {"TC", "TC-NDV", "CDV"}]

def cross_ok(b, x):
    """Khớp sang công trình khác chỉ khi cùng họ dự án, hoặc số tiền lẻ (khó trùng ngẫu nhiên)."""
    if b["amount"] % 1_000_000:
        return True
    return any(x["proj"] in f and any(p in f for p in (b["proj"] or "").split("|")) for f in FAMILIES)

# ── 3. Khớp với sổ công nợ: 1:1 theo dòng, rồi theo nhóm cùng NCC×dự án×ngày ───
def ledger_amounts(rows):
    tt, hd = sum(x["tt"] for x in rows), sum(x["hd"] for x in rows)
    return {a for a in (tt, hd) if a}

def try_match_ledger(b, window, same_project):
    best = None
    for x in ledger:
        if x["used"]:
            continue
        if same_project and not proj_ok(b["proj"], x["proj"]):
            continue
        if not same_project and (proj_ok(b["proj"], x["proj"]) or not cross_ok(b, x)):
            continue
        gap = abs((x["date"] - b["date"]).days)
        if gap <= window and b["amount"] in ledger_amounts([x]) and (best is None or gap < best[0]):
            best = (gap, [x])
    if best:
        return best
    # nhóm dòng TT-riêng / HĐ-riêng cùng NCC × dự án × ngày
    groups = defaultdict(list)
    for x in ledger:
        if not x["used"] and (proj_ok(b["proj"], x["proj"]) == same_project) and (same_project or cross_ok(b, x)):
            groups[(x["sup"], x["proj"], x["date"])].append(x)
    for (_, _, d), rows in groups.items():
        gap = abs((d - b["date"]).days)
        if len(rows) > 1 and gap <= window and b["amount"] in ledger_amounts(rows) and (best is None or gap < best[0]):
            best = (gap, rows)
    return best

def describe_ledger(rows):
    x = rows[0]
    ids = ",".join(str(r["id"]) for r in rows)
    return dict(src=x["src"], erp_date=x["date"], erp_proj=x["proj"], sup=x["sup"], entity=x["entity"],
                erp_amount=f"TT {sum(r['tt'] for r in rows):,} / HĐ {sum(r['hd'] for r in rows):,}",
                erp_ref=f"ledger #{ids}", erp_content=x["content"][:120])

targets = [b for b in bank if b["group"] == "NCC công trình"]
for window, same in [(0, True), (3, True), (10, True), (3, False)]:
    for b in targets:
        if b["match"]:
            continue
        hit = try_match_ledger(b, window, same)
        if hit:
            gap, rows = hit
            for r in rows:
                r["used"] = True
            status = "Đã ghi sổ công nợ" if same else "Đã ghi sổ công nợ — KHÁC công trình"
            b["match"] = dict(status=status, gap=gap, **describe_ledger(rows))

# N:1 — nhiều UNC cùng công trình cộng lại = một khoản trong sổ. ±3 ngày; hoặc ±35 ngày nếu tổng là số lẻ (khó trùng ngẫu nhiên)
for window in (3, 35):
    for x in [x for x in ledger if not x["used"]]:
        if window > 3 and not any(a % 1_000_000 for a in ledger_amounts([x])):
            continue
        cands = [b for b in targets if not b["match"] and proj_ok(b["proj"], x["proj"]) and abs((b["date"] - x["date"]).days) <= window]
        if len(cands) > 16:
            continue
        done = False
        for k in (2, 3, 4):
            for combo in itertools.combinations(cands, k):
                if sum(b["amount"] for b in combo) in ledger_amounts([x]):
                    x["used"] = True
                    for b in combo:
                        gap = abs((b["date"] - x["date"]).days)
                        b["match"] = dict(status="Đã ghi sổ công nợ (nhiều UNC gộp 1 dòng)", gap=gap, **describe_ledger([x]))
                    done = True
                    break
            if done:
                break

# 1:N — một UNC = tổng nhiều dòng sổ cùng NCC × công trình, ±3 ngày
for b in [b for b in targets if not b["match"]]:
    by_sup = defaultdict(list)
    for x in ledger:
        if not x["used"] and proj_ok(b["proj"], x["proj"]) and abs((x["date"] - b["date"]).days) <= 3:
            by_sup[x["sup"]].append(x)
    for sup, rows in by_sup.items():
        hit = None
        for k in range(2, min(5, len(rows)) + 1):
            for combo in itertools.combinations(rows, k):
                if b["amount"] in ledger_amounts(list(combo)):
                    hit = list(combo)
                    break
            if hit:
                break
        if hit:
            for r in hit:
                r["used"] = True
            b["match"] = dict(status="Đã ghi sổ công nợ (tách nhiều dòng)", gap=max(abs((r["date"] - b["date"]).days) for r in hit),
                              **describe_ledger(hit))
            break

# ── 4. Chưa có trong sổ công nợ: tìm ở trang Chi tiền Dự án ─────────────────
for window in (0, 3, 10):
    for b in targets:
        if b["match"]:
            continue
        best = None
        for p in pcp:
            gap = abs((p["date"] - b["date"]).days)
            if not p["used"] and proj_ok(b["proj"], p["proj"]) and p["amount"] == b["amount"] and gap <= window:
                if best is None or gap < best[0]:
                    best = (gap, p)
        if best:
            gap, p = best
            p["used"] = True
            b["match"] = dict(status="Chỉ có ở trang Chi tiền Dự án", gap=gap, src=p["src"], erp_date=p["date"], erp_proj=p["proj"],
                              sup=p["sup"], entity="", erp_amount=f"{p['amount']:,}", erp_ref=f"chi tiền #{p['id']} (mục {p['section']})",
                              erp_content=p["content"][:120])

for b in targets:
    if not b["match"]:
        status = "Chưa ghi nhận" if b["date"] <= CUTOFF else "Sau ngày dữ liệu ERP — có thể chưa kịp nhập"
        b["match"] = dict(status=status, gap="", src="", erp_date="", erp_proj="", sup="", entity="", erp_amount="", erp_ref="", erp_content="")
for b in bank:
    if not b["match"]:
        b["match"] = dict(status="Ngoài phạm vi (" + b["group"] + ")", gap="", src="", erp_date="", erp_proj="", sup="", entity="",
                          erp_amount="", erp_ref="", erp_content="")

# Gợi ý cho dòng còn treo: số gần bằng (±2%, ±10 ngày) hoặc tổng cùng ngày gần bằng tổng trong sổ (±1%)
def family(p):
    for f in FAMILIES:
        if p in f:
            return f
    return {p}

def fam_of_bank(b):
    out = set()
    for p in (b["proj"] or "").split("|"):
        if p:
            out |= family(p)
    return out

open_ledger = [x for x in ledger if not x["used"]]
open_bank = [b for b in targets if b["match"]["status"] in ("Chưa ghi nhận", "Sau ngày dữ liệu ERP — có thể chưa kịp nhập")]
for b in open_bank:
    fam, hints = fam_of_bank(b), []
    for x in open_ledger:
        a = max(x["tt"], x["hd"])
        if x["proj"] in fam and abs((x["date"] - b["date"]).days) <= 10 and a and abs(a - b["amount"]) <= 0.02 * b["amount"]:
            hints.append(f"Gần bằng: {x['sup']} {x['proj']} {x['date']:%d/%m} {a:,} (chênh {a - b['amount']:+,})")
    same_day = [o for o in open_bank if o["date"] == b["date"] and fam_of_bank(o) & fam]
    near = [x for x in open_ledger if x["proj"] in fam and abs((x["date"] - b["date"]).days) <= 3]
    if len(same_day) > 1 and near:
        bs, es = sum(o["amount"] for o in same_day), sum(max(x["tt"], x["hd"]) for x in near)
        if abs(bs - es) <= 0.01 * bs:
            names = ", ".join(sorted({f"{x['sup']} {x['proj']}" for x in near}))
            hints.append(f"Tổng UNC ngày {b['date']:%d/%m} = {bs:,}; sổ có {es:,} ({names}), chênh {es - bs:+,}")
    b["match"]["hint"] = "; ".join(hints)
for b in bank:
    b["match"].setdefault("hint", "")

# Gắn cờ: khớp mà lệch ngày > 3 thì người duyệt nên xem
for b in targets:
    if isinstance(b["match"]["gap"], int) and b["match"]["gap"] > 3:
        b["match"]["status"] += " (lệch ngày)"

# ── 5. Ghi Excel ─────────────────────────────────────────────────────────────
bank_start, bank_end = min(b["date"] for b in bank), max(b["date"] for b in bank)
erp_only = [x for x in ledger if not x["used"] and bank_start <= x["date"] <= bank_end]

out = openpyxl.Workbook()
bold, wrap = Font(bold=True), Alignment(wrap_text=True, vertical="top")
fills = {"Chưa ghi nhận": "F8CBAD", "Chỉ có ở trang": "FFE699", "KHÁC công trình": "FFE699", "lệch ngày": "FFF2CC",
         "Sau ngày dữ liệu ERP": "D9E1F2", "Đã ghi": "E2EFDA"}

def fill_for(status):
    for k, c in fills.items():
        if k in status:
            return PatternFill("solid", fgColor=c)
    return None

def sheet(title, headers, rows, widths):
    s = out.create_sheet(title)
    s.append(headers)
    for c in s[1]:
        c.font = bold
    for row in rows:
        s.append(row)
    for i, w in enumerate(widths, 1):
        s.column_dimensions[openpyxl.utils.get_column_letter(i)].width = w
    s.freeze_panes = "A2"
    return s

# Tổng hợp
summary = defaultdict(lambda: [0, 0])
for b in targets:
    key = (b["proj"] or "(không rõ)", b["match"]["status"])
    summary[key][0] += 1
    summary[key][1] += b["amount"]
s0 = out.active
s0.title = "Tổng hợp"
s0.append(["Đối chiếu chi ngân hàng (TK 331) với thanh toán NCC trong ERP"])
s0["A1"].font = Font(bold=True, size=13)
s0.append([f"Sổ ngân hàng: {bank_start:%d/%m/%Y}–{bank_end:%d/%m/%Y}; {len(bank)} dòng chi TK 331, trong đó {len(targets)} dòng trả NCC công trình."])
s0.append([f"ERP: {source_label}; khoản trả mới nhất trong sổ ngày {CUTOFF:%d/%m/%Y}."])
s0.append([])
s0.append(["Công trình (ERP)", "Trạng thái", "Số UNC", "Số tiền"])
for c in s0[5]:
    c.font = bold
for (proj, status), (n, amt) in sorted(summary.items()):
    s0.append([proj, status, n, amt])
    f = fill_for(status)
    if f:
        s0.cell(s0.max_row, 2).fill = f
    s0.cell(s0.max_row, 4).number_format = "#,##0"
s0.append([])
tot = defaultdict(lambda: [0, 0])
for b in targets:
    st = b["match"]["status"]
    k = "Đã ghi sổ công nợ" if st.startswith("Đã ghi") else st.split(" (")[0]
    tot[k][0] += 1
    tot[k][1] += b["amount"]
s0.append(["Cộng theo trạng thái"])
s0.cell(s0.max_row, 1).font = bold
for k, (n, amt) in sorted(tot.items()):
    s0.append(["", k, n, amt])
    s0.cell(s0.max_row, 4).number_format = "#,##0"
s0.append(["", "ERP có, sổ ngân hàng không có (cùng kỳ)", len(erp_only), sum(max(x["tt"], x["hd"]) for x in erp_only)])
s0.cell(s0.max_row, 4).number_format = "#,##0"
for col, w in zip("ABCD", (22, 48, 10, 18)):
    s0.column_dimensions[col].width = w

detail_rows = []
for b in sorted(bank, key=lambda b: (b["group"] != "NCC công trình", b["date"], b["row"])):
    m = b["match"]
    detail_rows.append([b["date"], b["voucher"], b["tk"], b["amount"], b["desc"], b["group"], b["proj"] or "", b["note"], m["status"],
                        m["hint"], m["sup"], m["erp_proj"], m["erp_date"] or "", m["erp_amount"], m["erp_ref"], m["entity"], m["erp_content"], b["row"]])
s1 = sheet("Chi tiết UNC", ["Ngày", "CT", "TK", "Số tiền", "Diễn giải", "Nhóm", "Công trình suy ra", "Ghi chú suy luận", "Trạng thái", "Gợi ý",
                             "NCC trong ERP", "Công trình ERP", "Ngày ERP", "Số tiền ERP", "Nguồn ERP", "Chủ thể", "Nội dung ERP", "Dòng Excel gốc"],
           detail_rows, (11, 6, 7, 15, 60, 16, 14, 30, 34, 45, 30, 12, 11, 26, 22, 18, 40, 8))
for r in range(2, s1.max_row + 1):
    s1.cell(r, 1).number_format = "dd/mm/yyyy"
    s1.cell(r, 13).number_format = "dd/mm/yyyy"
    s1.cell(r, 4).number_format = "#,##0"
    s1.cell(r, 5).alignment = wrap
    s1.cell(r, 10).alignment = wrap
    f = fill_for(s1.cell(r, 9).value or "")
    if f:
        s1.cell(r, 9).fill = f

erp_rows = [[x["date"], x["proj"], x["sup"], x["tt"], x["hd"], x["entity"], x["content"], x["id"]]
            for x in sorted(erp_only, key=lambda x: (x["proj"], x["date"]))]
s2 = sheet("ERP có, NH không có", ["Ngày", "Công trình", "NCC", "Thực trả (TT)", "Trả theo HĐ", "Chủ thể", "Nội dung / ghi chú", "ledger #"],
           erp_rows, (11, 12, 36, 15, 15, 26, 70, 9))
for r in range(2, s2.max_row + 1):
    s2.cell(r, 1).number_format = "dd/mm/yyyy"
    s2.cell(r, 4).number_format = "#,##0"
    s2.cell(r, 5).number_format = "#,##0"

notes = [
    "Cách khớp: cùng công trình (suy từ diễn giải UNC), cùng số tiền (bằng TT hoặc HĐ của dòng sổ), ngày lệch 0 → 3 → 10 ngày; mỗi dòng ERP chỉ dùng một lần.",
    "Sau đó thử: nhiều UNC cộng lại = một khoản trong sổ; một UNC = tổng nhiều dòng sổ cùng NCC. Cuối cùng mới tìm ở trang Chi tiền Dự án (cột chuyển khoản).",
    "Một lần trả bị ghi nhiều dòng trong sổ (dòng chỉ có TT + dòng chỉ có HĐ, cùng NCC, công trình, ngày) được gộp thành một khoản trước khi khớp.",
    "Nhiều UNC cộng lại = một dòng sổ: trong ±3 ngày; hoặc tới ±35 ngày khi tổng là số lẻ — trường hợp này sổ ghi gộp và lệch ngày, nên xem lại ngày.",
    "Khớp sang công trình khác chỉ khi cùng họ dự án (Tiên Lãng; Mầm non GĐ1/GĐ2) hoặc số tiền lẻ.",
    "Sổ ngân hàng không ghi tên NCC, nên 'Đã ghi sổ' nghĩa là có một khoản cùng công trình, cùng số tiền, gần ngày — người duyệt nên liếc cột NCC.",
    "'Chưa ghi nhận' = không tìm thấy trong cả sổ công nợ lẫn trang chi tiền Dự án.",
    "'Sau ngày dữ liệu ERP' = UNC sau khoản trả mới nhất trong sổ; có thể đội chưa kịp nhập.",
    "Ngoài phạm vi: điện nước và chi phí công ty/dịch vụ hạch toán qua 331 nhưng không phải NCC vật tư công trình.",
]
s3 = out.create_sheet("Cách đọc")
for n in notes:
    s3.append([n])
s3.column_dimensions["A"].width = 140
out.save(out_path)

# Tóm tắt ra console
print(f"bank 331 rows: {len(bank)}, NCC công trình: {len(targets)}")
for k, (n, amt) in sorted(tot.items()):
    print(f"  {k:45} {n:4} {amt:>16,}")
print(f"  {'ERP có, NH không có':45} {len(erp_only):4}")
