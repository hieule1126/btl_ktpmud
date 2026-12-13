import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { normalizeItems, quantity, requestIdentity, documentCode, validateReceipt, reviewLocations } from "./document-validation.js";

test("quantity rejects coercion, nonfinite, rounded, negative and overflowing values", () => {
  for (const value of [null, undefined, true, false, [], {}, "", " ", "abc", "1e2", "0x10", "NaN", NaN, Infinity, -1, 0, "1.001", 10000000000]) {
    assert.throws(() => quantity(value), /Số lượng/);
  }
  for (const value of [0.01, "0.10", "12.00", 9999999999.99]) assert.equal(quantity(value), Number(value));
});

test("all lines are validated and dates must be actual calendar dates", () => {
  const item = { productId: 1, quantity: 1, batchCode: " B-1 ", expiryDate: "2028-02-29", location: " A " };
  assert.equal(normalizeItems([item], true)[0].batchCode, "B-1");
  for (const invalid of [[], null, [null], [item, { ...item, quantity: "bad" }], [{ ...item, productId: true }]]) assert.throws(() => normalizeItems(invalid, true));
  for (const expiryDate of ["2027-02-29", "2026-02-30", "2026-13-01", "0001-01-01", "2026-1-1", false]) {
    assert.throws(() => normalizeItems([{ ...item, expiryDate }], true), /Hạn sử dụng/);
  }
  assert.equal(normalizeItems([{ ...item, expiryDate: null }], true)[0].expiryDate, null);
  assert.equal(normalizeItems([item], true)[0].location, null);
  assert.equal(normalizeItems([{ ...item, location: undefined }], true)[0].location, null);
});

test("request identity binds one key to the normalized payload and codes resist same-tick collisions", () => {
  const body = { requestKey: randomUUID() };
  assert.equal(requestIdentity(body, { quantity: 1 }).hash, requestIdentity(body, { quantity: 1 }).hash);
  assert.notEqual(requestIdentity(body, { quantity: 1 }).hash, requestIdentity(body, { quantity: 2 }).hash);
  assert.throws(() => requestIdentity({ requestKey: "bad" }, {}), /chống trùng/);
  const codes = Array.from({ length: 10000 }, () => documentCode("PN"));
  assert.equal(new Set(codes).size, codes.length);
  assert.ok(codes.every(code => code.length <= 50));
});

test("receipt validation checks matching metadata, expiry, cumulative capacity and product existence", async () => {
  const existing = { id: 1, quantity: "2.00", expiry_date: "2027-01-01", location: "A" };
  const conn = { async query(sql, params) {
    if (sql.includes("FROM products")) return [params[0] === 1 ? [{ id: 1 }] : []];
    if (sql.includes("AS today")) return [[{ today: "2026-11-08" }]];
    if (sql.includes("AS same_code")) return [[{ same_code: params[0].toLowerCase() === params[1].toLowerCase() }]];
    if (sql.includes("FROM batches")) return [[existing]];
    throw new Error(sql);
  } };
  const line = { productId: 1, quantity: 1, batchCode: "B-1", expiryDate: "2027-01-01", location: "A" };
  await validateReceipt(conn, [line, { ...line, batchCode: "b-1" }]);
  await assert.rejects(validateReceipt(conn, [{ ...line, location: "B" }]), /không khớp/);
  await assert.rejects(validateReceipt(conn, [{ ...line, expiryDate: "2026-01-01" }]), /hết hạn/);
  await assert.rejects(validateReceipt(conn, [{ ...line, productId: 2 }]), /không tồn tại/);
  await assert.rejects(validateReceipt(conn, [line, { ...line, quantity: 9999999999 }]), /vượt giới hạn/);
});

test("manager must supply a valid location for each exact receipt line", () => {
  const lines = [{ itemId: 5 }, { itemId: 8 }];
  const rules = [{ existing: null, first: 0 }, { existing: "A", first: 1 }];
  const valid = [{ itemId: 8, location: "A" }, { itemId: 5, location: " B " }];
  assert.deepEqual(reviewLocations(lines, rules, valid), ["B", "A"]);
  for (const invalid of [null, [], valid.slice(0, 1), [valid[0], valid[0]],
    [valid[0], { itemId: 2, location: "C" }], [valid[0], { itemId: 5, location: " " }],
    [valid[0], { itemId: 5, location: "a".repeat(81) }], [{ itemId: 8, location: "C" }, valid[1]]]) {
    assert.throws(() => reviewLocations(lines, rules, invalid));
  }
});

test("pending lots can have no location, repeated lots must agree at review", async () => {
  const conn = { async query(sql) {
    if (sql.includes("FROM products")) return [[{ id: 1 }]];
    if (sql.includes("AS today")) return [[{ today: "2026-01-01" }]];
    if (sql.includes("AS same_code")) return [[{ same_code: 1 }]];
    if (sql.includes("FROM batches")) return [[]];
    throw new Error(sql);
  } };
  const lines = ["A", "a"].map((batchCode, itemId) => ({ productId: 1, quantity: 2, expiryDate: null, itemId, batchCode, location: null }));
  const rules = await validateReceipt(conn, lines, { pending: true });
  assert.equal(rules[1].first, 0);
  assert.throws(() => reviewLocations(lines, rules, [{ itemId: 0, location: "A" }, { itemId: 1, location: "B" }]), /không khớp/);
  await assert.rejects(validateReceipt(conn, lines), /Vị trí/);
});
