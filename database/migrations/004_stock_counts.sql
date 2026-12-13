CREATE TABLE IF NOT EXISTS stock_counts (
  id INT PRIMARY KEY AUTO_INCREMENT,
  code VARCHAR(60) NOT NULL UNIQUE,
  kind ENUM('PERIODIC','ORDER') NOT NULL,
  reference_code VARCHAR(100) NOT NULL,
  planned_on DATE NOT NULL,
  team VARCHAR(500) NOT NULL,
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
  quality ENUM('GOOD','POOR','DAMAGED') NULL,
  note VARCHAR(500) NULL,
  PRIMARY KEY (count_id, product_id),
  FOREIGN KEY (count_id) REFERENCES stock_counts(id),
  FOREIGN KEY (product_id) REFERENCES products(id),
  CHECK (actual_qty >= 0)
);
