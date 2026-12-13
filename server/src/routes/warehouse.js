import { Router } from "express";
import { db } from "../db.js";
import { requireAuth, requireDocumentCreator, requireManager, requireStaff } from "../middleware/auth.js";
import { planIssue, allocationReviewToken } from "../services/issue-allocation.js";
import { documentCode, normalizeItems, validateReceipt, reviewLocations, checkProducts, textField, requestIdentity, digest } from "../services/document-validation.js";
import { sourceColumns, receiptStorageColumns, productStorageFields } from "../services/product-classification.js";

import { parseReceiptUpload, readReceipt, attachment } from "../services/sds-upload.js";
import { normalizeStorage } from "../services/product-classification.js";

const router = Router();
router.use(requireAuth);

async function recordEvent(conn, kind, id, actor, previous, status, reason = null) {
  await conn.query(`INSERT INTO document_history
    (receipt_id, issue_id, actor_id, previous_status, new_status, reason)
    VALUES (?, ?, ?, ?, ?, ?)`, [kind === "receipts" ? id : null, kind === "issues" ? id : null, actor, previous, status, reason]);
}

function receiptReviewToken(items, profiles, receipt, rules) {
  return digest({ items, rules, supplier: receipt.supplier, source: receipt.source_type,
    director: receipt.director_sha256, kind: receipt.supplier_document_kind, document: receipt.supplier_document_sha256, storage: profiles.map(profile => [...productStorageFields, "storage_note"].map(field => profile[field])) });
}

async function replayCreation(conn, table, identity, userId, res) {
  const [[existing]] = await conn.query(`SELECT id, code, request_hash FROM ${table} WHERE created_by = ? AND request_key = ?`, [userId, identity.key]);
  if (!existing) return false;
  if (existing.request_hash !== identity.hash) throw new Error("Mã yêu cầu đã dùng cho nội dung khác. Vui lòng tạo phiếu mới.");
  res.json({ id: existing.id, code: existing.code, message: "Phiếu đã được ghi nhận trước đó; không tạo thêm phiếu trùng." });
  return true;
}

router.get("/dashboard", async (_req, res, next) => {
  try {
    const [[summary]] = await db.query(`
      SELECT
        (SELECT COUNT(*) FROM products WHERE archived = FALSE) AS product_count,
        (SELECT COUNT(DISTINCT b.product_id, b.batch_code) FROM batches b JOIN products p ON p.id = b.product_id
          WHERE p.archived = FALSE AND b.quantity > 0) AS batch_count,
        (SELECT COUNT(*) FROM products p WHERE p.archived = FALSE AND
          COALESCE((SELECT SUM(b.quantity) FROM batches b WHERE b.product_id = p.id), 0) <= p.minimum_stock) AS low_stock_count,
        (SELECT COUNT(*) FROM stock_receipts WHERE status IN ('PENDING', 'READY')) +
        (SELECT COUNT(*) FROM stock_issues WHERE status IN ('PENDING', 'READY')) AS pending_count`);
    res.json({ summary });
  } catch (error) { next(error); }
});

router.get("/receipts", async (_req, res, next) => {
  try {
    const [rows] = await db.query(`
      SELECT r.*, u.full_name AS creator_name, a.full_name AS approver_name,
        COUNT(ri.id) AS item_lines
      FROM stock_receipts r JOIN users u ON u.id = r.created_by
      LEFT JOIN users a ON a.id = r.approved_by LEFT JOIN stock_receipt_items ri ON ri.receipt_id = r.id
      GROUP BY r.id ORDER BY r.created_at DESC`);
    res.json(rows);
  } catch (error) { next(error); }
});

router.post("/receipts", requireDocumentCreator, parseReceiptUpload, async (req, res, next) => {
  try {
    const { data, form } = await readReceipt(req);
    const supplier = textField(data.supplier, "Nhà cung cấp hoặc bộ phận sản xuất", 180, true);
    const note = textField(data.note ?? "", "Ghi chú", 5000);
    const items = normalizeItems(data.items, true);
    if (!["SUPPLIER", "IN_HOUSE"].includes(data.sourceType)) throw new Error("Chọn nguồn hàng.");
    const external = data.sourceType === "SUPPLIER";
    const productPdf = external || Boolean(form?.has("supplierDocument"));
    const source = {
      source_type: data.sourceType, supplier_document_kind: productPdf ? "PRODUCT_INFO" : null,
      ...await attachment(form, "directorApproval", "director", "văn bản đồng ý nhập kho của giám đốc", true),
      ...await attachment(form, "supplierDocument", "supplier_document", "thông tin sản phẩm", productPdf)
    };
    if (data.supplierDocumentKind && data.supplierDocumentKind !== "PRODUCT_INFO") throw new Error("Chọn đúng PDF thông tin sản phẩm.");
    const profiles = [];
    for (const [index, line] of data.items.entries()) {
      try {
        const storage = normalizeStorage(line);
        profiles.push({ ...storage, ...await attachment(form, "sds-" + index, "sds", "SDS", storage.follow_sds) });
      } catch (error) { throw new Error(`Dòng ${index + 1}: ${error.message}`); }
    }
    const identity = requestIdentity(data, { supplier, note, items,
      source: { ...source, supplier_document_pdf: undefined, director_pdf: undefined },
      profiles: profiles.map(({ sds_pdf, ...metadata }) => metadata) });
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      if (await replayCreation(conn, "stock_receipts", identity, req.user.id, res)) { await conn.commit(); return; }
      const code = documentCode("PN");
      const [receipt] = await conn.query(
        "INSERT INTO stock_receipts (code, supplier, note, status, created_by, request_key, request_hash) VALUES (?, ?, ?, 'PENDING', ?, ?, ?)",
        [code, supplier, note, req.user.id, identity.key, identity.hash]
      );
      await conn.query("INSERT INTO receipt_sources SET ?", [{ receipt_id: receipt.insertId, ...source }]);
      await validateReceipt(conn, items, { lock: true, profiles, pending: true });
      for (const [index, item] of items.entries()) {
        const [line] = await conn.query(`INSERT INTO stock_receipt_items
          (receipt_id, product_id, batch_code, quantity, expiry_date, location)
          VALUES (?, ?, ?, ?, ?, ?)`,
          [receipt.insertId, item.productId, item.batchCode, Number(item.quantity), item.expiryDate, item.location]);
        await conn.query("INSERT INTO receipt_storage SET ?", [{ item_id: line.insertId, ...profiles[index] }]);
      }
      await recordEvent(conn, "receipts", receipt.insertId, req.user.id, null, "PENDING");
      await conn.commit();
      res.status(201).json({ id: receipt.insertId, code, message: "Đã gửi yêu cầu nhập kho để kiểm tra." });
    } catch (error) {
      await conn.rollback();
      if (error.code === "ER_DUP_ENTRY" && await replayCreation(conn, "stock_receipts", identity, req.user.id, res)) return;
      throw error;
    } finally { conn.release(); }
  } catch (error) { next(error); }
});

router.get("/issues", async (_req, res, next) => {
  try {
    const [rows] = await db.query(`
      SELECT i.*, u.full_name AS creator_name, a.full_name AS approver_name, COUNT(ii.id) AS item_lines
      FROM stock_issues i JOIN users u ON u.id = i.created_by
      LEFT JOIN users a ON a.id = i.approved_by LEFT JOIN stock_issue_items ii ON ii.issue_id = i.id
      GROUP BY i.id ORDER BY i.created_at DESC`);
    res.json(rows);
  } catch (error) { next(error); }
});

router.post("/issues", requireDocumentCreator, async (req, res, next) => {
  try {
    const strategy = "AUTO";
    if (req.body.strategy !== undefined && req.body.strategy !== strategy) throw new Error("Hệ thống tự chọn FIFO hoặc FEFO theo sản phẩm.");
    const requestedBy = textField(req.body.requestedBy, "Bộ phận yêu cầu", 180, true);
    const reference = textField(req.body.reference, "Số phiếu đề nghị cấp vật tư", 100, true);
    const note = textField(req.body.note ?? "", "Ghi chú", 5000);
    const items = normalizeItems(req.body.items);
    const identity = requestIdentity(req.body, { requestedBy, reference, note, strategy, items });
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      if (await replayCreation(conn, "stock_issues", identity, req.user.id, res)) { await conn.commit(); return; }
      const code = documentCode("PX");
      const [issue] = await conn.query(
        "INSERT INTO stock_issues (code, requested_by, reference_code, note, strategy, status, created_by, request_key, request_hash) VALUES (?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)",
        [code, requestedBy, reference, note, strategy, req.user.id, identity.key, identity.hash]
      );
      await checkProducts(conn, items);
      for (const item of items) {
        await conn.query("INSERT INTO stock_issue_items (issue_id, product_id, quantity) VALUES (?, ?, ?)",
          [issue.insertId, item.productId, Number(item.quantity)]);
      }
      await recordEvent(conn, "issues", issue.insertId, req.user.id, null, "PENDING");
      await conn.commit();
      res.status(201).json({ id: issue.insertId, code, message: "Đã ghi nhận đề nghị xuất kho để kiểm tra tồn." });
    } catch (error) {
      await conn.rollback();
      if (error.code === "ER_DUP_ENTRY" && await replayCreation(conn, "stock_issues", identity, req.user.id, res)) return;
      throw error;
    } finally { conn.release(); }
  } catch (error) { next(error); }
});

router.get("/:kind/:id", async (req, res, next) => {
  const isReceipt = req.params.kind === "receipts";
  if (!isReceipt && req.params.kind !== "issues") return res.status(404).json({ message: "Loại phiếu không hợp lệ." });
  const table = isReceipt ? "stock_receipts" : "stock_issues";
  const itemTable = isReceipt ? "stock_receipt_items" : "stock_issue_items";
  const foreignKey = isReceipt ? "receipt_id" : "issue_id";
  try {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [[document]] = await conn.query(`SELECT d.*${isReceipt ? `, ${sourceColumns}` : ""}, u.full_name AS creator_name, a.full_name AS approver_name, v.full_name AS reviewer_name
        FROM ${table} d ${isReceipt ? "LEFT JOIN receipt_sources src ON src.receipt_id = d.id" : ""} JOIN users u ON u.id = d.created_by
        LEFT JOIN users a ON a.id = d.approved_by LEFT JOIN users v ON v.id = d.reviewed_by WHERE d.id = ?`, [req.params.id]);
      if (!document) {
        await conn.rollback();
        return res.status(404).json({ message: "Không tìm thấy phiếu." });
      }
      let [items] = await conn.query(`SELECT i.*, p.sku, p.name AS product_name, p.unit${isReceipt ? `, ${receiptStorageColumns}, st.item_id AS storage_item_id` : ""}
        FROM ${itemTable} i JOIN products p ON p.id = i.product_id
        ${isReceipt ? "LEFT JOIN receipt_storage st ON st.item_id = i.id" : ""}
        WHERE i.${foreignKey} = ? ORDER BY i.id`, [document.id]);
      const inProgress = ["PENDING", "READY"].includes(document.status);
      if (isReceipt && inProgress) {
        try {
          const normalized = normalizeItems(items, true, true);
          const rules = await validateReceipt(conn, normalized, { pending: document.status === "PENDING" });
          if (document.status === "PENDING") {
            items.forEach((line, i) => {
              line.existing_location = rules[i].existing;
              line.location_group = items[rules[i].first].id;
            });
          }
          document.can_approve = true;
          document.review_token = receiptReviewToken(normalized, items, document, rules);
        } catch (error) {
          document.can_approve = false;
          document.validation_error = error.message;
        }
      } else if (!isReceipt && inProgress) {
        items = await planIssue(conn, items, { strategy: document.strategy });
        document.can_approve = items.length > 0 && items.every(item => item.shortage_quantity === 0);
        document.review_token = allocationReviewToken(items);
      } else if (!isReceipt) {
        const [allocations] = await conn.query(`SELECT a.issue_item_id, a.batch_id, a.quantity,
          b.batch_code, b.expiry_date, b.received_at, b.location
          FROM stock_issue_allocations a JOIN batches b ON b.id = a.batch_id
          JOIN stock_issue_items i ON i.id = a.issue_item_id WHERE i.issue_id = ? ORDER BY a.id`, [document.id]);
        items = items.map(item => ({ ...item, allocations: allocations.filter(row => row.issue_item_id === item.id) }));
        const [[adjustment]] = await conn.query(`SELECT a.*, u.full_name AS adjusted_by_name
          FROM stock_issue_adjustments a JOIN users u ON u.id = a.adjusted_by WHERE a.issue_id = ?`, [document.id]);
        document.adjustment = adjustment || null;
      }
      const [history] = await conn.query(`SELECT h.*, u.full_name AS actor_name FROM document_history h
        JOIN users u ON u.id = h.actor_id WHERE h.${foreignKey} = ? ORDER BY h.changed_at, h.id`, [document.id]);
      await conn.commit();
      res.json({ ...document, items, history });
    } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
  } catch (error) { next(error); }
});

function receiptAction(action) {
  return async (req, res, next) => {
    try {
      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        const [[receipt]] = await conn.query(`SELECT d.*, ${sourceColumns} FROM stock_receipts d LEFT JOIN receipt_sources src ON src.receipt_id = d.id WHERE d.id = ? FOR UPDATE`, [req.params.id]);
        const expected = action === "complete" ? "READY" : "PENDING";
        if (!receipt || receipt.status !== expected) {
          throw new Error("Trạng thái phiếu nhập không phù hợp với thao tác. Vui lòng tải lại phiếu.");
        }
        const [items] = await conn.query("SELECT * FROM stock_receipt_items WHERE receipt_id = ? ORDER BY id FOR UPDATE", [receipt.id]);
        const normalized = normalizeItems(items, true, true);
        const rules = await validateReceipt(conn, normalized, { lock: true, pending: action === "review" });
        const [profiles] = await conn.query(`SELECT ${receiptStorageColumns}
          FROM stock_receipt_items i JOIN products p ON p.id = i.product_id
          LEFT JOIN receipt_storage st ON st.item_id = i.id
          WHERE i.receipt_id = ? ORDER BY i.id FOR UPDATE`, [receipt.id]);
        if (req.body?.reviewToken !== receiptReviewToken(normalized, profiles, receipt, rules)) {
          throw new Error("Nội dung phiếu, vị trí lô hoặc yêu cầu bảo quản đã thay đổi, hoặc phiếu chưa được xem. Vui lòng tải lại chi tiết trước khi duyệt.");
        }
        if (action === "review") {
          if (req.body?.confirmed !== true) throw new Error("Xác nhận đã kiểm tra văn bản đồng ý nhập kho, hàng theo chứng từ và vị trí lưu kho đáp ứng yêu cầu bảo quản.");
          const reference = textField(req.body?.checkReference, "Số biên bản kiểm tra đã ký", 100, true);
          const locations = reviewLocations(normalized, rules, req.body.locations);
          for (const [i, line] of items.entries()) {
            await conn.query("UPDATE stock_receipt_items SET location = ? WHERE id = ? AND receipt_id = ?",
              [locations[i], line.id, receipt.id]);
          }
          await conn.query("UPDATE stock_receipts SET status = 'READY', inspection_reference = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?", [reference, req.user.id, receipt.id]);
          await recordEvent(conn, "receipts", receipt.id, req.user.id, "PENDING", "READY");
          await conn.commit();
          return res.json({ message: "Đã xác nhận hàng đạt kiểm tra. Thủ kho có thể ghi nhận nhập kho." });
        }
        if (req.body?.confirmed !== true) throw new Error("Xác nhận đã nhập hàng theo phiếu nhập kho có đủ chữ ký.");
        for (const item of items) {
          await conn.query(`INSERT INTO batches (product_id, receipt_id, batch_code, quantity, expiry_date, location, received_at)
            VALUES (?, ?, ?, ?, ?, ?, CURDATE()) ON DUPLICATE KEY UPDATE quantity = quantity + VALUES(quantity)`,
            [item.product_id, receipt.id, item.batch_code.trim(), item.quantity, item.expiry_date, item.location.trim()]);
        }
        await conn.query("UPDATE stock_receipts SET status = 'APPROVED', approved_by = ?, approved_at = NOW() WHERE id = ?", [req.user.id, receipt.id]);
        await recordEvent(conn, "receipts", receipt.id, req.user.id, "READY", "APPROVED");
        await conn.commit();
        res.json({ message: "Đã ghi nhận nhập kho và cập nhật tồn kho." });
      } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
    } catch (error) { next(error); }
  };
}

router.post("/receipts/:id/review", requireManager, receiptAction("review"));
router.post("/receipts/:id/approve", requireStaff, receiptAction("complete"));

function issueAction(action) {
  return async (req, res, next) => {
    try {
      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        const [[issue]] = await conn.query("SELECT * FROM stock_issues WHERE id = ? FOR UPDATE", [req.params.id]);
        const expected = action === "complete" ? "READY" : "PENDING";
        if (!issue || issue.status !== expected) {
          throw new Error("Trạng thái phiếu xuất không phù hợp với thao tác. Vui lòng tải lại phiếu.");
        }
        const [items] = await conn.query("SELECT * FROM stock_issue_items WHERE issue_id = ? ORDER BY id", [issue.id]);
        const suggestedPlan = await planIssue(conn, items, { lock: true, strategy: issue.strategy });
        if (!suggestedPlan.length || suggestedPlan.some(item => item.shortage_quantity > 0)) {
          const shortages = suggestedPlan.filter(item => item.shortage_quantity > 0).map(item => `Sản phẩm #${item.product_id}: yêu cầu ${item.quantity}, khả dụng cho dòng ${item.available_quantity}, thiếu ${item.shortage_quantity}`).join("; ");
          throw new Error(`Không đủ tồn kho khả dụng sau khi loại lô hết hạn. ${shortages}. Vui lòng xem lại chi tiết phiếu.`);
        }
        if (req.body?.reviewToken !== allocationReviewToken(suggestedPlan)) {
          throw new Error("Phân bổ lô đã thay đổi hoặc chưa được xem. Vui lòng tải lại chi tiết phiếu trước khi duyệt.");
        }
        if (action === "review") {
          if (req.body?.confirmed !== true) throw new Error("Xác nhận đề nghị đã được duyệt và tồn kho đáp ứng yêu cầu.");
          const reference = textField(req.body?.checkReference, "Số phiếu lĩnh vật tư BM.SX.01.06", 100, true);
          const requestReference = issue.reference_code || textField(req.body?.reference, "Số chứng từ yêu cầu", 100, true);
          await conn.query("UPDATE stock_issues SET reference_code = ?, status = 'READY', issue_slip_reference = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?", [requestReference, reference, req.user.id, issue.id]);
          await recordEvent(conn, "issues", issue.id, req.user.id, "PENDING", "READY");
          await conn.commit();
          return res.json({ message: "Đã kiểm tra đề nghị và tồn kho. Thủ kho có thể giao hàng theo phiếu xuất." });
        }
        const receiver = textField(req.body?.receiver, "Họ tên người nhận", 180, true);
        if (req.body?.confirmed !== true) throw new Error("Xác nhận người nhận đã kiểm và ký nhận hàng.");
        for (const item of suggestedPlan) {
          await conn.query("UPDATE stock_issue_items SET allocation_method = ? WHERE id = ?", [item.allocation_method, item.id]);
          for (const allocation of item.allocations) {
            await conn.query("UPDATE batches SET quantity = quantity - ? WHERE id = ?", [allocation.quantity, allocation.batch_id]);
            await conn.query("INSERT INTO stock_issue_allocations (issue_item_id, batch_id, quantity) VALUES (?, ?, ?)", [item.id, allocation.batch_id, allocation.quantity]);
          }
        }
        await conn.query("UPDATE stock_issues SET status = 'APPROVED', approved_by = ?, approved_at = NOW(), receiver_name = ? WHERE id = ?", [req.user.id, receiver, issue.id]);
        await recordEvent(conn, "issues", issue.id, req.user.id, "READY", "APPROVED");
        await conn.commit();
        res.json({ message: "Đã ghi nhận xuất kho và cập nhật tồn kho." });
      } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
    } catch (error) { next(error); }
  };
}

router.post("/issues/:id/review", requireManager, issueAction("review"));
router.post("/issues/:id/approve", requireStaff, issueAction("complete"));

router.post("/:kind/:id/reject", requireManager, async (req, res, next) => {
  try {
    const table = req.params.kind === "receipts" ? "stock_receipts" : req.params.kind === "issues" ? "stock_issues" : null;
    if (!table) return res.status(404).json({ message: "Loại phiếu không hợp lệ." });
    const reason = textField(req.body?.reason, "Lý do từ chối", 1000, true);
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [[doc]] = await conn.query(`SELECT id, status FROM ${table} WHERE id = ? FOR UPDATE`, [req.params.id]);
      if (!doc || !["PENDING", "READY"].includes(doc.status)) {
        await conn.rollback();
        return res.status(400).json({ message: "Phiếu đã được xử lý." });
      }
      const previousStatus = doc.status;
      await conn.query(`UPDATE ${table} SET status = 'REJECTED', rejection_reason = ?, approved_by = ?, approved_at = NOW() WHERE id = ?`, [reason, req.user.id, doc.id]);
      await recordEvent(conn, req.params.kind, doc.id, req.user.id, previousStatus, "REJECTED", reason);
      await conn.commit();
      res.json({ message: "Đã từ chối phiếu." });
    } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
  } catch (error) { next(error); }
});

export default router;

