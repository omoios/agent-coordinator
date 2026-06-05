# events-no-backoff — EventsClient reconnects without exponential backoff

[Parent: 2026 events-no-backoff](../gaps-and-issues.md#2026-events-no-backoff--eventsclient-reconnects-without-exponential-backoff)

## Current State

**File**: `/Users/kevinhill/Coding/Projects/agent-coordinator/packages/sdk/src/events.ts` (200 lines)

The `EventsClient` has a single fixed 3-second reconnect delay with no backoff, jitter, max retries, heartbeat/ping, or close-code awareness. If the server is down, it keeps hammering every 3 seconds forever.

### Problem 1: Fixed reconnect delay — line 1

```ts
// Line 1
const RECONNECT_DELAY_MS = 3000;
```

A single constant. No progression, no cap, no jitter. Every reconnect attempt waits exactly 3 seconds regardless of how many times it has failed.

### Problem 2: `scheduleReconnect()` — lines 153–162

```ts
// Lines 153-162
private scheduleReconnect(): void {
  if (this.reconnectTimer || this.mockMode || !this.url || !this.apiKey) {
    return;
  }

  this.reconnectTimer = setTimeout(() => {
    this.reconnectTimer = null;
    this.doConnect();
  }, RECONNECT_DELAY_MS);
}
```

- No retry counter — reconnects infinitely
- No exponential backoff — always 3 seconds
- No jitter — thundering-herd problem if multiple clients reconnect simultaneously
- No max retry limit — runs forever if server is permanently down

### Problem 3: No heartbeat/ping — lines 115–131

```ts
// Lines 115-131 (inside doConnect)
ws.onopen = () => {
  this.connected = true;
};
ws.onclose = () => {
  this.ws = null;
  this.connected = false;
  this.scheduleReconnect();
};
ws.onerror = () => {
  this.connected = false;
};
```

- `onopen` does not start a heartbeat interval
- `onclose` is the only reconnect trigger — a silent connection drop (e.g., NAT timeout, idle proxy) may never fire `onclose` if the TCP half-open is never detected
- `onerror` sets `connected = false` but does NOT call `scheduleReconnect()` — if a WebSocket error occurs without a close event, the client stays disconnected with `connected = false` and never retries
- No `ping()`/`pong()` protocol — the WS can go silent and the client won't detect it

### Problem 4: No close-code awareness — lines 124–128

```ts
ws.onclose = () => {
  this.ws = null;
  this.connected = false;
  this.scheduleReconnect();  // ← same path for ALL close codes
};
```

- Close code `1000` (Normal Closure) triggers reconnect — a clean shutdown by the server should NOT reconnect
- Close code `1001` (Going Away) — server is shutting down, should back off
- Close code `1006` (Abnormal Closure) — should reconnect with backoff (correct behavior today but no backoff)
- Close code `1008` (Policy Violation), `1011` (Internal Error) — different recovery strategies
- All codes → same `scheduleReconnect()` call with same 3-second delay

### Problem 5: Blob messages silently dropped — lines 182–188

```ts
// Lines 186-188
if (typeof Blob !== "undefined" && raw instanceof Blob) {
  return null;  // ← silently dropped
}
```

Blob messages are not read via `.text()` or `.arrayBuffer()` — they return `null` and the event is lost. `parseEvent` returns `null` → `dispatch` is not called.

### Problem 6: No `disconnect()` cleanup of in-flight reconnect — lines 69–82

```ts
// Lines 69-82
disconnect(): void {
  this.clearReconnectTimer();

  if (this.ws) {
    this.ws.onclose = null;
    this.ws.onerror = null;
    this.ws.onmessage = null;
    this.ws.onopen = null;
    this.ws.close();
    this.ws = null;
  }

  this.connected = false;
}
```

`disconnect()` clears the reconnect timer, but does NOT:
- Clear the retry count state (not applicable today since there is no counter)
- Reset any heartbeat interval (not applicable today since there is no heartbeat)
- After `disconnect()` + `connect()` re-call, a new reconnect should start from attempt 0 — currently it does because there's no counter, but adding one requires resetting in `connect()`

---

## Required Changes

### Change 1: Replace fixed constant with backoff configuration

**File**: `packages/sdk/src/events.ts`
**Location**: Line 1 (delete the constant), add config interface before the `EventsClient` class

**Replace** (line 1):
```ts
const RECONNECT_DELAY_MS = 3000;
```

**With** (insert before `export class EventsClient` at line 27):
```ts
export interface ReconnectConfig {
  /** Initial backoff delay in ms (default: 1000) */
  initialDelayMs: number;
  /** Maximum backoff delay in ms (default: 30000) */
  maxDelayMs: number;
  /** Multiplier applied each retry (default: 2) */
  multiplier: number;
  /** Maximum number of consecutive retries before giving up (default: 10) */
  maxRetries: number;
  /** Jitter fraction — random delay added as +/- fraction of current delay (default: 0.1 = ±10%) */
  jitterFraction: number;
}

const DEFAULT_RECONNECT_CONFIG: ReconnectConfig = {
  initialDelayMs: 1000,
  maxDelayMs: 30_000,
  multiplier: 2,
  maxRetries: 10,
  jitterFraction: 0.1,
};

/** Close codes where reconnect should be attempted */
const RECOVERABLE_CLOSE_CODES = new Set([1001, 1006, 1011, 1012, 1013, 1014]);

/** Close codes where reconnect should NOT be attempted */
const TERMINAL_CLOSE_CODES = new Set([1000, 1008, 1003, 1002, 1009, 1010]);
```

### Change 2: Add class fields for backoff state

**File**: `packages/sdk/src/events.ts`
**Location**: After line 34 (`private mockMode = false;`), add new fields

**Insert after line 34**:
```ts
private reconnectConfig: ReconnectConfig = { ...DEFAULT_RECONNECT_CONFIG };
private retryCount = 0;
private heartbeatInterval: ReturnType<typeof setInterval> | null = null;
private lastPongTime = 0;
private readonly HEARTBEAT_INTERVAL_MS = 15_000;  // send ping every 15s
private readonly PONG_TIMEOUT_MS = 30_000;         // consider dead after 30s
```

### Change 3: Add configuration setter

**File**: `packages/sdk/src/events.ts`
**Location**: After line 57 (after `off` method)

**Insert**:
```ts
/** Override default reconnect configuration. Call BEFORE connect(). */
configureReconnect(config: Partial<ReconnectConfig>): void {
  this.reconnectConfig = { ...DEFAULT_RECONNECT_CONFIG, ...config };
}
```

### Change 4: Reset retry count in `connect()`

**File**: `packages/sdk/src/events.ts`
**Location**: Inside `connect()` method, after line 43 (`this.mockMode = false;`)

**Insert after line 43**:
```ts
// Reset retry count on explicit connect — backoff restarts fresh
this.retryCount = 0;
```

### Change 5: Rewrite `scheduleReconnect()` with exponential backoff + max retries + jitter

**File**: `packages/sdk/src/events.ts`
**Location**: Lines 153–162

**Replace** (lines 153–162):
```ts
private scheduleReconnect(): void {
  if (this.reconnectTimer || this.mockMode || !this.url || !this.apiKey) {
    return;
  }

  this.reconnectTimer = setTimeout(() => {
    this.reconnectTimer = null;
    this.doConnect();
  }, RECONNECT_DELAY_MS);
}
```

**With**:
```ts
private scheduleReconnect(closeCode?: number): void {
  // Don't reconnect if already scheduled, in mock mode, or missing config
  if (this.reconnectTimer || this.mockMode || !this.url || !this.apiKey) {
    return;
  }

  // Terminal close codes — do not reconnect (normal closure, policy violation, etc.)
  if (closeCode !== undefined && TERMINAL_CLOSE_CODES.has(closeCode)) {
    return;
  }

  // Max retries exceeded — stop reconnecting
  if (this.retryCount >= this.reconnectConfig.maxRetries) {
    console.warn(
      `[EventsClient] Max reconnect attempts (${this.reconnectConfig.maxRetries}) reached. Giving up.`,
    );
    return;
  }

  // Calculate exponential backoff delay: initial * multiplier^retryCount
  const { initialDelayMs, maxDelayMs, multiplier, jitterFraction } = this.reconnectConfig;
  let delay = Math.min(
    initialDelayMs * Math.pow(multiplier, this.retryCount),
    maxDelayMs,
  );

  // Apply jitter: ± jitterFraction of the current delay
  const jitter = delay * jitterFraction;
  delay += (Math.random() * 2 - 1) * jitter;  // random in [-jitter, +jitter]
  delay = Math.max(100, Math.round(delay));   // floor at 100ms, round to integer

  // Non-terminal or unexpected close → back off more aggressively
  const isRecoverable = closeCode === undefined || RECOVERABLE_CLOSE_CODES.has(closeCode);
  if (!isRecoverable) {
    delay = Math.min(delay * 2, maxDelayMs);
  }

  this.retryCount++;

  this.reconnectTimer = setTimeout(() => {
    this.reconnectTimer = null;
    this.doConnect();
  }, delay);
}
```

### Change 6: Update `connect()` to accept optional ReconnectConfig

**File**: `packages/sdk/src/events.ts`
**Location**: Lines 36–50

**Replace** (lines 36–50):
```ts
connect(url: string, apiKey: string): void {
  const normalizedUrl = this.normalizeBaseUrl(url);
  const shouldReconnect =
    this.url !== normalizedUrl || this.apiKey !== apiKey || this.mockMode;

  this.url = normalizedUrl;
  this.apiKey = apiKey;
  this.mockMode = false;

  if (!shouldReconnect && (this.ws || this.reconnectTimer || this.connected)) {
    return;
  }

  this.doConnect();
}
```

**With**:
```ts
connect(url: string, apiKey: string, config?: Partial<ReconnectConfig>): void {
  const normalizedUrl = this.normalizeBaseUrl(url);
  const shouldReconnect =
    this.url !== normalizedUrl || this.apiKey !== apiKey || this.mockMode;

  this.url = normalizedUrl;
  this.apiKey = apiKey;
  this.mockMode = false;

  // Apply custom config if provided
  if (config) {
    this.reconnectConfig = { ...DEFAULT_RECONNECT_CONFIG, ...config };
  }

  // Reset retry count on explicit connect
  this.retryCount = 0;

  if (!shouldReconnect && (this.ws || this.reconnectTimer || this.connected)) {
    return;
  }

  this.doConnect();
}
```

### Change 7: Add heartbeat/ping to `doConnect()`

**File**: `packages/sdk/src/events.ts`
**Location**: Inside `doConnect()`, add to `ws.onopen` handler and start interval

**Replace lines 115–131**:
```ts
ws.onopen = () => {
  this.connected = true;
};
ws.onmessage = (message: MessageEvent) => {
  const parsed = this.parseEvent(message.data);
  if (parsed) {
    this.dispatch(parsed);
  }
};
ws.onclose = () => {
  this.ws = null;
  this.connected = false;
  this.scheduleReconnect();
};
ws.onerror = () => {
  this.connected = false;
};
```

**With**:
```ts
ws.onopen = () => {
  this.connected = true;
  this.retryCount = 0;               // reset retry count on successful connection
  this.startHeartbeat();
};
ws.onmessage = (message: MessageEvent) => {
  // Handle pong responses
  const data = typeof message.data === "string" ? message.data : null;
  if (data === "pong") {
    this.lastPongTime = Date.now();
    return;
  }

  const parsed = this.parseEvent(message.data);
  if (parsed) {
    this.dispatch(parsed);
  }
};
ws.onclose = (event: CloseEvent) => {
  this.stopHeartbeat();
  this.ws = null;
  this.connected = false;
  this.scheduleReconnect(event.code);
};
ws.onerror = () => {
  this.connected = false;
  // onerror is always followed by onclose in standard WebSocket implementations,
  // so scheduleReconnect is called from onclose — but if for some reason it isn't,
  // we trigger reconnect here too with no close code (recoverable).
  if (this.ws) {
    // Don't double-call onclose; if ws is still set, onclose may not fire
    this.stopHeartbeat();
    this.ws = null;
    this.scheduleReconnect();
  }
};
```

### Change 8: Add heartbeat methods

**File**: `packages/sdk/src/events.ts`
**Location**: Insert new methods after `clearReconnectTimer()` (after line 171)

**Insert**:
```ts
private startHeartbeat(): void {
  this.stopHeartbeat(); // clear any existing interval
  this.lastPongTime = Date.now();

  this.heartbeatInterval = setInterval(() => {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.stopHeartbeat();
      return;
    }

    // If we haven't received a pong in too long, consider the connection dead
    if (Date.now() - this.lastPongTime > this.PONG_TIMEOUT_MS) {
      this.stopHeartbeat();
      this.connected = false;
      if (this.ws) {
        this.ws.onclose = null; // prevent onclose from firing a second reconnect
        this.ws.close(3000, "Heartbeat timeout");
        this.ws = null;
      }
      this.scheduleReconnect(1006); // Abnormal closure — trigger reconnect with backoff
      return;
    }

    // Send ping
    try {
      this.ws.send("ping");
    } catch {
      // If send fails, the connection is dead — close and reconnect
      this.stopHeartbeat();
      this.connected = false;
      if (this.ws) {
        this.ws.onclose = null;
        this.ws.close(3000, "Ping send failed");
        this.ws = null;
      }
      this.scheduleReconnect(1006);
    }
  }, this.HEARTBEAT_INTERVAL_MS);
}

private stopHeartbeat(): void {
  if (this.heartbeatInterval !== null) {
    clearInterval(this.heartbeatInterval);
    this.heartbeatInterval = null;
  }
}
```

### Change 9: Update `disconnect()` to also stop heartbeat

**File**: `packages/sdk/src/events.ts`
**Location**: Lines 69–82

**Replace** (lines 69–82):
```ts
disconnect(): void {
  this.clearReconnectTimer();

  if (this.ws) {
    this.ws.onclose = null;
    this.ws.onerror = null;
    this.ws.onmessage = null;
    this.ws.onopen = null;
    this.ws.close();
    this.ws = null;
  }

  this.connected = false;
}
```

**With**:
```ts
disconnect(): void {
  this.stopHeartbeat();
  this.clearReconnectTimer();
  this.retryCount = 0;

  if (this.ws) {
    this.ws.onclose = null;
    this.ws.onerror = null;
    this.ws.onmessage = null;
    this.ws.onopen = null;
    this.ws.close(1000, "Client disconnect");
    this.ws = null;
  }

  this.connected = false;
}
```

### Change 10: Fix Blob message handling in `parseEvent()`

**File**: `packages/sdk/src/events.ts`
**Location**: Lines 186–188

**Replace** (lines 186–188):
```ts
if (typeof Blob !== "undefined" && raw instanceof Blob) {
  return null;
}
```

**With**:
```ts
if (typeof Blob !== "undefined" && raw instanceof Blob) {
  // Read Blob as text asynchronously — but parseEvent is synchronous,
  // so return null and let the caller handle Blob reading.
  // Instead, handle Blob messages in the onmessage handler directly.
  return null;
}
```

Additionally, update `ws.onmessage` in `doConnect()` (from Change 7) to handle Blob messages:

In the `ws.onmessage` handler, before calling `this.parseEvent`, add:
```ts
ws.onmessage = async (message: MessageEvent) => {
  // Handle Blob messages by reading them first
  let rawData = message.data;
  if (typeof Blob !== "undefined" && rawData instanceof Blob) {
    rawData = await rawData.text();
  }
  // Handle pong responses
  if (rawData === "pong") {
    this.lastPongTime = Date.now();
    return;
  }
  const parsed = this.parseEvent(rawData);
  if (parsed) {
    this.dispatch(parsed);
  }
};
```

Note: This makes `onmessage` handler async. Ensure no synchronous code depends on it completing before the next event.

---

## Full Implementation Plan

### Phase 1: Core backoff + retry (estimated: 45 min)

| Step | File | Lines | Change | Time |
|------|------|-------|--------|------|
| 1.1 | `packages/sdk/src/events.ts` | 1 | Replace `RECONNECT_DELAY_MS` constant with `ReconnectConfig` interface + `DEFAULT_RECONNECT_CONFIG` + close-code sets | 5 min |
| 1.2 | `packages/sdk/src/events.ts` | ~34 | Add backoff state fields (`reconnectConfig`, `retryCount`, `heartbeatInterval`, `lastPongTime`, constants) | 3 min |
| 1.3 | `packages/sdk/src/events.ts` | 36–50 | Update `connect()` signature to accept `ReconnectConfig`, add retry reset | 5 min |
| 1.4 | `packages/sdk/src/events.ts` | 153–162 | Rewrite `scheduleReconnect()` with exponential backoff + jitter + max retries + close-code awareness | 15 min |
| 1.5 | `packages/sdk/src/events.ts` | 69–82 | Update `disconnect()` to also stop heartbeat + reset retry count | 5 min |

### Phase 2: Heartbeat/ping (estimated: 30 min)

| Step | File | Lines | Change | Time |
|------|------|-------|--------|------|
| 2.1 | `packages/sdk/src/events.ts` | ~171 | Add `startHeartbeat()` and `stopHeartbeat()` private methods | 15 min |
| 2.2 | `packages/sdk/src/events.ts` | 115–131 | Update `doConnect()` WS handlers: start heartbeat in `onopen`, handle ping/pong in `onmessage`, pass close code in `onclose` | 10 min |
| 2.3 | ... | — | Verify `disconnect()` calls `stopHeartbeat()` and `clearReconnectTimer()` | 5 min |

### Phase 3: Close-code handling + edge cases (estimated: 30 min)

| Step | File | Lines | Change | Time |
|------|------|-------|--------|------|
| 3.1 | `packages/sdk/src/events.ts` | `onclose` | Pass `event.code` to `scheduleReconnect()` | 3 min |
| 3.2 | `packages/sdk/src/events.ts` | `scheduleReconnect` | Check `TERMINAL_CLOSE_CODES` — skip reconnect for `1000`/`1008`/etc. | 5 min |
| 3.3 | `packages/sdk/src/events.ts` | `scheduleReconnect` | Check `RECOVERABLE_CLOSE_CODES` — use normal backoff; for unknown codes, double the delay | 5 min |
| 3.4 | `packages/sdk/src/events.ts` | `onerror` | Add defensive reconnect if `ws` is still set (in case `onclose` doesn't fire) | 5 min |
| 3.5 | `packages/sdk/src/events.ts` | 177–199 | Fix Blob handling in `parseEvent()` + `onmessage` | 10 min |

### Phase 4: Tests (estimated: 1 hour)

| Step | File | What | Time |
|------|------|------|------|
| 4.1 | `packages/sdk/test/events.test.ts` | Test exponential backoff sequence: assert delays grow (1s, 2s, 4s, 8s) capped at 30s | 15 min |
| 4.2 | Same file | Test max retries: assert reconnect stops after `maxRetries` attempts | 10 min |
| 4.3 | Same file | Test jitter: assert delay varies within ±10% of expected | 10 min |
| 4.4 | Same file | Test close-code awareness: close 1000 → no reconnect; close 1006 → reconnect | 10 min |
| 4.5 | Same file | Test heartbeat: simulate pong response; simulate pong timeout → reconnect | 10 min |
| 4.6 | Same file | Test Blob message: mock Blob and assert content is read as text | 5 min |
| 4.7 | Same file | Test `disconnect()`: assert heartbeat stopped, timer cleared, retryCount reset | 5 min |
| 4.8 | Same file | Test `connect()` with custom `ReconnectConfig`: assert custom values used | 5 min |

### Total estimated time: ~2.75 hours

---

## Success Criteria

### Functional criteria (must all pass)

1. **Exponential backoff progression**: Reconnect delays follow `initialDelay * multiplier^retryCount`, capped at `maxDelayMs`. After a successful connection, the retry counter resets to 0.

2. **Max retry enforcement**: After `maxRetries` consecutive failed reconnects, the client stops retrying entirely. A subsequent explicit `connect()` call resets the counter and resumes.

3. **Close-code discrimination**:
   - `1000` (Normal Closure) — NO reconnect (clean shutdown)
   - `1006` (Abnormal Closure) — reconnect with backoff
   - `1011` (Internal Error) — reconnect with backoff
   - `1008` (Policy Violation) — NO reconnect (auth/permissions failure)
   - Unknown code → reconnect with doubled backoff (conservative)

4. **Heartbeat failsafe**: If no pong is received within `PONG_TIMEOUT_MS`, the connection is closed with code `3000` and reconnect is triggered. During normal operation, pong responses reset the timer.

5. **Blob messages decoded**: Messages received as `Blob` instances are read via `.text()` and dispatched — not silently dropped.

6. **Clean disconnect**: Calling `disconnect()` stops heartbeat, clears reconnect timer, resets retry count, and closes the WS with code `1000` (no reconnect after).

7. **Config overridable**: Callers can pass `Partial<ReconnectConfig>` to `connect()` or `configureReconnect()` to customize backoff behavior.

### Test criteria

8. **Unit test suite added** at `packages/sdk/test/events.test.ts` covering:
   - Backoff delay sequence (1s → 2s → 4s → 8s → ... → 30s)
   - Max retry limit (stops after N attempts)
   - Jitter range (±10% of expected delay)
   - Close-code terminal vs. recoverable
   - Heartbeat pong timeout → reconnect
   - Clean disconnect → no reconnect
   - Custom config → uses custom values
   - Blob message handling

### Non-regression criteria

9. **No change to public API** — `EventsClient` constructor signature unchanged, `on()`/`off()`/`disconnect()`/`connect()` signatures backward-compatible (new `config` parameter optional).

10. **No disruption to existing callers** — all current callers of `new EventsClient()` and `.connect(url, apiKey)` continue to work with default backoff behavior.

---

## Appendix: Complete proposed EventsClient class outline

```
export interface ReconnectConfig { ... }
const DEFAULT_RECONNECT_CONFIG: ReconnectConfig = { ... }
const RECOVERABLE_CLOSE_CODES: Set<number> = ...
const TERMINAL_CLOSE_CODES: Set<number> = ...

export class EventsClient {
  // Existing fields (lines 28-34)
  private ws: WebSocket | null = null;
  private listeners = new Map<ListenerKey, Set<EventHandler>>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private url = "";
  private apiKey = "";
  private connected = false;
  private mockMode = false;

  // NEW fields
  private reconnectConfig: ReconnectConfig = { ...DEFAULT_RECONNECT_CONFIG };
  private retryCount = 0;
  private heartbeatInterval: ReturnType<typeof setInterval> | null = null;
  private lastPongTime = 0;
  private readonly HEARTBEAT_INTERVAL_MS = 15_000;
  private readonly PONG_TIMEOUT_MS = 30_000;

  // Existing public methods (unchanged signatures)
  connect(url, apiKey, config?): void       // ← config param added (backward-compatible)
  on(eventType, handler): void               // ← unchanged
  off(eventType, handler): void              // ← unchanged
  disconnect(): void                         // ← unchanged signature, enhanced body
  simulateEvent(event): void                 // ← unchanged
  enterMockMode(): void                      // ← unchanged

  // NEW public method
  configureReconnect(config: Partial<ReconnectConfig>): void

  // Existing getter (unchanged)
  get isConnected(): boolean

  // Existing private methods (unchanged signatures, enhanced bodies)
  private doConnect(): void                  // ← enhanced: heartbeat in onopen, close-code in onclose
  private dispatch(event): void              // ← unchanged
  private scheduleReconnect(closeCode?): void // ← NEW closeCode param
  private clearReconnectTimer(): void        // ← unchanged
  private normalizeBaseUrl(url): string       // ← unchanged
  private parseEvent(raw): PlatformEvent | null // ← unchanged (Blob handled in onmessage)

  // NEW private methods
  private startHeartbeat(): void
  private stopHeartbeat(): void
}
```
