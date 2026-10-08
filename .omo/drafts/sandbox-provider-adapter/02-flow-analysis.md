# Flow Analysis — Sandbox Provider Adapter

## Flow 1: Spawn (Current — Modal Hardwired)

```
doSpawn(config)
  → createConfig() → Modal-specific payload { image, cmd, env, repo_image_id, timeout, ... }
  → api_create_sandbox(payload) → Modal-specific response { sandbox_id, runtime_id, url }
  → Store { sandboxId: modalSandboxId, runtimeId: modalRuntimeId } in DO state
  → Set status = 'running'
```

## Flow 2: Spawn (Target — Provider-Agnostic)

```
doSpawn(config)
  → Build AgentRunContract (tenant_id, run_id, repo, env, policy, ...)
  → Sign contract with control plane secret → { contract, signature }
  → Store contract in D1
  → Mint run token → Bearer <run_token>
  → Mint LiteLLM virtual key
  → Mint GitHub installation token
  → Choose provider: modalProvider (or daytonaProvider, dockerProvider)
  → provider.create({
      runId, contractReference, runToken,
      baseImage, setupCommands, envVars,
      modelGatewayUrl, virtualKey, gitHubToken,
      networkPolicy, resourceLimits
    })
  → Provider returns SandboxHandle { providerId, sandboxId, runtimeUrl }
  → Store handle, set status = 'running'
  → Audit: RUN_CREATED, SANDBOX_STARTED
```

## Flow 3: Send Command (Target)

```
User sends approve/reject/run_command via UI or API
  → DO receives command
  → commandChannel.sendCommand(handle, { type: 'approve', ... })
  → Provider.sendCommand(handle, command)
  → Serialize command to provider's transport format
  → Send to sandbox via provider's channel
  → Wait for ack
```

## Flow 4: Stop Sandbox (Target)

```
DO.stop(sessionId, reason)
  → provider.stop(handle) → provider-specific stop
  → Set status = 'cancelling' or 'cleanup_pending'
  → Revoke run token
  → Revoke LiteLLM virtual key
  → Mark GitHub token as revoked (TTL handles actual expiry)
  → Write audit: CREDENTIALS_REVOKED
  → provider.destroy(handle) → cleanup provider resources
  → Set status = 'destroyed'
```

## Flow 5: Heartbeat Monitoring (Target)

```
Sandbox sends heartbeat every N seconds via WebSocket
  → DO receives heartbeat → resets heartbeat timer
  → If heartbeat lost for timeout window:
    → Mark run 'degraded'
    → Wait for reconnect window
    → If no reconnect: provider.getStatus(handle)
      → If sandbox alive → wait more
      → If sandbox dead → execute cleanup (Flow 4)
```

## Flow 6: Contract Bootstrap (Target)

```
Sandbox starts → runs bootstrap script
  → POST /internal/runs/:runId/bootstrap
  → Authorization: Bearer <run_token>
  → Verify run token (signature, expiry, scope)
  → Return signed AgentRunContract
  → Return model gateway config (URL, virtual key, default model)
  → Return GitHub token (or reference)
  → Return environment profile (base image, setup, services)
  → Return policies
  → Return event stream config (WS URL, auth token)
```

## Flow 7: Second Provider (Stub)

```
Implement DaytonaProvider implements SandboxProvider
  → If compiles against the same interface → adapter pattern verified
  → Stub can throw "not implemented" for all methods
  → Integration test: spawn with Modal → spawn with Daytona stub → same contract
```
