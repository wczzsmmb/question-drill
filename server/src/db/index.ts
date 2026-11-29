import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { migrations } from './migrations.js';

export type DB = Database.Database;

export function nowIso(): string {
  return new Date().toISOString();
}

export function openDatabase(file: string): DB {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}

export function migrate(db: DB): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`);
  const applied = new Set(
    (db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map(
      (r) => r.version,
    ),
  );
  for (const m of migrations) {
    if (applied.has(m.version)) continue;
    db.transaction(() => {
      db.exec(m.sql);
      m.run?.(db);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        m.version,
        m.name,
        nowIso(),
      );
    })();
  }
}

export function integrityCheck(db: DB): { ok: boolean; messages: string[] } {
  const rows = db.pragma('integrity_check') as { integrity_check: string }[];
  const messages = rows.map((r) => r.integrity_check);
  return { ok: messages.length === 1 && messages[0] === 'ok', messages };
}

/** 数据库连接持有者，恢复备份时需要关闭并重新打开。 */
export class DatabaseHolder {
  db: DB;
  constructor(public readonly file: string) {
    this.db = openDatabase(file);
  }
  close(): void {
    if (this.db.open) this.db.close();
  }
  reopen(): void {
    this.db = openDatabase(this.file);
  }
  replaceWith(sourceFile: string): void {
    this.close();
    for (const suffix of ['-wal', '-shm']) {
      const f = this.file + suffix;
      if (fs.existsSync(f)) fs.rmSync(f);
    }
    fs.copyFileSync(sourceFile, this.file);
    this.reopen();
  }
}
