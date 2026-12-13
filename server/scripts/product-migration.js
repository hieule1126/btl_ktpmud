const storageType = "ENUM('DRY', 'TEMPERATURE_CONTROLLED') NULL";
const productColumns = {
  description: "VARCHAR(1000) NULL",
  archived: "BOOLEAN NOT NULL DEFAULT FALSE",
  product_group: "ENUM('CLEANROOM', 'PPE', 'PACKAGING', 'FILTRATION', 'INDUSTRIAL', 'SOLDERING_CHEMICALS') NULL",
  is_esd: "BOOLEAN NOT NULL DEFAULT FALSE",
  keep_packaging: "BOOLEAN NOT NULL DEFAULT FALSE",
  follow_sds: "BOOLEAN NOT NULL DEFAULT FALSE",
  sds_filename: "VARCHAR(180) NULL",
  sds_sha256: "CHAR(64) NULL",
  sds_pdf: "MEDIUMBLOB NULL",
  source_type: "ENUM('IN_HOUSE', 'SUPPLIER') NULL",
  supplier_name: "VARCHAR(180) NULL",
  supplier_document_kind: "ENUM('PRODUCT_INFO', 'LEGAL') NULL",
  supplier_document_filename: "VARCHAR(180) NULL",
  supplier_document_pdf: "MEDIUMBLOB NULL",
  temperature_min: "DECIMAL(5,2) NULL",
  temperature_max: "DECIMAL(5,2) NULL",
  storage_pending: "BOOLEAN NOT NULL DEFAULT TRUE"
};

export async function migrateProducts(connection) {
  const [columns] = await connection.query("SHOW COLUMNS FROM products");
  const existing = new Map(columns.map(column => [column.Field, column.Type]));
  const additions = Object.entries({ storage_type: storageType, ...productColumns })
    .filter(([name]) => !existing.has(name))
    .map(([name, definition]) => `ADD COLUMN ${name} ${definition}`);
  if (additions.length) await connection.query(`ALTER TABLE products ${additions.join(", ")}`);

  await connection.query(`UPDATE products SET storage_pending = TRUE
    WHERE follow_sds = TRUE AND sds_filename IS NULL AND storage_pending = FALSE`);

  const previousType = existing.get("storage_type");
  if (previousType?.includes("'FROZEN'")) {
    if (!previousType.includes("'TEMPERATURE_CONTROLLED'")) {
      await connection.query("ALTER TABLE products MODIFY storage_type ENUM('DRY', 'FROZEN', 'TEMPERATURE_CONTROLLED') NULL");
    }
    await connection.query(`UPDATE products SET storage_type = 'TEMPERATURE_CONTROLLED', storage_pending = TRUE
      WHERE storage_type = 'FROZEN'`);
    await connection.query(`ALTER TABLE products MODIFY storage_type ${storageType}`);
  }
}
