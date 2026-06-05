type SchemaDatabase = {
  exec(sql: string): unknown;
  prepare(sql: string): {
    all(): Array<{ name: string }>;
  };
};

export function initializeDatabaseSchema(db: SchemaDatabase, defaultWorkspacePath: string) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      workspace_path TEXT NOT NULL,
      description TEXT,
      hot_memory TEXT,
      project_user_memory TEXT,
      default_provider TEXT,
      default_model TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      title TEXT,
      selected_provider TEXT NOT NULL,
      selected_model TEXT NOT NULL,
      workspace_path TEXT NOT NULL DEFAULT '${defaultWorkspacePath.replaceAll("'", "''")}',
      edit_mode TEXT NOT NULL DEFAULT 'read_only',
      workflow_status TEXT NOT NULL DEFAULT 'active',
      summary TEXT,
      active_run_id TEXT,
      total_estimated_cost_usd REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      parent_run_id TEXT,
      trigger_message_id TEXT,
      trigger_user_content TEXT NOT NULL,
      original_user_content TEXT NOT NULL,
      status TEXT NOT NULL,
      failure_stage TEXT,
      error_message TEXT,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (parent_run_id) REFERENCES runs(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS run_events (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      payload_json TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      run_id TEXT,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      image_attachment_json TEXT,
      sequence INTEGER NOT NULL,
      compacted INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS model_calls (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      run_id TEXT,
      assistant_message_id TEXT,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      input_tokens INTEGER,
      output_tokens INTEGER,
      total_tokens INTEGER,
      reasoning_tokens INTEGER,
      cached_input_tokens INTEGER,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      finish_reason TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (assistant_message_id) REFERENCES messages(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      run_id TEXT,
      title TEXT NOT NULL,
      description TEXT,
      status TEXT NOT NULL DEFAULT 'todo',
      sort_order INTEGER NOT NULL,
      depends_on_task_ids TEXT NOT NULL DEFAULT '[]',
      acceptance_criteria TEXT NOT NULL DEFAULT '[]',
      execution_notes TEXT,
      verification_result TEXT,
      blocked_reason TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tool_calls (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      run_id TEXT,
      tool_name TEXT NOT NULL,
      input_json TEXT NOT NULL,
      output_json TEXT,
      status TEXT NOT NULL,
      error_message TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS session_search (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      run_id TEXT,
      source_type TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      keywords_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE SET NULL
    );
  `);

  migrateLegacyProjectsTable();
  ensureColumn("projects", "description", "TEXT");
  ensureColumn("projects", "hot_memory", "TEXT");
  ensureColumn("projects", "project_user_memory", "TEXT");
  ensureColumn("projects", "default_provider", "TEXT");
  ensureColumn("projects", "default_model", "TEXT");
  ensureColumn("sessions", "project_id", "TEXT");
  ensureColumn("sessions", "summary", "TEXT");
  ensureColumn("sessions", "workspace_path", `TEXT NOT NULL DEFAULT '${defaultWorkspacePath.replaceAll("'", "''")}'`);
  ensureColumn("sessions", "edit_mode", "TEXT NOT NULL DEFAULT 'read_only'");
  ensureColumn("sessions", "active_run_id", "TEXT");
  ensureColumn("sessions", "total_estimated_cost_usd", "REAL NOT NULL DEFAULT 0");
  ensureColumn("messages", "run_id", "TEXT");
  ensureColumn("messages", "image_attachment_json", "TEXT");
  ensureColumn("messages", "compacted", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn("messages", "estimated_cost_usd", "REAL NOT NULL DEFAULT 0");
  ensureColumn("model_calls", "run_id", "TEXT");
  ensureColumn("model_calls", "estimated_cost_usd", "REAL NOT NULL DEFAULT 0");
  ensureColumn("tasks", "run_id", "TEXT");
  ensureColumn("tasks", "depends_on_task_ids", "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn("tasks", "acceptance_criteria", "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn("tasks", "execution_notes", "TEXT");
  ensureColumn("tasks", "verification_result", "TEXT");
  ensureColumn("tasks", "blocked_reason", "TEXT");
  ensureColumn("tool_calls", "run_id", "TEXT");

  function ensureColumn(table: string, column: string, definition: string) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;

    if (!columns.some((row) => row.name === column)) {
      try {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      } catch (error) {
        if (!(error instanceof Error) || !/duplicate column name/i.test(error.message)) {
          throw error;
        }
      }
    }
  }

  function migrateLegacyProjectsTable() {
    const columns = db.prepare("PRAGMA table_info(projects)").all() as Array<{ name: string }>;
    const hasLegacyColumns = columns.some((row) => row.name === "summary" || row.name === "working_memory");

    if (!hasLegacyColumns) {
      return;
    }

    try {
      db.exec("PRAGMA foreign_keys = OFF");
      db.exec("BEGIN");
      db.exec(`
        CREATE TABLE projects__new (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          workspace_path TEXT NOT NULL,
          description TEXT,
          hot_memory TEXT,
          project_user_memory TEXT,
          default_provider TEXT,
          default_model TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        INSERT INTO projects__new (
          id,
          name,
          workspace_path,
          description,
          hot_memory,
          project_user_memory,
          default_provider,
          default_model,
          created_at,
          updated_at
        )
        SELECT
          id,
          name,
          workspace_path,
          description,
          COALESCE(hot_memory, summary),
          COALESCE(project_user_memory, working_memory),
          default_provider,
          default_model,
          created_at,
          updated_at
        FROM projects;

        DROP TABLE projects;
        ALTER TABLE projects__new RENAME TO projects;
      `);
      db.exec("COMMIT");
    } catch (error) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // Ignore rollback errors and rethrow the original failure.
      }

      throw error;
    } finally {
      db.exec("PRAGMA foreign_keys = ON");
    }
  }
}
