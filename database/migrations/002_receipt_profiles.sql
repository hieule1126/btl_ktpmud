CREATE TABLE IF NOT EXISTS receipt_sources (
  receipt_id INT PRIMARY KEY,
  source_type ENUM('IN_HOUSE','SUPPLIER') NOT NULL,
  supplier_document_kind ENUM('PRODUCT_INFO','LEGAL'),
  supplier_document_filename VARCHAR(180),
  supplier_document_sha256 CHAR(64),
  supplier_document_pdf MEDIUMBLOB,
  FOREIGN KEY (receipt_id) REFERENCES stock_receipts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS receipt_storage (
  item_id INT PRIMARY KEY,
  storage_type ENUM('DRY','TEMPERATURE_CONTROLLED') NOT NULL,
  temperature_min DECIMAL(5,2),
  temperature_max DECIMAL(5,2),
  keep_packaging BOOLEAN NOT NULL,
  follow_sds BOOLEAN NOT NULL,
  sds_filename VARCHAR(180),
  sds_sha256 CHAR(64),
  sds_pdf MEDIUMBLOB,
  storage_pending BOOLEAN NOT NULL DEFAULT FALSE,
  FOREIGN KEY (item_id) REFERENCES stock_receipt_items(id) ON DELETE CASCADE
);
