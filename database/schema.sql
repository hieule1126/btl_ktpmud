SET NAMES utf8mb4;
CREATE DATABASE IF NOT EXISTS warehouse_management
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE warehouse_management;

SET FOREIGN_KEY_CHECKS = 0;
DROP TABLE IF EXISTS stock_count_recounts;
DROP TABLE IF EXISTS stock_count_items;
DROP TABLE IF EXISTS stock_counts;
DROP TABLE IF EXISTS document_history;
DROP TABLE IF EXISTS receipt_storage;
DROP TABLE IF EXISTS receipt_sources;
DROP TABLE IF EXISTS stock_issue_adjustments;
DROP TABLE IF EXISTS stock_issue_allocations;
DROP TABLE IF EXISTS stock_issue_items;
DROP TABLE IF EXISTS stock_issues;
DROP TABLE IF EXISTS stock_receipt_items;
DROP TABLE IF EXISTS stock_receipts;
DROP TABLE IF EXISTS batches;
DROP TABLE IF EXISTS products;
DROP TABLE IF EXISTS users;
SET FOREIGN_KEY_CHECKS = 1;

CREATE TABLE users (
  id INT PRIMARY KEY AUTO_INCREMENT,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(150) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('WAREHOUSE_STAFF', 'WAREHOUSE_MANAGER') NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE products (
  id INT PRIMARY KEY AUTO_INCREMENT,
  sku VARCHAR(50) NOT NULL UNIQUE,
  description VARCHAR(1000) NULL,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  name VARCHAR(180) NOT NULL,
  unit VARCHAR(30) NOT NULL DEFAULT 'cái',
  product_group ENUM('CLEANROOM', 'PPE', 'PACKAGING', 'FILTRATION', 'INDUSTRIAL', 'SOLDERING_CHEMICALS') NULL,
  is_esd BOOLEAN NOT NULL DEFAULT FALSE,
  storage_type ENUM('DRY', 'TEMPERATURE_CONTROLLED') NULL,
  temperature_min DECIMAL(5,2) NULL,
  temperature_max DECIMAL(5,2) NULL,
  keep_packaging BOOLEAN NOT NULL DEFAULT FALSE,
  follow_sds BOOLEAN NOT NULL DEFAULT FALSE,
  sds_filename VARCHAR(180) NULL,
  sds_sha256 CHAR(64) NULL,
  sds_pdf MEDIUMBLOB NULL,
  source_type ENUM('IN_HOUSE', 'SUPPLIER') NULL,
  supplier_name VARCHAR(180) NULL,
  supplier_document_kind ENUM('PRODUCT_INFO', 'LEGAL') NULL,
  supplier_document_filename VARCHAR(180) NULL,
  supplier_document_pdf MEDIUMBLOB NULL,
  storage_pending BOOLEAN NOT NULL DEFAULT TRUE,
  minimum_stock DECIMAL(12,2) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE batches (
  id INT PRIMARY KEY AUTO_INCREMENT,
  product_id INT NOT NULL,
  receipt_id INT NULL,
  batch_code VARCHAR(80) NOT NULL,
  quantity DECIMAL(12,2) NOT NULL,
  expiry_date DATE NULL,
  location VARCHAR(80) NOT NULL,
  received_at DATE NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_batch_receipt UNIQUE (product_id, batch_code, receipt_id),
  INDEX idx_batches_receipt (receipt_id),
  CONSTRAINT fk_batch_product FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT ck_batch_quantity CHECK (quantity >= 0)
);

CREATE TABLE stock_receipts (
  id INT PRIMARY KEY AUTO_INCREMENT,
  code VARCHAR(50) NOT NULL UNIQUE,
  request_key CHAR(36) NULL,
  request_hash CHAR(64) NULL,
  rejection_reason VARCHAR(1000) NULL,
  supplier VARCHAR(180),
  reference_code VARCHAR(100) NULL,
  inspection_reference VARCHAR(100) NULL,
  reviewed_by INT NULL,
  reviewed_at DATETIME NULL,
  note TEXT,
  status ENUM('PENDING', 'APPROVED', 'REJECTED', 'READY') NOT NULL DEFAULT 'PENDING',
  created_by INT NOT NULL,
  approved_by INT NULL,
  approved_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_receipt_request UNIQUE (created_by, request_key),
  CONSTRAINT fk_receipt_creator FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT fk_receipt_approver FOREIGN KEY (approved_by) REFERENCES users(id)
);

CREATE TABLE stock_receipt_items (
  id INT PRIMARY KEY AUTO_INCREMENT,
  receipt_id INT NOT NULL,
  product_id INT NOT NULL,
  batch_code VARCHAR(80) NOT NULL,
  quantity DECIMAL(12,2) NOT NULL,
  expiry_date DATE NULL,
  location VARCHAR(80) NULL,
  CONSTRAINT fk_receipt_item_receipt FOREIGN KEY (receipt_id) REFERENCES stock_receipts(id) ON DELETE CASCADE,
  CONSTRAINT fk_receipt_item_product FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT ck_receipt_quantity CHECK (quantity > 0)
);

ALTER TABLE batches ADD CONSTRAINT fk_batch_receipt FOREIGN KEY (receipt_id) REFERENCES stock_receipts(id);

CREATE TABLE IF NOT EXISTS receipt_sources (
  receipt_id INT PRIMARY KEY,
  source_type ENUM('IN_HOUSE','SUPPLIER') NOT NULL,
  supplier_document_kind ENUM('PRODUCT_INFO','LEGAL'),
  supplier_document_filename VARCHAR(180),
  supplier_document_sha256 CHAR(64),
  director_filename VARCHAR(180),
  director_sha256 CHAR(64),
  director_pdf MEDIUMBLOB,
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
  storage_note VARCHAR(500),
  storage_pending BOOLEAN NOT NULL DEFAULT FALSE,
  FOREIGN KEY (item_id) REFERENCES stock_receipt_items(id) ON DELETE CASCADE
);

CREATE TABLE stock_issues (
  id INT PRIMARY KEY AUTO_INCREMENT,
  code VARCHAR(50) NOT NULL UNIQUE,
  request_key CHAR(36) NULL,
  request_hash CHAR(64) NULL,
  rejection_reason VARCHAR(1000) NULL,
  requested_by VARCHAR(180),
  reference_code VARCHAR(100) NULL,
  issue_slip_reference VARCHAR(100) NULL,
  reviewed_by INT NULL,
  reviewed_at DATETIME NULL,
  receiver_name VARCHAR(180) NULL,
  note TEXT,
  strategy ENUM('FEFO', 'FIFO', 'AUTO') NOT NULL DEFAULT 'AUTO',
  status ENUM('PENDING', 'APPROVED', 'REJECTED', 'READY') NOT NULL DEFAULT 'PENDING',
  created_by INT NOT NULL,
  approved_by INT NULL,
  approved_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_issue_request UNIQUE (created_by, request_key),
  CONSTRAINT fk_issue_creator FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT fk_issue_approver FOREIGN KEY (approved_by) REFERENCES users(id)
);

CREATE TABLE stock_issue_items (
  id INT PRIMARY KEY AUTO_INCREMENT,
  issue_id INT NOT NULL,
  product_id INT NOT NULL,
  quantity DECIMAL(12,2) NOT NULL,
  allocation_method ENUM('FIFO','FEFO') NULL,
  CONSTRAINT fk_issue_item_issue FOREIGN KEY (issue_id) REFERENCES stock_issues(id) ON DELETE CASCADE,
  CONSTRAINT fk_issue_item_product FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT ck_issue_quantity CHECK (quantity > 0)
);

CREATE TABLE stock_issue_allocations (
  id INT PRIMARY KEY AUTO_INCREMENT,
  issue_item_id INT NOT NULL,
  batch_id INT NOT NULL,
  quantity DECIMAL(12,2) NOT NULL,
  CONSTRAINT fk_allocation_item FOREIGN KEY (issue_item_id) REFERENCES stock_issue_items(id),
  CONSTRAINT fk_allocation_batch FOREIGN KEY (batch_id) REFERENCES batches(id),
  CONSTRAINT ck_allocation_quantity CHECK (quantity > 0)
);

CREATE TABLE stock_issue_adjustments (
  id INT PRIMARY KEY AUTO_INCREMENT,
  issue_id INT NOT NULL UNIQUE,
  reason VARCHAR(1000) NOT NULL,
  adjusted_by INT NOT NULL,
  adjusted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  suggested_allocations JSON NOT NULL,
  selected_allocations JSON NOT NULL,
  CONSTRAINT fk_adjustment_issue FOREIGN KEY (issue_id) REFERENCES stock_issues(id),
  CONSTRAINT fk_adjustment_user FOREIGN KEY (adjusted_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS document_history (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  receipt_id INT NULL,
  issue_id INT NULL,
  actor_id INT NOT NULL,
  previous_status ENUM('PENDING','READY') NULL,
  new_status ENUM('PENDING','READY','APPROVED','REJECTED') NOT NULL,
  changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reason VARCHAR(1000) NULL,
  CONSTRAINT ck_history_document CHECK ((receipt_id IS NULL) <> (issue_id IS NULL)),
  CONSTRAINT fk_history_receipt FOREIGN KEY (receipt_id) REFERENCES stock_receipts(id),
  CONSTRAINT fk_history_issue FOREIGN KEY (issue_id) REFERENCES stock_issues(id),
  CONSTRAINT fk_history_actor FOREIGN KEY (actor_id) REFERENCES users(id),
  CONSTRAINT uq_history_receipt UNIQUE (receipt_id, new_status),
  CONSTRAINT uq_history_issue UNIQUE (issue_id, new_status)
);

CREATE TABLE IF NOT EXISTS stock_counts (
  id INT PRIMARY KEY AUTO_INCREMENT,
  code VARCHAR(60) NOT NULL UNIQUE,
  kind ENUM('PERIODIC','ORDER') NOT NULL,
  reference_code VARCHAR(100) NOT NULL,
  planned_on DATE NOT NULL,
  team VARCHAR(500) NOT NULL,
  round_no INT NOT NULL DEFAULT 1,
  plan_filename VARCHAR(180) NULL,
  plan_pdf MEDIUMBLOB NULL,
  status ENUM('PLANNED','COUNTED','CONFIRMED') NOT NULL DEFAULT 'PLANNED',
  created_by INT NOT NULL,
  counted_by INT NULL,
  confirmed_by INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  counted_at DATETIME NULL,
  confirmed_at DATETIME NULL,
  conclusion VARCHAR(1000) NULL,
  FOREIGN KEY (created_by) REFERENCES users(id),
  FOREIGN KEY (counted_by) REFERENCES users(id),
  FOREIGN KEY (confirmed_by) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS stock_count_items (
  count_id INT NOT NULL,
  product_id INT NOT NULL,
  book_qty DECIMAL(20,2) NULL,
  actual_qty DECIMAL(20,2) NULL,
  good_qty DECIMAL(20,2) NULL,
  poor_qty DECIMAL(20,2) NULL,
  damaged_qty DECIMAL(20,2) NULL,
  quality ENUM('GOOD','POOR','DAMAGED') NULL,
  note VARCHAR(500) NULL,
  PRIMARY KEY (count_id, product_id),
  FOREIGN KEY (count_id) REFERENCES stock_counts(id),
  FOREIGN KEY (product_id) REFERENCES products(id),
  CHECK (actual_qty >= 0)
);

CREATE TABLE IF NOT EXISTS stock_count_recounts (
  count_id INT NOT NULL,
  round_no INT NOT NULL,
  counted_by INT NOT NULL,
  counted_at DATETIME NOT NULL,
  requested_by INT NOT NULL,
  requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reason VARCHAR(1000) NOT NULL,
  items JSON NOT NULL,
  PRIMARY KEY (count_id, round_no),
  FOREIGN KEY (count_id) REFERENCES stock_counts(id),
  FOREIGN KEY (counted_by) REFERENCES users(id),
  FOREIGN KEY (requested_by) REFERENCES users(id)
);

-- Mật khẩu của hai tài khoản mẫu: 123456
INSERT INTO users (full_name, email, password_hash, role) VALUES
('Nguyễn Minh Quản', 'quanly@kho.local', '$2a$10$wF80D9OqdY/b7Vfr8cRnBOMTISnArS9i/BL108/TrCtz/Pdeof5pu', 'WAREHOUSE_MANAGER'),
('Trần An Kho', 'nhanvien@kho.local', '$2a$10$wF80D9OqdY/b7Vfr8cRnBOMTISnArS9i/BL108/TrCtz/Pdeof5pu', 'WAREHOUSE_STAFF');

INSERT INTO products (sku, name, unit, minimum_stock, product_group, is_esd, storage_type) VALUES
('HD-001', 'Vải lau phòng sạch', 'túi', 40, 'CLEANROOM', 0, 'DRY'),
('HD-002', 'Găng tay Nitrile', 'đôi', 60, 'PPE', 0, 'DRY'),
('HD-003', 'Găng tay phòng sạch Grey phủ PU ngón', 'đôi', 30, 'CLEANROOM', 0, 'DRY'),
('HD-004', 'Băng dính chống tĩnh điện Hàn Quốc', 'cuộn', 25, 'PACKAGING', 1, 'DRY'),
('HD-005', 'Băng dính chịu nhiệt Kapton 20 mm', 'cuộn', 20, 'INDUSTRIAL', 0, 'DRY'),
('HD-006', 'Túi ESD', 'cái', 100, 'PACKAGING', 1, 'DRY'),
('HD-007', 'Nhíp ESD', 'cái', 15, 'INDUSTRIAL', 1, 'DRY'),
('HD-008', 'Giày phòng sạch', 'đôi', 20, 'CLEANROOM', 0, 'DRY'),
('HD-009', 'Bao ngón tay cao su có đai', 'túi', 30, 'CLEANROOM', 0, 'DRY'),
('HD-010', 'Thùng Danpla', 'cái', 10, 'PACKAGING', 0, 'DRY');

INSERT INTO batches (product_id, batch_code, quantity, expiry_date, location, received_at) VALUES
((SELECT id FROM products WHERE sku = 'HD-001'), 'VLP-2607', 120, NULL, 'A-01-01', '2026-07-10'),
((SELECT id FROM products WHERE sku = 'HD-002'), 'GTN-2607', 240, NULL, 'A-01-02', '2026-07-20'),
((SELECT id FROM products WHERE sku = 'HD-003'), 'GTP-2608', 75, NULL, 'B-01-01', '2026-08-10'),
((SELECT id FROM products WHERE sku = 'HD-004'), 'BDT-2608', 44, NULL, 'B-01-02', '2026-08-20'),
((SELECT id FROM products WHERE sku = 'HD-005'), 'KPT-2609', 65, NULL, 'C-01-01', '2026-09-10'),
((SELECT id FROM products WHERE sku = 'HD-006'), 'TES-2609', 500, NULL, 'C-01-02', '2026-09-20'),
((SELECT id FROM products WHERE sku = 'HD-007'), 'NES-2610', 35, NULL, 'D-01-01', '2026-10-10'),
((SELECT id FROM products WHERE sku = 'HD-008'), 'GPS-2610', 60, NULL, 'D-01-02', '2026-10-20'),
((SELECT id FROM products WHERE sku = 'HD-009'), 'BNT-2611', 90, NULL, 'E-01-01', '2026-11-10'),
((SELECT id FROM products WHERE sku = 'HD-010'), 'DPL-2611', 32, NULL, 'E-01-02', '2026-11-20');

