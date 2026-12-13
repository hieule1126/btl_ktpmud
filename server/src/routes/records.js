import { Router } from "express";
import { db } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import { validateDate } from "../services/document-validation.js";

const router = Router();
router.use(requireAuth);

const stockLedger = `WITH booked AS (
  SELECT b.id AS batch_id, ri.product_id, r.id AS document_id, r.code, r.approved_at AS booked_at,
    'RECEIPT' AS entry_type, ri.quantity AS delta
  FROM stock_receipts r JOIN stock_receipt_items ri ON ri.receipt_id = r.id
  JOIN batches b ON b.product_id = ri.product_id AND b.batch_code = ri.batch_code
    AND (b.receipt_id = r.id OR (b.receipt_id IS NULL AND r.reviewed_at IS NULL))
  WHERE r.status = 'APPROVED'
  UNION ALL
  SELECT a.batch_id, i.product_id, s.id, s.code, s.approved_at, 'ISSUE', -a.quantity
  FROM stock_issues s JOIN stock_issue_items i ON i.issue_id = s.id
  JOIN stock_issue_allocations a ON a.issue_item_id = i.id WHERE s.status = 'APPROVED'
), batch_movement AS (
  SELECT batch_id, SUM(delta) AS net FROM booked GROUP BY batch_id
), ledger AS (
  SELECT * FROM booked
  UNION ALL
  SELECT b.id, b.product_id, NULL, b.batch_code, b.received_at, 'OPENING', b.quantity - COALESCE(bm.net, 0)
  FROM batches b LEFT JOIN batch_movement bm ON bm.batch_id = b.id
  WHERE b.quantity <> COALESCE(bm.net, 0)
)`;

router.get("/report", async (req, res, next) => {
  try {
    const start = validateDate(req.query.start, "Ngày bắt đầu");
    const end = validateDate(req.query.end, "Ngày kết thúc");
    if (end < start) throw new Error("Ngày kết thúc phải từ ngày bắt đầu trở đi.");
    const [rows] = await db.query(`${stockLedger}
      SELECT p.id, p.sku, p.name, p.unit,
        COALESCE(SUM(CASE WHEN l.booked_at < ? THEN l.delta END), 0) AS opening_quantity,
        COALESCE(SUM(CASE WHEN l.booked_at >= ? AND l.entry_type <> 'ISSUE' THEN l.delta END), 0) AS received_quantity,
        COALESCE(SUM(CASE WHEN l.booked_at >= ? AND l.entry_type = 'ISSUE' THEN -l.delta END), 0) AS issued_quantity,
        COALESCE(SUM(l.delta), 0) AS closing_quantity
      FROM products p LEFT JOIN ledger l ON l.product_id = p.id AND DATE(l.booked_at) <= ?
      WHERE p.archived = FALSE
      GROUP BY p.id ORDER BY p.sku`, [start, start, start, end]);
    res.json(rows);
  } catch (error) { next(error); }
});

router.get("/card", async (req, res, next) => {
  try {
    const start = validateDate(req.query.start, "Ngày bắt đầu");
    const end = validateDate(req.query.end, "Ngày kết thúc");
    if (end < start) throw new Error("Khoảng ngày không hợp lệ.");
    if (!/^[1-9]\d*$/.test(req.query.productId)) throw new Error("Chọn sản phẩm.");
    const [rows] = await db.query(`${stockLedger}, movements AS (
      SELECT document_id, code, entry_type, booked_at, SUM(delta) AS movement
      FROM ledger WHERE product_id = ? AND DATE(booked_at) <= ?
      GROUP BY document_id, code, entry_type, booked_at
    ), card AS (
      SELECT *, SUM(movement) OVER (ORDER BY booked_at, FIELD(entry_type,'OPENING','RECEIPT','ISSUE'), document_id, code
        ROWS UNBOUNDED PRECEDING) AS balance FROM movements
    )
    SELECT *, DATE(booked_at) < ? AS before_period FROM card
    ORDER BY booked_at, FIELD(entry_type,'OPENING','RECEIPT','ISSUE'), document_id, code`,
    [req.query.productId, end, start]);
    res.json(cardPeriod(rows));
  } catch (error) { next(error); }
});

export function cardPeriod(rows) {
  const first = rows.findIndex(row => !Number(row.before_period));
  const opening = rows[(first < 0 ? rows.length : first) - 1]?.balance ?? 0;
  return { opening, closing: rows.at(-1)?.balance ?? 0, entries: first < 0 ? [] : rows.slice(first) };
}

export default router;
