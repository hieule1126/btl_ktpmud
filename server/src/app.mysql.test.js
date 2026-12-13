import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";
import { config } from "./config.js";

test("backend upgrades an old database at startup and repairs a missing catalog column while running", async t => {
  const database = `warehouse_startup_qa_${randomUUID().replaceAll("-", "")}`;
  const admin = await mysql.createConnection({ ...config.db, multipleStatements: true });
  const children = [];
  t.after(async () => {
    await Promise.all(children.map(async child => {
      if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
      const closed = once(child, "close");
      child.kill();
      await closed;
    }));
    try {
      await admin.query("DROP DATABASE IF EXISTS ??", [database]);
    } finally {
      await admin.end();
    }
  });

  const schemaFile = new URL("../../database/schema.sql", import.meta.url);
  const schema = (await readFile(schemaFile, "utf8")).replaceAll("warehouse_management", database);
  await admin.query(schema);
  await admin.query("ALTER TABLE products DROP COLUMN storage_type, DROP COLUMN product_group, DROP COLUMN source_type, DROP COLUMN archived");

  await admin.query("ALTER TABLE receipt_sources DROP COLUMN director_filename, DROP COLUMN director_sha256, DROP COLUMN director_pdf");
  await admin.query("ALTER TABLE receipt_storage DROP COLUMN storage_note");
  await admin.query("DROP TABLE stock_count_recounts, stock_count_items, stock_counts");

  const startBackend = async () => {
    const appFile = fileURLToPath(new URL("./app.js", import.meta.url));
    const child = spawn(process.execPath, [appFile], {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      env: { ...process.env, DB_NAME: database, PORT: "0" },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true
    });
    children.push(child);
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    const lines = createInterface({ input: child.stdout });
    try {
      const [line] = await once(lines, "line", { signal: AbortSignal.timeout(10_000) });
      const address = line.match(/http:\/\/localhost:(\d+)/);
      assert.ok(address, line);
      return `http://127.0.0.1:${address[1]}/api`;
    } catch (error) {
      throw new Error(`Backend did not become ready. ${stderr}`, { cause: error });
    } finally {
      lines.close();
    }
  };

  const catalog = async (baseUrl, endpoint) => {
    const login = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "quanly@kho.local", password: "123456" }),
      signal: AbortSignal.timeout(5_000)
    });
    assert.equal(login.status, 200);
    const { token } = await login.json();
    const response = await fetch(`${baseUrl}/catalog/${endpoint}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5_000)
    });
    assert.equal(response.status, 200);
    const rows = await response.json();
    return rows.sort((first, second) => first.id - second.id);
  };

  const [first, second] = await Promise.all([startBackend(), startBackend()]);
  await admin.query("SELECT director_filename, director_sha256, director_pdf FROM receipt_sources LIMIT 0");
  await admin.query("SELECT storage_note FROM receipt_storage LIMIT 0");
  await admin.query("SELECT c.id FROM stock_counts c JOIN stock_count_items i ON i.count_id = c.id LIMIT 0");
  const [legacy] = await admin.query("INSERT INTO products (sku, name, archived) VALUES ('OLD', 'Archived', TRUE)");
  await admin.query("INSERT INTO batches (product_id, batch_code, quantity, location, received_at) VALUES (?, 'OLD', 1, 'QA', CURDATE())", [legacy.insertId]);
  const products = await catalog(first, "products");
  const batches = await catalog(second, "batches");
  assert.equal(products.length, 10);
  assert.equal(batches.length, 10);
  assert.deepEqual(batches.map(row => row.product_id), products.map(row => row.id));
  assert.ok(products.every(row => row.sku.startsWith("HD-")));
  assert.ok(products.length > 0 && products.every(row => !("storage_type" in row) && !("source_type" in row)));
  assert.ok(batches.length > 0 && batches.every(row => row.storage_type === null));

  await admin.query("ALTER TABLE products DROP COLUMN storage_type");
  const [repairedProducts, repairedBatches] = await Promise.all([
    catalog(first, "products"), catalog(second, "batches")
  ]);
  assert.deepEqual(repairedProducts, products);
  assert.deepEqual(repairedBatches, batches);
});
