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
