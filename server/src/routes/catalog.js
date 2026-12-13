import { textField } from "../services/document-validation.js";
import { Router } from "express";
import { db } from "../db.js";
import { requireAuth, requireManager } from "../middleware/auth.js";
import { migrateDatabase } from "../../scripts/database-migration.js";
import { normalizeClassification, receiptStorageColumns, sourceColumns } from "../services/product-classification.js";

const router = Router();
router.use(requireAuth);

async function queryCatalog(sql) {
  try {
    return await db.query(sql);
  } catch (error) {
    if (error.code !== "ER_BAD_FIELD_ERROR") throw error;
    await migrateDatabase();
    return db.query(sql);
  }
}

router.get("/products", async (_req, res, next) => {
  try {
    const [rows] = await queryCatalog(`
      SELECT p.id, p.sku, p.name, p.description, p.unit, p.minimum_stock, p.created_at, p.product_group, p.is_esd,
        COALESCE(SUM(b.quantity), 0) AS current_stock
      FROM products p LEFT JOIN batches b ON b.product_id = p.id AND b.quantity > 0
      WHERE p.archived = FALSE
      GROUP BY p.id ORDER BY p.created_at DESC, p.sku`);
    res.json(rows);
  } catch (error) { next(error); }
});

router.get("/products/:id/:attachment(sds|supplier-document)", async (req, res, next) => {
  try {
    const sql = req.params.attachment === "sds"
      ? "SELECT sds_filename AS filename, sds_pdf AS pdf FROM products WHERE id = ? AND follow_sds = TRUE"
      : "SELECT supplier_document_filename AS filename, supplier_document_pdf AS pdf FROM products WHERE id = ? AND source_type = 'SUPPLIER'";
    const [[product]] = await db.execute(sql, [req.params.id]);
    if (!product?.pdf) return res.status(404).json({ message: "Sản phẩm chưa có tệp PDF này." });
    res.attachment(product.filename).set({
      "Content-Type": "application/pdf", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"
    }).send(product.pdf);
  } catch (error) { next(error); }
});

router.post("/products", requireManager, async (req, res, next) => {
  try {
    const { sku, name, unit = "cái", minimumStock = 0, classification } = req.body;
    if (!sku || !name) return res.status(400).json({ message: "Mã và tên sản phẩm là bắt buộc." });
    const profile = normalizeClassification(classification);
    const [result] = await db.query("INSERT INTO products SET ?", [{
      sku: sku.trim(), name: name.trim(), description: textField(req.body.description ?? "", "Mô tả", 1000), unit, minimum_stock: Number(minimumStock), ...profile
    }]);
    res.status(201).json({ id: result.insertId, message: "Đã thêm sản phẩm." });
  } catch (error) { next(error); }
});

router.patch("/products/:id/classification", requireManager, async (req, res, next) => {
  try {
    const changes = normalizeClassification(req.body);
    if (req.body.description !== undefined) changes.description = textField(req.body.description, "Mô tả", 1000);
    const [result] = await db.query("UPDATE products SET ? WHERE id = ?", [changes, req.params.id]);
    if (!result.affectedRows) return res.status(404).json({ message: "Không tìm thấy sản phẩm." });
    res.json({ message: "Đã cập nhật phân loại sản phẩm." });
  } catch (error) { next(error); }
});

router.get("/receipts/:id/:attachment(sds|supplier-document|director)", async (req, res, next) => {
  try {
    const sql = req.params.attachment === "sds"
      ? "SELECT sds_filename AS filename, sds_pdf AS pdf FROM receipt_storage WHERE item_id = ?"
      : req.params.attachment === "director"
      ? "SELECT director_filename AS filename, director_pdf AS pdf FROM receipt_sources WHERE receipt_id = ?"
      : "SELECT supplier_document_filename AS filename, supplier_document_pdf AS pdf FROM receipt_sources WHERE receipt_id = ?";
    const [[file]] = await db.execute(sql, [req.params.id]);
    if (!file?.pdf) return res.status(404).json({ message: "Không tìm thấy hồ sơ." });
    res.attachment(file.filename).set({
      "Content-Type": "application/pdf", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"
    }).send(file.pdf);
  } catch (error) { next(error); }
});

router.get("/batches", async (_req, res, next) => {
  try {
    const [rows] = await queryCatalog(`
      SELECT b.*, r.code AS receipt_code, p.sku, p.name AS product_name, p.unit, ${receiptStorageColumns},
        st.item_id AS storage_item_id, ${sourceColumns}, r.supplier AS supplier_name,
        p.source_type AS legacy_source, p.supplier_name AS legacy_supplier,
        p.supplier_document_filename AS legacy_filename, p.supplier_document_kind AS legacy_kind
      FROM batches b JOIN products p ON p.id = b.product_id
      LEFT JOIN stock_receipts r ON r.id = b.receipt_id
      LEFT JOIN receipt_sources src ON src.receipt_id = r.id
      LEFT JOIN receipt_storage st ON st.item_id = (
        SELECT MIN(i.id) FROM stock_receipt_items i WHERE i.receipt_id = b.receipt_id
          AND i.product_id = b.product_id AND i.batch_code = b.batch_code
      )
      WHERE p.archived = FALSE
      ORDER BY b.received_at ASC, b.id ASC`);
    res.json(rows);
  } catch (error) { next(error); }
});

export default router;

