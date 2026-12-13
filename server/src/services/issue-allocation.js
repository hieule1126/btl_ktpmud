import { createHash } from "node:crypto";
import { normalizeItems } from "./document-validation.js";

export function allocationReviewToken(items) {
  return createHash("sha256").update(JSON.stringify(items.map(item => ({
    id: item.id, method: item.allocation_method, quantity: item.quantity, allocations: item.allocations, available_batches: item.available_batches
  })))).digest("hex");
}

// Quantities are DECIMAL(12,2) in MySQL. Allocate in hundredths to avoid rounding drift.
const units = value => Math.round(Number(value) * 100);

export async function planIssue(conn, items, { lock = false, strategy = "AUTO" } = {}) {
  if (!["AUTO", "FIFO", "FEFO"].includes(strategy)) throw new Error("Chỉ hỗ trợ AUTO, FIFO hoặc FEFO.");
  const methods = new Map();
  normalizeItems(items, false, true);
  const stock = new Map();
  const candidates = new Map();
  // Scan each product in stable order when confirming concurrent documents.
  for (const productId of [...new Set(items.map(item => item.product_id))].sort((a, b) => a - b)) {
    const [batches] = await conn.query(`SELECT * FROM batches
      WHERE product_id = ? AND quantity > 0 AND (expiry_date >= CURDATE() OR expiry_date IS NULL)
      ORDER BY received_at ASC, id ASC${lock ? " FOR UPDATE" : ""}`, [productId]);
    // SQL has ordered by receipt date and id. Stable sorting preserves FIFO for ties.
    const method = strategy === "AUTO" ? (batches.some(b => b.expiry_date != null) ? "FEFO" : "FIFO") : strategy;
    methods.set(productId, method);
    if (method === "FEFO") {
      batches.sort((a, b) => {
        if (a.expiry_date == null || b.expiry_date == null) return Number(a.expiry_date == null) - Number(b.expiry_date == null);
        return a.expiry_date < b.expiry_date ? -1 : a.expiry_date > b.expiry_date ? 1 : 0;
      });
    }
    stock.set(productId, batches.map(batch => ({ ...batch, remaining: units(batch.quantity) })));
    candidates.set(productId, batches.map(batch => ({
      batch_id: batch.id, batch_code: batch.batch_code, quantity: Number(batch.quantity),
      expiry_date: batch.expiry_date, received_at: batch.received_at, location: batch.location
    })));
  }
  return items.map(item => {
    const batches = stock.get(item.product_id);
    const available = batches.reduce((sum, batch) => sum + batch.remaining, 0);
    let remaining = units(item.quantity);
    const allocations = [];
    for (const batch of batches) {
      if (remaining <= 0) break;
      const allocated = Math.min(remaining, batch.remaining);
      if (!allocated) continue;
      allocations.push({
        batch_id: batch.id, batch_code: batch.batch_code, quantity: allocated / 100,
        expiry_date: batch.expiry_date, received_at: batch.received_at, location: batch.location
      });
      batch.remaining -= allocated;
      remaining -= allocated;
    }
    return { ...item, allocation_method: methods.get(item.product_id), available_quantity: available / 100, shortage_quantity: remaining / 100,
      available_batches: candidates.get(item.product_id), allocations };
  });
}
