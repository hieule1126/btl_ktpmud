import { Router } from "express";
import { parseReceiptUpload, readReceipt, readPdf } from "../services/sds-upload.js";
import { db } from "../db.js";
import { requireAuth, requireManager, requireStaff } from "../middleware/auth.js";
import { validateDate, documentCode, textField } from "../services/document-validation.js";

const router = Router();
router.use(requireAuth);

function transaction(work) {
  return async (req, res, next) => {
    let conn;
    try {
      conn = await db.getConnection();
      await conn.beginTransaction();
      const result = await work(conn, req);
      await conn.commit();
      res.json(result);
    } catch (err) {
      if (conn) await conn.rollback().catch(() => {});
      next(err);
    } finally { conn?.release(); }
  };
}

function hundredths(value) {
  if (!["number", "string"].includes(typeof value) || !/^\d{1,12}(\.\d{1,2})?$/.test(String(value))) {
    throw new Error("Nhập đủ số lượng từng mức chất lượng, không âm, tối đa 2 chữ số thập phân.");
  }
  return Math.round(Number(value) * 100);
}

export function countedLines(lines, expected) {
  if (!Array.isArray(lines) || lines.length !== expected.length) throw new Error("Phải kiểm kê đủ các sản phẩm trong kế hoạch.");
  const byId = new Map(lines.map(row => [row?.productId, row]));
  return expected.map(row => {
    const input = byId.get(row.product_id);
    if (!input) throw new Error("Sản phẩm không khớp kế hoạch.");
    const good = hundredths(input.good);
    const poor = hundredths(input.poor);
    const damaged = hundredths(input.damaged);
    if (!["string", "number"].includes(typeof input.book) || !String(input.book).trim() || Number(input.book) !== Number(row.current_qty)) {
      throw new Error("Tồn sổ đã thay đổi. Mở lại kế hoạch và kiểm đếm lại trước khi lưu.");
    }
    return { ...row, actual: (good + poor + damaged) / 100, good: good / 100, poor: poor / 100, damaged: damaged / 100,
      note: textField(input.note ?? "", "Ghi chú", 500) };
  });
}

router.get("/", async (_req, res, next) => {
  try {
    const [rows] = await db.query(`SELECT c.id,c.code,c.kind,c.reference_code,c.planned_on,c.team,c.status,c.round_no,
      c.plan_filename,c.created_by,c.counted_by,c.confirmed_by,c.created_at,c.counted_at,c.confirmed_at,c.conclusion,
      (SELECT COUNT(*) FROM stock_count_items ci WHERE ci.count_id=c.id) AS line_count,
      u.full_name AS planner, v.full_name AS counter, w.full_name AS reviewer
      FROM stock_counts c JOIN users u ON u.id=c.created_by LEFT JOIN users v ON v.id=c.counted_by
      LEFT JOIN users w ON w.id=c.confirmed_by ORDER BY c.id DESC`);
    res.json(rows);
  } catch (err) { next(err); }
});

router.get("/:id/pdf", async (req, res, next) => {
  try {
    const [[plan]] = await db.execute("SELECT plan_filename, plan_pdf FROM stock_counts WHERE id=?", [req.params.id]);
    if (!plan?.plan_pdf) return res.status(404).json({ message: "Không tìm thấy PDF kế hoạch." });
    res.attachment(plan.plan_filename).set({
      "Content-Type": "application/pdf", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"
    }).send(plan.plan_pdf);
  } catch (err) { next(err); }
});

router.get("/:id/history", async (req, res, next) => {
  try {
    const [rows] = await db.query(`SELECT r.round_no,r.counted_at,r.requested_at,r.reason,r.items,
      u.full_name AS counter,v.full_name AS reviewer FROM stock_count_recounts r
      JOIN users u ON u.id=r.counted_by JOIN users v ON v.id=r.requested_by
      WHERE r.count_id=? ORDER BY r.round_no DESC`, [req.params.id]);
    res.json(rows.map(row => ({ ...row, items: typeof row.items === "string" ? JSON.parse(row.items) : row.items })));
  } catch (err) { next(err); }
});

router.get("/:id", async (req, res, next) => {
  try {
    const [rows] = await db.query(`SELECT i.*, p.sku,p.name,p.unit,
      COALESCE(i.book_qty,(SELECT COALESCE(SUM(b.quantity),0) FROM batches b WHERE b.product_id=i.product_id)) AS current_qty
      FROM stock_count_items i JOIN products p ON p.id=i.product_id WHERE count_id=? ORDER BY p.sku`, [req.params.id]);
    res.json(rows);
  } catch (err) { next(err); }
});

router.post("/", requireManager, parseReceiptUpload, transaction(async (conn, req) => {
  const { data, form } = await readReceipt(req, "kế hoạch kiểm kê");
  const { kind, reference, plannedOn, team, productIds } = data;
  const file = form && await readPdf(form, "plan", "kế hoạch kiểm kê");
  if (file && kind !== "PERIODIC") throw new Error("Chỉ đính kèm kế hoạch cho kiểm kê định kỳ.");
  if (!["ORDER","PERIODIC"].includes(kind)) throw new Error("Chọn loại kiểm kê.");
  const [products] = await conn.query("SELECT id FROM products WHERE archived=FALSE ORDER BY id");
  const selected = kind === "PERIODIC" ? products.map(p => p.id) : productIds;
  const active = new Set(products.map(p => p.id));
  if (!Array.isArray(selected) || !selected.length || new Set(selected).size !== selected.length || selected.some(id => !active.has(id))) throw new Error("Chọn sản phẩm cần kiểm kê.");
  const [plan] = await conn.query(`INSERT INTO stock_counts (code,kind,reference_code,planned_on,team,created_by,plan_filename,plan_pdf)
    VALUES (?,?,?,?,?,?,?,?)`, [documentCode("KK"), kind, textField(reference,"Số kế hoạch đã duyệt hoặc đơn hàng",100,true),
    validateDate(plannedOn,"Ngày kiểm kê"), textField(team,"Thành phần kiểm kê",500,true), req.user.id, file?.filename ?? null, file?.pdf ?? null]);
  await conn.query("INSERT INTO stock_count_items (count_id, product_id) VALUES ?", [selected.map(id => [plan.insertId,id])]);
  return { message: "Đã lập kế hoạch kiểm kê.", id: plan.insertId };
}));

async function lockPlan(conn, id, status, round) {
  const [[plan]] = await conn.query("SELECT status,round_no FROM stock_counts WHERE id=? FOR UPDATE", [id]);
  if (plan?.status !== status || plan.round_no !== round) throw new Error("Trạng thái kiểm kê đã thay đổi. Hãy tải lại danh sách.");
}

router.post("/:id/count", requireStaff, transaction(async (conn, req) => {
  const id = req.params.id;
  await lockPlan(conn,id,"PLANNED",req.body.round);
  const [lines] = await conn.query("SELECT product_id FROM stock_count_items WHERE count_id=? ORDER BY product_id", [id]);
  if (!lines.length) throw new Error("Kế hoạch không có sản phẩm.");
  // Lock in product order, including products without an existing batch.
  await conn.query("SELECT id FROM products WHERE id IN (?) ORDER BY id FOR UPDATE", [lines.map(line => line.product_id)]);
  const [batches] = await conn.query(
    "SELECT product_id, quantity FROM batches WHERE product_id IN (?) ORDER BY product_id, id FOR UPDATE",
    [lines.map(line => line.product_id)]
  );
  const totals = new Map();
  for (const batch of batches) {
    const hundredths = Math.round(Number(batch.quantity) * 100);
    totals.set(batch.product_id, (totals.get(batch.product_id) ?? 0) + hundredths);
  }
  for (const line of lines) line.current_qty = (totals.get(line.product_id) ?? 0) / 100;
  for (const row of countedLines(req.body.items, lines)) {
    await conn.query("UPDATE stock_count_items SET book_qty=?, actual_qty=?, good_qty=?, poor_qty=?, damaged_qty=?, quality=NULL, note=? WHERE count_id=? AND product_id=?",
      [row.current_qty,row.actual,row.good,row.poor,row.damaged,row.note,id,row.product_id]);
  }
  await conn.query("UPDATE stock_counts SET status='COUNTED', counted_at=NOW(), counted_by=? WHERE id=?", [req.user.id,id]);
  return {message:"Đã ghi nhận kết quả kiểm kê. Tồn kho giữ nguyên."};
}));

router.post("/:id/recount", requireManager, transaction(async (conn, req) => {
  const id = req.params.id;
  const reason = textField(req.body.reason, "Lý do yêu cầu kiểm đếm lại", 1000, true);
  await lockPlan(conn,id,"COUNTED",req.body.round);
  const [items] = await conn.query("SELECT i.*,p.sku,p.name,p.unit FROM stock_count_items i JOIN products p ON p.id=i.product_id WHERE i.count_id=? ORDER BY p.sku", [id]);
  if (!items.length) throw new Error("Kế hoạch không có sản phẩm.");
  // Archive the complete round before releasing the working lines for another count.
  await conn.query(`INSERT INTO stock_count_recounts (count_id,round_no,counted_by,counted_at,requested_by,reason,items)
    SELECT id,round_no,counted_by,counted_at,?,?,? FROM stock_counts WHERE id=?`,
    [req.user.id, reason, JSON.stringify(items), id]);
  await conn.query("UPDATE stock_count_items SET book_qty=NULL,actual_qty=NULL,quality=NULL,good_qty=NULL,poor_qty=NULL,damaged_qty=NULL,note=NULL WHERE count_id=?", [id]);
  await conn.query("UPDATE stock_counts SET status='PLANNED',round_no=round_no+1,counted_by=NULL,counted_at=NULL WHERE id=?", [id]);
  return { message: "Đã lưu lần đếm trước và gửi yêu cầu kiểm đếm lại." };
}));

router.post("/:id/confirm", requireManager, transaction(async (conn, req) => {
  await lockPlan(conn,req.params.id,"COUNTED",req.body.round);
  const conclusion = textField(req.body.conclusion,"Kết luận đối chiếu",1000,true);
  await conn.query("UPDATE stock_counts SET status='CONFIRMED', conclusion=?, confirmed_at=NOW(), confirmed_by=? WHERE id=?",
    [conclusion,req.user.id,req.params.id]);
  return {message:"Đã xác nhận biên bản. Chênh lệch không tự động điều chỉnh tồn."};
}));
export default router;
