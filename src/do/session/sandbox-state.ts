// sandbox_state canonical accessors — extracted from session-do.ts (slice D7).
//
// sandbox_state is the DO's single-row sandbox FSM record. The field-by-field
// status transitions throughout spawn / watchdog / lifecycle ARE the actor's
// coordination ("motion") and stay on the DO; doSpawn (token mint + Modal call +
// circuit breaker + audit) also stays. These are the canonical read + generic
// setters the rest of the DO shares (the read's column list + the SandboxState
// shape live here so they have a single source of truth).

export interface SandboxState {
  id?: string;
  status:
    | "pending"
    | "spawning"
    | "connecting"
    | "ready"
    | "running"
    | "stale"
    | "stopped"
    | "failed";
  last_heartbeat: number;
  last_activity: number;
  auth_token_hash: string | null;
  modal_sandbox_id: string | null;
}

export function readSandboxState(sql: SqlStorage): SandboxState {
  const rows = [
    ...sql.exec(
      "SELECT status, last_heartbeat, last_activity, auth_token_hash, modal_sandbox_id FROM sandbox_state WHERE id = 'default'",
    ),
  ];
  if (rows.length === 0) {
    return {
      status: "pending",
      last_heartbeat: 0,
      last_activity: 0,
      auth_token_hash: null,
      modal_sandbox_id: null,
    };
  }
  const row = rows[0];
  return {
    status: String(row.status) as SandboxState["status"],
    last_heartbeat: Number(row.last_heartbeat),
    last_activity: Number(row.last_activity),
    auth_token_hash: row.auth_token_hash ? String(row.auth_token_hash) : null,
    modal_sandbox_id: row.modal_sandbox_id ? String(row.modal_sandbox_id) : null,
  };
}

export function setSandboxStatus(sql: SqlStorage, status: SandboxState["status"]): void {
  sql.exec("UPDATE sandbox_state SET status = ? WHERE id = 'default'", status);
}

export function touchSandboxHeartbeat(sql: SqlStorage, now: number): void {
  sql.exec(
    "UPDATE sandbox_state SET last_heartbeat = ?, last_activity = ? WHERE id = 'default'",
    now,
    now,
  );
}
