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
