import { readFile } from "node:fs/promises";

async function migrateHistory(connection) {
  const sql = await readFile(new URL("../../database/migrations/003_document_history.sql", import.meta.url), "utf8");
  await connection.query(sql);
  // Reconstruct only events with a recorded timestamp and an identifiable actor.
  for (const [table, key] of [["stock_receipts", "receipt_id"], ["stock_issues", "issue_id"]]) {
    for (const [actor, time, previous, status, reason] of [
      ["created_by", "created_at", "NULL", "'PENDING'", "NULL"],
      ["reviewed_by", "reviewed_at", "'PENDING'", "'READY'", "NULL"],
      ["approved_by", "approved_at", "IF(d.reviewed_at IS NULL,'PENDING','READY')", "d.status", "d.rejection_reason"]
    ]) {
      await connection.query(`INSERT INTO document_history
        (${key}, actor_id, previous_status, new_status, changed_at, reason)
        SELECT d.id, u.id, ${previous}, ${status}, d.${time}, ${reason}
        FROM ${table} d JOIN users u ON u.id = d.${actor}
        LEFT JOIN document_history h ON h.${key} = d.id AND h.new_status = ${status}
        WHERE h.id IS NULL AND d.${time} IS NOT NULL
        ${actor === "approved_by" ? "AND d.status IN ('APPROVED','REJECTED')" : ""}`);
    }
  }
}

// Additive and restartable: existing documents retain NULL request keys.
export async function migrateDocuments(connection) {
  for (const [table, index] of [["stock_receipts", "uq_receipt_request"], ["stock_issues", "uq_issue_request"]]) {
    const [columns] = await connection.query(`SHOW COLUMNS FROM ${table}`);
    const workflowColumns = table === "stock_receipts"
      ? [["inspection_reference", "VARCHAR(100) NULL"]]
      : [["issue_slip_reference", "VARCHAR(100) NULL"], ["receiver_name", "VARCHAR(180) NULL"]];
    for (const [name, definition] of [
      ["request_key", "CHAR(36) NULL"], ["request_hash", "CHAR(64) NULL"], ["rejection_reason", "VARCHAR(1000) NULL"],
      ["reference_code", "VARCHAR(100) NULL"], ["reviewed_by", "INT NULL"], ["reviewed_at", "DATETIME NULL"], ...workflowColumns
    ]) {
      if (!columns.some(column => column.Field === name)) await connection.query(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
    }
    if (!columns.find(column => column.Field === "status").Type.includes("'READY'")) {
      await connection.query(`ALTER TABLE ${table} MODIFY status ENUM('PENDING', 'APPROVED', 'REJECTED', 'READY') NOT NULL DEFAULT 'PENDING'`);
    }
    const [indexes] = await connection.query(`SHOW INDEX FROM ${table}`);
    if (!indexes.some(row => row.Key_name === index)) await connection.query(`ALTER TABLE ${table} ADD CONSTRAINT ${index} UNIQUE (created_by, request_key)`);
  }
  const [columns] = await connection.query("SHOW COLUMNS FROM stock_issues LIKE 'strategy'");
  // Never relabel completed documents. Only old databases with archived LIFO rows need the legacy value.
  const legacy = columns[0].Type.includes("'LIFO'");
  if (!columns[0].Type.includes("'AUTO'") || columns[0].Default !== "AUTO") {
    const values = legacy ? "'FEFO','FIFO','LIFO','AUTO'" : "'FEFO','FIFO','AUTO'";
    await connection.query(`ALTER TABLE stock_issues MODIFY strategy ENUM(${values}) NOT NULL DEFAULT 'AUTO'`);
  }
  if (legacy) {
    await connection.query("UPDATE stock_issues SET strategy = 'AUTO' WHERE status IN ('PENDING','READY') AND strategy = 'LIFO'");
    const [[archived]] = await connection.query("SELECT id FROM stock_issues WHERE strategy = 'LIFO' LIMIT 1");
    if (!archived) await connection.query("ALTER TABLE stock_issues MODIFY strategy ENUM('FEFO','FIFO','AUTO') NOT NULL DEFAULT 'AUTO'");
  }
  const [[method]] = await connection.query("SHOW COLUMNS FROM stock_issue_items LIKE 'allocation_method'");
  if (!method) await connection.query("ALTER TABLE stock_issue_items ADD allocation_method ENUM('FIFO','FEFO') NULL");
  const [[location]] = await connection.query("SHOW COLUMNS FROM stock_receipt_items LIKE 'location'");
  if (location.Null === "NO") await connection.query("ALTER TABLE stock_receipt_items MODIFY location VARCHAR(80) NULL");
  await migrateHistory(connection);
  for (const table of ["batches", "stock_receipt_items"]) {
    const [[expiry]] = await connection.query(`SHOW COLUMNS FROM ${table} LIKE 'expiry_date'`);
    if (expiry.Null === "NO") await connection.query(`ALTER TABLE ${table} MODIFY expiry_date DATE NULL`);
  }
  const [receiptColumns] = await connection.query("SHOW COLUMNS FROM batches LIKE 'receipt_id'");
  if (!receiptColumns.length) {
    await connection.query(`ALTER TABLE batches
      ADD COLUMN receipt_id INT NULL,
      ADD CONSTRAINT fk_batch_receipt FOREIGN KEY (receipt_id) REFERENCES stock_receipts(id),
      ADD CONSTRAINT uq_batch_receipt UNIQUE (product_id, batch_code, receipt_id)`);
  }
  const [legacyIndex] = await connection.query("SHOW INDEX FROM batches WHERE Key_name = 'uq_batch'");
  if (legacyIndex.length) await connection.query("ALTER TABLE batches DROP INDEX uq_batch");
}
