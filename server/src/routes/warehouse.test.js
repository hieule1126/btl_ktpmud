import test from "node:test";
import assert from "node:assert/strict";
import router from "./warehouse.js";
import { db } from "../db.js";
import { planIssue, allocationReviewToken } from "../services/issue-allocation.js";
import { requireManager } from "../middleware/auth.js";

const today = "2026-11-07";
const batch = (id, quantity, expiry_date, received_at = "2026-01-01", product_id = 1) => ({
  id, product_id, quantity, expiry_date, received_at, batch_code: `LOT-${id}`, location: `A-${id}`
});
const item = (id, quantity, product_id = 1) => ({ id, product_id, quantity });

// A transactional test double keeps these regression tests isolated from warehouse data.
function connection({ batches = [], items = [item(10, "5.00")], document = { id: 1, code: "PX-TEST", status: "READY", strategy: "FIFO", reference_code: "YC-TEST" }, allocations = [] } = {}) {
  const state = { batches: structuredClone(batches), items, document: structuredClone(document), allocations: structuredClone(allocations), adjustments: [], history: [] };
  const calls = [];
  let snapshot;
  return {
    state, calls, committed: false, rolledBack: false, released: false,
    async beginTransaction() { snapshot = structuredClone(state); },
    async commit() { this.committed = true; },
    async rollback() { Object.assign(state, snapshot); this.rolledBack = true; },
    release() { this.released = true; },
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (sql.startsWith("SELECT id, status FROM")) return [[state.document].filter(Boolean)];
      if (sql.includes("FROM document_history")) return [state.history];
      if (sql.startsWith("INSERT INTO document_history")) {
        const [receipt_id, issue_id, actor_id, previous_status, new_status, reason] = params;
        state.history.push({ receipt_id, issue_id, actor_id, previous_status, new_status, reason });
        return [{ affectedRows: 1 }];
      }
      if (sql.startsWith("UPDATE stock_issue_items")) {
        state.items.find(row => row.id === params[1]).allocation_method = params[0];
        return [{ affectedRows: 1 }];
      }
      if (sql.includes("SELECT * FROM batches")) {
        assert.match(sql, /quantity > 0 AND \(expiry_date >= CURDATE\(\) OR expiry_date IS NULL\)/);
        let rows = state.batches.filter(b => b.product_id === params[0] && Number(b.quantity) > 0 && (!b.expiry_date || b.expiry_date >= today));
        rows = [...rows].sort((a, b) => a.received_at.localeCompare(b.received_at) || a.id - b.id);
        return [structuredClone(rows)];
      }
      if (sql.includes("SELECT d.*") || sql.includes("SELECT * FROM stock_issues WHERE")) return [[state.document].filter(Boolean)];
      if (sql.includes("SELECT i.*")) return [state.items.map(i => ({ ...i, sku: "SP-TEST", product_name: "Sản phẩm thử", unit: "hộp" }))];
      if (sql.includes("SELECT * FROM stock_issue_items")) return [state.items];
      if (sql.includes("SELECT a.issue_item_id")) return [state.allocations];
      if (sql.includes("FROM stock_issue_adjustments")) return [state.adjustments];
      if (sql.startsWith("UPDATE batches")) {
        state.batches.find(b => b.id === params[1]).quantity -= params[0];
        return [{ affectedRows: 1 }];
      }
      if (sql.startsWith("INSERT INTO stock_issue_allocations")) {
        state.allocations.push({ issue_item_id: params[0], batch_id: params[1], quantity: params[2] });
        return [{ affectedRows: 1 }];
      }
      if (sql.includes("SET status = 'REJECTED'")) {
        state.document.status = "REJECTED";
        return [{ affectedRows: 1 }];
      }
      if (sql.startsWith("UPDATE stock_issues")) { state.document.status = sql.includes("status = 'READY'") ? "READY" : "APPROVED"; return [{ affectedRows: 1 }]; }
      throw new Error(`Unexpected query: ${sql}`);
    }
  };
}

async function callRoute(t, path, method, conn, { params = { id: 1 }, body = {} } = {}) {
  t.mock.method(db, "getConnection", async () => conn);
  const route = router.stack.find(layer => layer.route?.path === path && layer.route.methods[method]).route;
  const result = { status: 200 };
  const res = { status(code) { result.status = code; return this; }, json(data) { result.body = data; } };
  await route.stack.at(-1).handle({ params, body, user: { id: 1, role: "WAREHOUSE_MANAGER" } }, res, error => { result.error = error; });
  return result;
}

test("FIFO ignores expired and empty layers and permits undated items and items expiring today", async () => {
  const conn = connection({ batches: [batch(1, 100, "2026-11-06"), batch(2, 2, today), batch(3, 3, null, "2026-02-01"), batch(4, 0, "2027-02-01")] });
  const plan = await planIssue(conn, [item(10, 4)], { lock: true });
  assert.equal(plan[0].available_quantity, 5);
  assert.equal(plan[0].shortage_quantity, 0);
  assert.deepEqual(plan[0].allocations.map(a => [a.batch_id, a.quantity]), [[2, 2], [3, 2]]);
  assert.match(conn.calls[0].sql, /FOR UPDATE$/);
});

test("FIFO takes older visits first even if the same lot was replenished after another lot", async () => {
  const layers = [batch(1, 2, "2027-05-01", "2026-01-01"), batch(2, 5, "2027-01-01", "2026-01-02"),
    { ...batch(3, 8, "2027-05-01", "2026-01-03"), batch_code: "LOT-1" }];
  const plan = await planIssue(connection({ batches: layers }), [item(10, 4)], { strategy: "FIFO" });
  assert.deepEqual(plan[0].allocations.map(a => [a.batch_id, a.quantity]), [[1, 2], [2, 2]]);
});

test("expired-only inventory is unavailable", async () => {
  const plan = await planIssue(connection({ batches: [batch(1, 100, "2026-11-06")] }), [item(10, 5)]);
  assert.equal(plan[0].available_quantity, 0);
  assert.equal(plan[0].shortage_quantity, 5);
  assert.deepEqual(plan[0].allocations, []);
});

test("repeated products consume shared stock across lines; decimal quantities stay exact", async () => {
  const plan = await planIssue(connection({ batches: [batch(1, "0.30", today)] }), [item(10, "0.10"), item(11, "0.20"), item(12, "0.10")]);
  assert.deepEqual(plan.map(i => i.available_quantity), [0.3, 0.2, 0]);
  assert.deepEqual(plan.map(i => i.shortage_quantity), [0, 0, 0.1]);
  assert.equal(plan[1].allocations[0].quantity, 0.2);
});

test("product locks have stable order and tied lots have deterministic allocation", async () => {
  const conn = connection({ batches: [batch(2, 2, today), batch(1, 2, today)] });
  const plan = await planIssue(conn, [item(10, 1, 2), item(11, 1)], { lock: true });
  assert.deepEqual(conn.calls.map(c => c.params[0]), [1, 2]);
  assert.equal(plan[1].allocations[0].batch_id, 1);
});

test("receipt detail contains product, quantity, batch, expiry and location", async t => {
  const conn = connection({ items: [{ ...item(10, 5), batch_code: "IN-01", expiry_date: today, location: "A-01" }] });
  const result = await callRoute(t, "/:kind/:id", "get", conn, { params: { kind: "receipts", id: 1 } });
  assert.equal(result.body.items[0].product_name, "Sản phẩm thử");
  assert.equal(result.body.items[0].quantity, 5);
  assert.equal(result.body.items[0].batch_code, "IN-01");
  assert.equal(result.body.items[0].expiry_date, today);
  assert.equal(result.body.items[0].location, "A-01");
  assert.ok(conn.committed && conn.released);
});

test("issue detail returns eligible preview and approval consumes exactly those lots", async t => {
  const conn = connection({ batches: [batch(1, 100, "2026-11-06"), batch(2, 2, today), batch(3, 5, "2027-01-01")] });
  const detail = await callRoute(t, "/:kind/:id", "get", conn, { params: { kind: "issues", id: 1 } });
  assert.equal(detail.body.can_approve, true);
  assert.equal(conn.state.batches[1].quantity, 2); // Preview does not reserve or mutate stock.
  const result = await callRoute(t, "/issues/:id/approve", "post", conn, { body: { receiver: "Người nhận", confirmed: true, reviewToken: detail.body.review_token } });
  assert.ifError(result.error);
  assert.equal(conn.state.document.status, "APPROVED");
  assert.deepEqual(conn.state.batches.map(b => b.quantity), [100, 0, 2]);
  assert.deepEqual(conn.state.allocations.map(a => [a.batch_id, a.quantity]), [[2, 2], [3, 3]]);
});

test("insufficient eligible stock prevents approval and leaves all lines unchanged", async t => {
  const conn = connection({ batches: [batch(1, 100, "2026-11-06"), batch(2, 5, today)], items: [item(10, 3), item(11, 3)] });
  const detail = await callRoute(t, "/:kind/:id", "get", conn, { params: { kind: "issues", id: 1 } });
  assert.equal(detail.body.can_approve, false);
  assert.equal(detail.body.items[1].shortage_quantity, 1);
  const result = await callRoute(t, "/issues/:id/approve", "post", conn, { body: { receiver: "Người nhận", confirmed: true, reviewToken: detail.body.review_token } });
  assert.match(result.error.message, /Không đủ tồn kho khả dụng/);
  assert.equal(conn.state.document.status, "READY");
  assert.deepEqual(conn.state.batches.map(b => b.quantity), [100, 5]);
  assert.deepEqual(conn.state.allocations, []);
  assert.ok(conn.rolledBack && conn.released);
});

test("changed lot allocation requires reviewing again even if total stock is sufficient", async t => {
  const conn = connection({ batches: [batch(1, 5, today), batch(2, 10, "2027-01-01")] });
  const preview = await planIssue(conn, conn.state.items, { strategy: conn.state.document.strategy });
  conn.state.batches[0].quantity = 0;
  const result = await callRoute(t, "/issues/:id/approve", "post", conn, { body: { receiver: "Người nhận", confirmed: true, reviewToken: allocationReviewToken(preview) } });
  assert.match(result.error.message, /Phân bổ lô đã thay đổi/);
  assert.equal(conn.state.batches[1].quantity, 10);
  assert.equal(conn.state.document.status, "READY");
  assert.ok(conn.rolledBack);
});

test("a lot that expires between preview and approval cannot be shipped", async t => {
  const conn = connection({ batches: [batch(1, 5, today)] });
  const preview = await planIssue(conn, conn.state.items, { strategy: conn.state.document.strategy });
  conn.state.batches[0].expiry_date = "2026-11-06";
  const result = await callRoute(t, "/issues/:id/approve", "post", conn, { body: { receiver: "Người nhận", confirmed: true, reviewToken: allocationReviewToken(preview) } });
  assert.match(result.error.message, /Không đủ tồn kho khả dụng/);
  assert.equal(conn.state.batches[0].quantity, 5);
});

test("approval without reviewing allocation is rejected", async t => {
  const conn = connection({ batches: [batch(1, 5, today)] });
  const result = await callRoute(t, "/issues/:id/approve", "post", conn);
  assert.match(result.error.message, /chưa được xem/);
  assert.equal(conn.state.batches[0].quantity, 5);
  assert.equal(conn.state.document.status, "READY");
});

test("a database failure after stock deduction rolls back stock and document status", async t => {
  const conn = connection({ batches: [batch(1, 5, today)] });
  const plan = await planIssue(conn, conn.state.items, { strategy: conn.state.document.strategy });
  const originalQuery = conn.query.bind(conn);
  conn.query = async (sql, params) => {
    if (sql.startsWith("INSERT INTO stock_issue_allocations")) throw new Error("Simulated write failure");
    return originalQuery(sql, params);
  };
  const result = await callRoute(t, "/issues/:id/approve", "post", conn, { body: { receiver: "Người nhận", confirmed: true, reviewToken: allocationReviewToken(plan) } });
  assert.match(result.error.message, /Simulated write failure/);
  assert.equal(conn.state.batches[0].quantity, 5);
  assert.equal(conn.state.document.status, "READY");
  assert.deepEqual(conn.state.allocations, []);
  assert.ok(conn.rolledBack && conn.released);
});

test("approved issue detail shows saved allocations even for a now-expired, depleted lot", async t => {
  const saved = { issue_item_id: 10, batch_id: 1, quantity: 5, batch_code: "HISTORY", expiry_date: "2026-01-01", location: "A-01" };
  const conn = connection({ document: { id: 1, status: "APPROVED", strategy: "FEFO" }, allocations: [saved] });
  const result = await callRoute(t, "/:kind/:id", "get", conn, { params: { kind: "issues", id: 1 } });
  assert.deepEqual(result.body.items[0].allocations, [saved]);
  assert.ok(!conn.calls.some(c => c.sql.includes("SELECT * FROM batches")));
});

test("missing document returns 404 and releases the connection", async t => {
  const conn = connection({ document: null });
  const result = await callRoute(t, "/:kind/:id", "get", conn, { params: { kind: "receipts", id: 999 } });
  assert.equal(result.status, 404);
  assert.ok(conn.rolledBack && conn.released);
});

test("already processed issue cannot be approved twice", async t => {
  const conn = connection({ document: { id: 1, status: "APPROVED" } });
  const result = await callRoute(t, "/issues/:id/approve", "post", conn);
  assert.match(result.error.message, /Trạng thái phiếu xuất/);
  assert.ok(conn.rolledBack);
});

test("staff cannot review or reject documents", () => {
  for (const path of ["/receipts/:id/review", "/issues/:id/review", "/:kind/:id/reject"]) {
    assert.ok(router.stack.find(layer => layer.route?.path === path).route.stack.some(layer => layer.handle === requireManager));
  }
  let status;
  requireManager({ user: { role: "WAREHOUSE_STAFF" } }, { status(code) { status = code; return this; }, json() {} }, () => assert.fail("Staff was allowed"));
  assert.equal(status, 403);
});


test("checking an issue does not mutate inventory and receipt of goods must be confirmed separately", async t => {
  const conn = connection({
    document: { id: 1, status: "PENDING", strategy: "FIFO", reference_code: "YC-TEST" },
    batches: [batch(1, 5, today)]
  });
  const reviewToken = allocationReviewToken(await planIssue(conn, conn.state.items, { strategy: conn.state.document.strategy }));
  const body = { reviewToken, receiver: "Người nhận", confirmed: true, checkReference: "LV-TEST" };
  const early = await callRoute(t, "/issues/:id/approve", "post", conn, { body });
  assert.match(early.error.message, /Trạng thái phiếu xuất/);
  const reviewed = await callRoute(t, "/issues/:id/review", "post", conn, { body });
  assert.ifError(reviewed.error);
  assert.equal(conn.state.document.status, "READY");
  assert.equal(conn.state.batches[0].quantity, 5);
  const missingSignature = await callRoute(t, "/issues/:id/approve", "post", conn, { body: { ...body, confirmed: false } });
  assert.match(missingSignature.error.message, /ký nhận/);
  const completed = await callRoute(t, "/issues/:id/approve", "post", conn, { body });
  assert.ifError(completed.error);
  assert.equal(conn.state.batches[0].quantity, 0);
});

test("auto selects FEFO per product, FIFO for undated stock and preserves order for equal expiries", async () => {
  const conn = connection({ batches: [
    batch(4, 2, null, "2025-01-01"), batch(1, 1, "2027-04-01"),
    batch(2, 1, today, "2026-02-01"), batch(3, 1, today, "2026-01-02"),
    batch(5, 1, null, "2026-02-01", 2), batch(6, 1, null, "2026-01-01", 2)
  ] });
  const plan = await planIssue(conn, [item(11, 4), item(12, 2, 2)]);
  assert.deepEqual(plan.map(row => row.allocation_method), ["FEFO", "FIFO"]);
  assert.deepEqual(plan.map(row => row.allocations.map(a => a.batch_id)), [[3, 2, 1, 4], [6, 5]]);
});

test("FEFO orders MySQL date values and skips expired stock across repeated lines", async () => {
  const conn = connection({ batches: [batch(1, 2, "2027-07-01"), batch(2, 1, "2027-01-01"), batch(3, 99, "2020-01-01")] });
  const query = conn.query.bind(conn);
  conn.query = async (...args) => {
    const [rows] = await query(...args);
    return [rows.map(row => ({ ...row, expiry_date: new Date(row.expiry_date) }))];
  };
  const plan = await planIssue(conn, [item(1, 1), item(2, 3)], { strategy: "FEFO" });
  assert.deepEqual(plan.map(row => row.allocations[0].batch_id), [2, 1]);
  assert.equal(plan[1].shortage_quantity, 1);
});

test("legacy strategy cannot be used for new issues", async t => {
  const result = await callRoute(t, "/issues", "post", connection(), { body: { strategy: "LIFO" } });
  assert.match(result.error.message, /FIFO.*FEFO/);
});

test("auto suggestion is saved only after handover and history reflects both steps", async t => {
  const conn = connection({ batches: [batch(1, 8, "2027-10-01"), batch(2, 6, today)],
    document: { id: 1, status: "PENDING", strategy: "AUTO", reference_code: "REF" } });
  const detail = async () => (await callRoute(t, "/:kind/:id", "get", conn, { params: { id: 1, kind: "issues" } })).body;
  const pending = await detail();
  assert.equal(pending.items[0].allocations[0].batch_id, 2);
  const body = { reviewToken: pending.review_token, confirmed: true, checkReference: "A", receiver: "QA" };
  assert.ifError((await callRoute(t, "/issues/:id/review", "post", conn, { body })).error);
  assert.equal(conn.state.batches[1].quantity, 6);
  const ready = await detail();
  body.reviewToken = ready.review_token;
  assert.ifError((await callRoute(t, "/issues/:id/approve", "post", conn, { body })).error);
  assert.equal(conn.state.batches[1].quantity, 1);
  const done = await detail();
  assert.equal(done.items[0].allocation_method, "FEFO");
  assert.deepEqual(done.history.map(h => [h.previous_status, h.new_status]), [["PENDING", "READY"], ["READY", "APPROVED"]]);
});

test("storage rejection keeps stock, reason and actor, and cannot be repeated", async t => {
  const conn = connection({ batches: [batch(1, 4, null)], document: { id: 1, status: "PENDING" } });
  const reject = () => callRoute(t, "/:kind/:id/reject", "post", conn, { params: { kind: "receipts", id: 1 }, body: { reason: "Kho không đáp ứng nhiệt độ" } });
  assert.ifError((await reject()).error);
  assert.equal((await reject()).status, 400);
  assert.equal(conn.state.batches[0].quantity, 4);
  assert.deepEqual(conn.state.history, [{ receipt_id: 1, issue_id: null, actor_id: 1, previous_status: "PENDING", new_status: "REJECTED", reason: "Kho không đáp ứng nhiệt độ" }]);
});

test("history failure rolls back allocation, status and quantity", async t => {
  const conn = connection({ batches: [batch(1, 5, today)] });
  const query = conn.query.bind(conn);
  conn.query = (sql, params) => {
    if (sql.startsWith("INSERT INTO document_history")) throw new Error("History failed");
    return query(sql, params);
  };
  const plan = await planIssue(conn, conn.state.items, { strategy: "FIFO" });
  const result = await callRoute(t, "/issues/:id/approve", "post", conn, { body: { confirmed: true, receiver: "QA", reviewToken: allocationReviewToken(plan) } });
  assert.match(result.error.message, /History failed/);
  assert.equal(conn.state.document.status, "READY");
  assert.equal(conn.state.items[0].allocation_method, undefined);
  assert.equal(conn.state.batches[0].quantity, 5);
  assert.equal(conn.state.allocations.length, 0);
});

test("receipt location is assigned at review, used at completion and never taken from the completion request", async t => {
  const conn = connection({ document: { id: 1, status: "PENDING", reference_code: null },
    items: [{ id: 10, product_id: 1, quantity: 2, batch_code: "L", expiry_date: null, location: null }] });
  const query = conn.query.bind(conn);
  conn.query = async (sql, params) => {
    if (sql.includes("SELECT id FROM products")) return [[{ id: 1 }]];
    if (sql.includes("AS today")) return [[{ today }]];
    if (sql.includes("FROM batches WHERE product_id")) return [[]];
    if (sql.includes("SELECT * FROM stock_receipt_items") || sql.includes("FROM stock_receipt_items i JOIN")) return [structuredClone(conn.state.items)];
    if (sql.startsWith("UPDATE stock_receipt_items")) {
      assert.deepEqual(params, ["A-1", 10, 1]);
      conn.state.items[0].location = params[0];
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith("UPDATE stock_receipts")) {
      conn.state.document.status = sql.includes("status = 'READY'") ? "READY" : "APPROVED";
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith("INSERT INTO batches")) {
      conn.state.batches.push({ location: params[5], quantity: params[3] });
      return [{ affectedRows: 1 }];
    }
    return query(sql, params);
  };
  const detail = async () => (await callRoute(t, "/:kind/:id", "get", conn, { params: { kind: "receipts", id: 1 } })).body;
  const pending = await detail();
  assert.equal(pending.can_approve, true);
  assert.equal(pending.items[0].location, null);
  const body = { confirmed: true, reviewToken: pending.review_token, checkReference: "BB" };
  const review = () => callRoute(t, "/receipts/:id/review", "post", conn, { body });
  assert.match((await review()).error.message, /vị trí/);
  assert.equal(conn.state.document.status, "PENDING");
  body.locations = [{ itemId: 10, location: "A-1" }];
  assert.ifError((await review()).error);
  const ready = await detail();
  assert.equal(ready.items[0].location, "A-1");
  assert.equal(ready.status, "READY");
  assert.equal(conn.state.batches.length, 0);
  body.reviewToken = ready.review_token;
  body.locations[0].location = "B-2";
  assert.ifError((await callRoute(t, "/receipts/:id/approve", "post", conn, { body })).error);
  assert.deepEqual(conn.state.batches, [{ location: "A-1", quantity: 2 }]);
});
