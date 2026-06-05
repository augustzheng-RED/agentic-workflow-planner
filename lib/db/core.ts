import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

export const databasePath = join(process.cwd(), "data", "agentic-workflow.db");
export const defaultWorkspacePath = process.cwd();

mkdirSync(dirname(databasePath), { recursive: true });

export const db = new Database(databasePath, {
  timeout: 5000
});

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");
