/**
 * zip-guard: chặn zip bomb (kể cả tệp KHAI GIAN kích thước), quá nhiều mục, dữ liệu ẩn, không phải workbook — trước
 * khi SheetJS chạm vào tệp. Zip được dựng thật bằng deflate để kiểm cả bước giải nén có trần.
 */
import { randomBytes } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { checkXlsxZip } from "../zip-guard";

interface Item {
  name: string;
  data: Buffer;
  /** Kích thước giải nén khai trong zip (mặc định: đúng). */
  declared?: number;
}

/** Zip thật: local header + dữ liệu deflate, central directory, EOCD. `junk`: byte chèn trước central directory. */
function buildZip(items: Item[], opts: { junk?: Buffer } = {}): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const it of items) {
    const name = Buffer.from(it.name, "latin1");
    const comp = deflateRawSync(it.data);
    const size = it.declared ?? it.data.length;
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(8, 8);
    lfh.writeUInt32LE(comp.length, 18);
    lfh.writeUInt32LE(size, 22);
    lfh.writeUInt16LE(name.length, 26);
    locals.push(lfh, name, comp);
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(8, 10);
    cdh.writeUInt32LE(comp.length, 20);
    cdh.writeUInt32LE(size, 24);
    cdh.writeUInt16LE(name.length, 28);
    cdh.writeUInt32LE(offset, 42);
    centrals.push(cdh, name);
    offset += 30 + name.length + comp.length;
  }
  const junk = opts.junk ?? Buffer.alloc(0);
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(items.length, 8);
  eocd.writeUInt16LE(items.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset + junk.length, 16);
  return Buffer.concat([...locals, junk, cd, eocd]);
}

const xml = (s: string) => Buffer.from(`<?xml version="1.0"?>${s}`);
const workbook: Item[] = [
  { name: "[Content_Types].xml", data: xml("<Types/>".repeat(20)) },
  { name: "xl/workbook.xml", data: xml("<workbook/>".repeat(20)) },
  { name: "xl/worksheets/sheet1.xml", data: xml("<row/>".repeat(200)) },
];

describe("checkXlsxZip", () => {
  it("nhận workbook thật do SheetJS ghi và zip dựng đúng", () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["STT", "Tên"], [1, "Cát"]]), "Sheet1");
    expect(checkXlsxZip(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer)).toMatchObject({ ok: true });
    expect(checkXlsxZip(buildZip(workbook))).toMatchObject({ ok: true, entries: 3 });
  });

  it("tệp KHAI GIAN kích thước (2 MB thật, khai 150 KB, tỉ lệ khai < 100) bị dừng ở bước giải nén có trần", () => {
    const liar = buildZip([...workbook, { name: "xl/worksheets/sheet2.xml", data: Buffer.alloc(2 * 1024 * 1024), declared: 150 * 1024 }]);
    expect(checkXlsxZip(liar)).toMatchObject({ ok: false, reason: expect.stringContaining("khai sai kích thước") });
  });

  it("tỉ lệ nén khai báo > 100 bị loại ngay, không giải nén", () => {
    const bomb = buildZip([...workbook, { name: "xl/worksheets/sheet2.xml", data: Buffer.alloc(200 * 1024) }]);
    expect(checkXlsxZip(bomb)).toMatchObject({ ok: false, reason: expect.stringContaining("nghi zip bomb") });
  });

  it("dữ liệu ẩn nằm ngoài danh mục (giữa mục cuối và central directory) bị từ chối", () => {
    expect(checkXlsxZip(buildZip(workbook, { junk: Buffer.from("PK\u0003\u0004hidden-entry") }))).toMatchObject({ ok: false, reason: expect.stringContaining("ngoài danh mục") });
  });

  it("quá 500 mục, thiếu xl/workbook.xml, tên mục '..', không phải zip → từ chối", () => {
    const many = Array.from({ length: 501 }, (_, i) => ({ name: `xl/f${i}.xml`, data: xml("<a/>") }));
    expect(checkXlsxZip(buildZip(many))).toMatchObject({ ok: false, reason: expect.stringContaining("tối đa 500") });
    expect(checkXlsxZip(buildZip([{ name: "word/document.xml", data: xml("<d/>") }]))).toMatchObject({ ok: false, reason: expect.stringContaining("thiếu xl/workbook.xml") });
    expect(checkXlsxZip(buildZip([...workbook, { name: "../x.xml", data: xml("<x/>") }]))).toMatchObject({ ok: false, reason: expect.stringContaining("không hợp lệ") });
    expect(checkXlsxZip(Buffer.from("PK\u0003\u0004 không phải zip thật"))).toMatchObject({ ok: false });
    expect(checkXlsxZip(Buffer.alloc(10))).toMatchObject({ ok: false });
  });

  it("tổng giải nén > 50 MB bị từ chối", () => {
    const big = Array.from({ length: 6 }, (_, i) => ({ name: `xl/media/image${i}.bin`, data: randomBytes(9 * 1024 * 1024) }));
    expect(checkXlsxZip(buildZip([...workbook, ...big]))).toMatchObject({ ok: false, reason: expect.stringContaining("50 MB") });
  });
});
