// ws_client_mapping data-access — extracted from session-do.ts (slice D6).
//
// The ws_client_mapping table records the participant/client identity behind each
// hibernation-safe WebSocket (keyed by ws_id), so the DO can route after waking.
// These are the pure-SQLite per-connection lifecycle helpers. The WS hub itself
// (upgrade/accept, broadcastToClients, the hibernation webSocketMessage / Close /
// Error handlers) is single-actor coordination and stays on the DO. The 24h
// stale-sweep lives with the message-trim housekeeping in messages.ts.

export function upsertWsClientMapping(
  sql: SqlStorage,
  wsId: string,
  participantId: string,
  clientId: string,
): void {
  sql.exec(
    "INSERT OR REPLACE INTO ws_client_mapping (ws_id, participant_id, client_id) VALUES (?, ?, ?)",
    wsId,
    participantId,
    clientId,
  );
}

export function deleteWsClientMapping(sql: SqlStorage, wsId: string): void {
  sql.exec("DELETE FROM ws_client_mapping WHERE ws_id = ?", wsId);
}
