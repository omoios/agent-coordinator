/**
 * SessionDO SQLite schema (DO slice D1).
 *
 * Extracted verbatim from SessionDO.initSchema so the ~140 lines of DDL live in
 * their own module. Idempotent (CREATE TABLE IF NOT EXISTS + INSERT OR IGNORE),
 * called on every DO construction so it survives hibernation. The DO still owns
 * the additive `ALTER TABLE session ADD COLUMN installation_id` at its call site
 * (it needs the DO's try/catch and is outside the IF-NOT-EXISTS path).
 *
 * `SqlStorage` is the Durable Object SQLite executor (ambient CF global).
 */
export function initSessionSchema(sql: SqlStorage): void {
  sql.exec(`
      CREATE TABLE IF NOT EXISTS session (
        id TEXT PRIMARY KEY,
        session_name TEXT,
        title TEXT,
        repo_owner TEXT,
        repo_name TEXT,
        repo_id TEXT,
        installation_id INTEGER,
        organization_id TEXT,
        actor_user_id TEXT,
        api_key_id TEXT,
        team_id TEXT,
        environment_profile_id TEXT,
        base_branch TEXT DEFAULT 'main',
        branch_name TEXT,
        base_sha TEXT,
        current_sha TEXT,
        opencode_session_id TEXT,
        model TEXT,
        reasoning_effort TEXT,
        status TEXT DEFAULT 'created',
        parent_session_id TEXT,
        spawn_source TEXT,
        spawn_depth INTEGER DEFAULT 0,
        code_server_enabled INTEGER DEFAULT 0,
        total_cost REAL DEFAULT 0,
        sandbox_settings TEXT,
        created_at INTEGER DEFAULT (unixepoch('subsecond')),
        updated_at INTEGER DEFAULT (unixepoch('subsecond'))
      )
    `);

  sql.exec(`
      CREATE TABLE IF NOT EXISTS participants (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        scm_user_id TEXT,
        scm_login TEXT,
        scm_email TEXT,
        scm_name TEXT,
        role TEXT DEFAULT 'member',
        scm_access_token_encrypted TEXT,
        scm_refresh_token_encrypted TEXT,
        ws_auth_token TEXT,
        joined_at INTEGER DEFAULT (unixepoch('subsecond'))
      )
    `);

  sql.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        author_id TEXT NOT NULL,
        content TEXT NOT NULL,
        source TEXT DEFAULT 'web',
        model TEXT,
        reasoning_effort TEXT,
        attachments TEXT,
        callback_context TEXT,
        status TEXT DEFAULT 'pending',
        error_message TEXT,
        created_at INTEGER DEFAULT (unixepoch('subsecond')),
        started_at INTEGER,
        completed_at INTEGER
      )
    `);

  sql.exec(`
      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        data TEXT,
        message_id TEXT,
        ack_id TEXT,
        created_at INTEGER DEFAULT (unixepoch('subsecond'))
      )
    `);

  sql.exec(`
      CREATE TABLE IF NOT EXISTS agent_run_events (
        run_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL,
        type TEXT NOT NULL,
        data TEXT,
        seq INTEGER NOT NULL,
        created_at INTEGER DEFAULT (unixepoch('subsecond')),
        UNIQUE(run_id, seq)
      )
    `);

  sql.exec(`
      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        url TEXT,
        metadata TEXT,
        created_at INTEGER DEFAULT (unixepoch('subsecond'))
      )
    `);

  sql.exec(`
      CREATE TABLE IF NOT EXISTS sandbox_state (
        id TEXT PRIMARY KEY DEFAULT 'default',
        status TEXT NOT NULL DEFAULT 'pending',
        modal_sandbox_id TEXT,
        modal_object_id TEXT,
        snapshot_id TEXT,
        snapshot_image_id TEXT,
        auth_token_hash TEXT,
        git_sync_status TEXT,
        last_heartbeat INTEGER DEFAULT 0,
        last_activity INTEGER DEFAULT 0,
        last_spawn_error TEXT,
        spawn_failure_count INTEGER DEFAULT 0,
        total_cost REAL DEFAULT 0,
        code_server_url TEXT,
        code_server_password TEXT,
        tunnel_urls TEXT,
        ttyd_url TEXT,
        ttyd_token TEXT,
        litellm_virtual_key TEXT,
        created_at INTEGER DEFAULT (unixepoch('subsecond'))
      )
    `);

  sql.exec(`
      CREATE TABLE IF NOT EXISTS ws_client_mapping (
        ws_id TEXT PRIMARY KEY,
        participant_id TEXT NOT NULL,
        client_id TEXT NOT NULL,
        created_at INTEGER DEFAULT (unixepoch('subsecond'))
      )
    `);

  sql.exec(`
      INSERT OR IGNORE INTO sandbox_state (id, status, last_heartbeat, last_activity)
      VALUES ('default', 'pending', 0, 0)
    `);
}
