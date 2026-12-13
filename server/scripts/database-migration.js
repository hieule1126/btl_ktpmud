import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import mysql from "mysql2/promise";
import { config } from "../src/config.js";
import { migrateDocuments } from "./document-migration.js";
import { migrateProducts } from "./product-migration.js";

const transientErrors = new Set([
  "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "PROTOCOL_CONNECTION_LOST", "ER_SERVER_SHUTDOWN"
]);
let migrationInProgress;

async function connectForMigration() {
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      return await mysql.createConnection({ ...config.db, multipleStatements: true, connectTimeout: 2_000 });
    } catch (error) {
      if (!transientErrors.has(error.code) || Date.now() >= deadline) throw error;
      await delay(1_000);
    }
  }
}

async function runMigration() {
  const connection = await connectForMigration();
  try {
    const [[{ acquired }]] = await connection.query(
      "SELECT GET_LOCK(SHA2(CONCAT('KhoSmart migration:', DATABASE()), 256), 60) AS acquired"
    );
    if (acquired !== 1) throw new Error("Không thể lấy khóa nâng cấp cơ sở dữ liệu. Hãy thử lại sau.");

    const [[adjustments]] = await connection.query(`SELECT 1 FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'stock_issue_adjustments'`);
    if (!adjustments) {
      const sql = await readFile(new URL("../../database/migrations/001_issue_adjustments.sql", import.meta.url), "utf8");
      await connection.query(sql);
    }
    await migrateDocuments(connection);
    await migrateProducts(connection);
    await connection.query(await readFile(new URL("../../database/migrations/002_receipt_profiles.sql", import.meta.url), "utf8"));
    await connection.query(await readFile(new URL("../../database/migrations/004_stock_counts.sql", import.meta.url), "utf8"));
    for (const [table, fields] of [
      ["stock_counts", { plan_filename: "VARCHAR(180)", plan_pdf: "MEDIUMBLOB" }],
      ["stock_count_items", { good_qty: "DECIMAL(20,2)", poor_qty: "DECIMAL(20,2)", damaged_qty: "DECIMAL(20,2)" }],
      ["receipt_sources", { director_filename: "VARCHAR(180)", director_sha256: "CHAR(64)", director_pdf: "MEDIUMBLOB" }],
      ["receipt_storage", { storage_note: "VARCHAR(500)" }]
    ]) {
      const [columns] = await connection.query(`SHOW COLUMNS FROM ${table}`);
      for (const [field, type] of Object.entries(fields)) {
        if (!columns.some(c => c.Field === field)) await connection.query(`ALTER TABLE ${table} ADD COLUMN ${field} ${type} NULL`);
      }
    }
    const [round] = await connection.query("SHOW COLUMNS FROM stock_counts WHERE Field='round_no'");
    if (!round.length) await connection.query("ALTER TABLE stock_counts ADD COLUMN round_no INT NOT NULL DEFAULT 1");
    await connection.query(await readFile(new URL("../../database/migrations/005_stock_count_recounts.sql", import.meta.url), "utf8"));
  } finally {
    // Closing the connection releases the migration lock, including after a failure.
    await connection.end();
  }
}

export function migrateDatabase() {
  migrationInProgress ??= runMigration().finally(() => { migrationInProgress = undefined; });
  return migrationInProgress;
}
