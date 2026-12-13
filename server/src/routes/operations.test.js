import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "../db.js";
import counts, { countedLines } from "./counts.js";
import { cardPeriod } from "./records.js";
import warehouse from "./warehouse.js";

const post = (router, path) => router.stack.find(l => l.route?.path === path && l.route.methods.post).route.stack;
const manager = "WAREHOUSE_MANAGER";
const staff = "WAREHOUSE_STAFF";

test("only the assigned warehouse role may perform each operation", () => {
  const operations = [
    [counts, "/", manager], [counts, "/:id/recount", manager], [counts, "/:id/confirm", manager], [counts, "/:id/count", staff],
    [warehouse, "/:kind/:id/reject", manager]
  ];
  for (const path of ["/receipts", "/issues"]) {
    operations.push([warehouse, path, [manager, staff]], [warehouse, path + "/:id/review", manager], [warehouse, path + "/:id/approve", staff]);
  }
  for (const [router, path, required] of operations) {
    for (const role of [manager, staff, "SUPPLIER", "DIRECTOR", undefined]) {
      let status;
      post(router, path)[0].handle({ user: { role } }, { status(code) { status = code; return this; }, json() {} }, () => { status = 200; });
      const allowed = Array.isArray(required) ? required.includes(role) : role === required;
      assert.equal(status, allowed ? 200 : 403, path + " " + role);
    }
  }
});

const expected = [{ product_id: 7, current_qty: 12.5 }, { product_id: 3, current_qty: 0 }];
const a = { productId: 7, good: "10.10", poor: "1.30", damaged: "0.10", book: "12.50", note: "  Hỏng  " };
const b = { productId: 3, good: 0, poor: 0, damaged: 0, book: 0 };
test("count by SKU preserves zero, book balance, quality and trimmed notes", () => {
  const rows = countedLines([b,a], expected);
  assert.deepEqual(rows[0], { ...expected[0], actual: 11.5, good: 10.1, poor: 1.3, damaged: 0.1, note: "Hỏng" });
  assert.equal(rows[1].actual, 0);
});
test("incomplete, repeated, stale or invalid stock counts cannot be submitted", () => {
  for (const lines of [[a],[b,b],[a,a],null]) assert.throws(() => countedLines(lines,expected));
  for (const bad of [{ book: 12 }, { poor: "" }, { damaged: -1 }, { good: undefined }, { note: "x".repeat(501) }, { book: true },
    ...[-1, null, "", 1.001, true].map(good => ({ good }))]) {
    assert.throws(() => countedLines([{ ...a, ...bad },b],expected));
  }
});
test("stock card uses last balance before start and carries over inactive periods", () => {
  const before = { balance: "11.25", before_period: "1" };
  const entries = [{ balance: "12.25", before_period: 0 },{ balance: "2.25", before_period: "0" }];
  assert.deepEqual(cardPeriod([before,...entries]), { opening: "11.25", closing: "2.25", entries });
  assert.deepEqual(cardPeriod([before]), { opening: "11.25", closing: "11.25", entries: [] });
  assert.equal(cardPeriod(entries).opening,0);
  assert.deepEqual(cardPeriod([]), { opening: 0, closing: 0, entries: [] });
});

async function receipt(fields, sourceType = "SUPPLIER") {
  const form = new FormData();
  form.set("data", JSON.stringify({ supplier: "QA", sourceType, requestKey: randomUUID(),
    items: [{ productId: 1, quantity: 1, batchCode: "ABC", location: "Ignore", storageType: "DRY", storageNote: "Giữ kín" }] }));
  for (const key of fields) form.set(key, new Blob(["%PDF-1.7\n" + key + "\n%%EOF"]), key + ".pdf");
  const payload = new Response(form);
  const req = { user: { id: 2, role: staff }, is: () => true, get: key => payload.headers.get(key), body: Buffer.from(await payload.arrayBuffer()) };
  let status;
  await post(warehouse,"/receipts").at(-1).handle(req, { status(code) { status = code; return this; }, json() {} }, e => { throw e; });
  return status;
}
test("supplier receipt requires both PDF attachments, with separate errors", async () => {
  await assert.rejects(receipt(["supplierDocument"]), /giám đốc/);
  await assert.rejects(receipt(["directorApproval"]), /thông tin sản phẩm/);
  await assert.rejects(receipt([], "IN_HOUSE"), /giám đốc/);
});
test("separate PDFs and storage notes persist on request, location is reserved for review", async t => {
  const inserts = {};
  const conn = {
    beginTransaction() {}, commit() {}, rollback() {}, release() {},
    async query(sql, params) {
      if (sql.startsWith("SELECT id FROM products")) return [[{ id: 1 }]];
      if (sql.startsWith("SELECT DATE_FORMAT")) return [[{ today: "2026-01-01" }]];
      if (sql.startsWith("SELECT")) return [[]];
      const table = sql.match(/^INSERT INTO (\w+)/)[1];
      inserts[table] = params;
      return [{ insertId: 13 }];
    }
  };
  t.mock.method(db,"getConnection",async () => conn);
  assert.equal(await receipt(["supplierDocument","directorApproval"]), 201);
  const [source] = inserts.receipt_sources;
  assert.equal(source.director_filename, "directorApproval.pdf");
  assert.equal(source.supplier_document_filename, "supplierDocument.pdf");
  assert.notEqual(source.director_sha256,source.supplier_document_sha256);
  assert.match(source.director_pdf.toString(), /directorApproval/);
  assert.match(source.supplier_document_pdf.toString(), /supplierDocument/);
  assert.equal(inserts.receipt_storage[0].storage_note,"Giữ kín");
  assert.equal(inserts.stock_receipt_items.at(-1),null);
  assert.equal(await receipt(["directorApproval"],"IN_HOUSE"),201);
  assert.equal(inserts.receipt_sources[0].supplier_document_kind,null);
  assert.equal(inserts.batches,undefined);
});
test("new issues refuse all manual allocation methods", async () => {
  for (const strategy of ["FIFO","FEFO","LIFO"]) {
    await assert.rejects(post(warehouse,"/issues").at(-1).handle({ body: { strategy } },{},e=>{ throw e; }),/tự chọn/);
  }
});

test("counting rolls back stale data and saves valid discrepancies without writing stock", async t => {
  const writes = [];
  let commits = 0, rollbacks = 0;
  const conn = {
    beginTransaction() {}, commit() { commits++; }, async rollback() { rollbacks++; }, release() {},
    async query(sql, params) {
      if (sql.startsWith("SELECT status")) return [[{ status: "PLANNED", round_no: 1 }]];
      if (sql.startsWith("SELECT product_id FROM")) return [[{ product_id: 7 }, { product_id: 3 }]];
      if (sql.startsWith("SELECT id FROM products")) return [[{ id: 7 }, { id: 3 }]];
      if (sql.startsWith("SELECT product_id, quantity")) {
        assert.match(sql,/FOR UPDATE/);
        return [[{ product_id: 7, quantity: "10.10" }, { product_id: 7, quantity: "2.40" }]];
      }
      writes.push({ sql, params });
      return [{}];
    }
  };
  t.mock.method(db,"getConnection",async () => conn);
  const submit = items => post(counts,"/:id/count").at(-1).handle(
    { user: { id: 2 }, params: { id: 1 }, body: { items, round: 1 } }, { json() {} }, err => { throw err; });
  await assert.rejects(submit([a, { ...b, book: 1 }]), /Tồn sổ/);
  assert.equal(rollbacks,1);
  assert.equal(writes.length,0);
  await submit([b,a]);
  assert.equal(commits,1);
  assert.equal(writes.length,3);
  assert.ok(writes.every(row => row.sql.startsWith("UPDATE stock_count")));
  assert.deepEqual(writes[0].params,[12.5,11.5,10.1,1.3,0.1,"Hỏng",1,7]);
  assert.deepEqual(writes[1].params,[0,0,0,0,0,"",1,3]);
  assert.match(writes[2].sql,/COUNTED/);
});

test("totals come only from the three grades, including fractional and zero quantities", () => {
  const [line] = countedLines([{...a,good:0.1,poor:0.2,damaged:0,actual:99},b],expected);
  assert.equal(line.actual,0.3);
  assert.throws(() => countedLines([{productId:7,quality:"GOOD",actual:99,book:12.5},b],expected));
});

test("recount archives the prior lines, requires a reason and guards against stale rounds", async t => {
  const saved = [{product_id:7,book_qty:12.5,actual_qty:11.5,good_qty:10.1,poor_qty:1.3,damaged_qty:0.1,note:"Hỏng"}];
  const writes = [];
  let status = "COUNTED";
  const conn = {
    beginTransaction(){}, commit(){}, async rollback(){}, release(){},
    async query(sql,params) {
      if (sql.startsWith("SELECT status")) return [[{status,round_no:2}]];
      if (sql.startsWith("SELECT i.*")) return [saved];
      writes.push({sql,params});
      return [{}];
    }
  };
  t.mock.method(db,"getConnection",async () => conn);
  const act = (name, body) => post(counts,"/:id/"+name).at(-1).handle(
    {user:{id:4},params:{id:11},body},{json(){}},e=>{throw e;});
  await assert.rejects(act("recount",{round:2,reason:" "}),/Lý do/);
  await assert.rejects(act("recount",{round:1,reason:"Sai số"}),/thay đổi/);
  await assert.rejects(act("confirm",{round:1,conclusion:"Cũ"}),/thay đổi/);
  assert.equal(writes.length,0);
  await act("recount",{round:2,reason:"  Đếm lại A  "});
  assert.equal(writes.length,3);
  assert.match(writes[0].sql,/INSERT INTO stock_count_recounts/);
  assert.deepEqual(writes[0].params,[4,"Đếm lại A",JSON.stringify(saved),11]);
  assert.match(writes[1].sql,/good_qty=NULL/);
  assert.match(writes[2].sql,/PLANNED.*round_no=round_no\+1/);
  status = "CONFIRMED";
  await assert.rejects(act("recount",{round:2,reason:"Sai số"}),/thay đổi/);
  assert.equal(writes.length,3);
});

test("approved PDF is optional, validated and limited to periodic counts", async t => {
  const inserts = [];
  const conn = {
    beginTransaction(){}, commit(){}, async rollback(){}, release(){},
    async query(sql,params) {
      if (sql.startsWith("SELECT id FROM products")) return [[{id:7}]];
      if (sql.startsWith("INSERT INTO stock_counts ")) inserts.push(params);
      return [{insertId:9}];
    }
  };
  t.mock.method(db,"getConnection",async () => conn);
  async function save(kind, pdf) {
    const data = {kind, reference:"KH-12", team:"A", plannedOn:"2027-07-01", productIds:[7]};
    const req = {user:{id:4},body:data};
    if (pdf) {
      const form = new FormData();
      form.set("data",JSON.stringify(data));
      form.set("plan",new Blob([pdf]),"KH.pdf");
      const payload = new Response(form);
      Object.assign(req,{is:()=>true,get:k=>payload.headers.get(k),body:Buffer.from(await payload.arrayBuffer())});
    }
    return post(counts,"/").at(-1).handle(req,{json(){}},e=>{throw e;});
  }
  const pdf = "%PDF-1.7\nplan\n%%EOF";
  await assert.rejects(save("PERIODIC","plain text"),/PDF/);
  await assert.rejects(save("PERIODIC",Buffer.alloc(5*1024*1024+1)),/5 MB/);
  await assert.rejects(save("ORDER",pdf),/định kỳ/);
  await save("PERIODIC",pdf);
  await save("PERIODIC");
  await save("ORDER");
  assert.equal(inserts.length,3);
  assert.deepEqual(inserts[0].slice(-2),["KH.pdf",Buffer.from(pdf)]);
  assert.deepEqual(inserts[1].slice(-2),[null,null]);
  assert.deepEqual(inserts[2].slice(-2),[null,null]);
});
