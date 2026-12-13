import test from "node:test";
import assert from "node:assert/strict";
import router from "./warehouse.js";
import { db } from "../db.js";

// Optional integration check: all test rows and stock changes are rolled back.
test("MySQL: FIFO records the oldest eligible inventory only after handover", async t => {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [user] = await conn.query("INSERT INTO users (full_name, email, password_hash, role) VALUES (?, ?, ?, 'WAREHOUSE_MANAGER')",
      ["QA rollback", `qa-${Date.now()}@example.invalid`, "unused"]);
    const [product] = await conn.query("INSERT INTO products (sku, name, unit) VALUES (?, ?, ?)", [`QA-${Date.now()}`, "QA rollback", "hộp"]);
    const ids = [];
    for (const [code, days] of [["QA-EARLY", 30], ["QA-LATE", 60]]) {
      const [batch] = await conn.query(`INSERT INTO batches (product_id, batch_code, quantity, expiry_date, location, received_at)
        VALUES (?, ?, 10, DATE_ADD(CURDATE(), INTERVAL ? DAY), 'QA', CURDATE())`, [product.insertId, code, days]);
      ids.push(batch.insertId);
    }
    const [issue] = await conn.query("INSERT INTO stock_issues (code, reference_code, created_by) VALUES (?, 'YC-QA', ?)", [`QA-${Date.now()}`, user.insertId]);
    await conn.query("INSERT INTO stock_issue_items (issue_id, product_id, quantity) VALUES (?, ?, 5)", [issue.insertId, product.insertId]);
    t.mock.method(db, "getConnection", async () => ({
      query: conn.query.bind(conn),
      beginTransaction: () => conn.query("SAVEPOINT route_check"),
      commit: () => conn.query("RELEASE SAVEPOINT route_check"),
      rollback: () => conn.query("ROLLBACK TO SAVEPOINT route_check"),
      release() {}
    }));
    const call = async (path, method, body = {}) => {
      const route = router.stack.find(layer => layer.route?.path === path && layer.route.methods[method]).route;
      let result;
      let error;
      await route.stack.at(-1).handle({ params: { kind: "issues", id: issue.insertId }, body, user: { id: user.insertId, role: "WAREHOUSE_MANAGER" } },
        { json(value) { result = value; }, status() { return this; } }, value => { error = value; });
      assert.ifError(error);
      return result;
    };
    const detail = await call("/:kind/:id", "get");
    assert.equal(detail.items[0].available_batches.length, 2);
    assert.equal(detail.items[0].allocations[0].batch_id, ids[0]);
    await call("/issues/:id/review", "post", {
      reviewToken: detail.review_token, confirmed: true, checkReference: "LL-QA"
    });
    const ready = await call("/:kind/:id", "get");
    assert.equal(ready.status, "READY");
    assert.equal(ready.items[0].available_quantity, 20);
    await call("/issues/:id/approve", "post", {
      reviewToken: ready.review_token, confirmed: true, receiver: "Người nhận QA"
    });
    const approved = await call("/:kind/:id", "get");
    assert.equal(approved.status, "APPROVED");
    assert.equal(approved.receiver_name, "Người nhận QA");
    assert.deepEqual(approved.items[0].allocations.map(row => [row.batch_id, Number(row.quantity)]), [[ids[0], 5]]);
    const [stock] = await conn.query("SELECT quantity FROM batches WHERE product_id = ? ORDER BY id", [product.insertId]);
    assert.deepEqual(stock.map(row => Number(row.quantity)), [5, 10]);
  } finally {
    await conn.rollback();
    conn.release();
    await db.end();
  }
});
