CREATE TABLE api_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    base_url TEXT NOT NULL,
    api_key TEXT NOT NULL,
    description TEXT,
    submitter_ip TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    success_count INTEGER DEFAULT 0,
    fail_count INTEGER DEFAULT 0,
    hidden INTEGER NOT NULL DEFAULT 0,
    last_checked DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_hidden ON api_keys(hidden);
CREATE INDEX idx_last_checked ON api_keys(last_checked);
