# ADR-0003 — Author our own interfaces, shaped by the standards (ACP / MCP / OTel / OpenAI)

- **Status:** Proposed — **DRAFT, confirm**
- **Source:** Kevin 2026-06-05; recovered pack `03` (standards mapping)
- **Date:** 2026-06-05

## Context

We do not want to be hostage to a vendor's interface (LiteLLM wouldn't let us do what we
wanted), but we also don't want to invent shapes from scratch where a good standard exists.
The standards are valuable as **known input/output/action vocabularies** — they tell us
what functionality and actions these things are *supposed* to have. Kevin's framing: take
the standard as the shape, define our own internal interface in that shape, and then *we*
control exactly how the app flows.

## Decision

For each port, **define our own internal interface**, *shaped by* the relevant standard,
and keep the vendor as a swappable adapter:

| Port | Standard we shape it after | Why a standard exists / our note |
|---|---|---|
| Agent Runtime | **ACP** (Agent Client Protocol — JSON-RPC, "LSP for agents", reuses MCP JSON types) | Industry-standard agent surface; OpenCode and a direct-LLM loop become interchangeable. Codex is a candidate adapter (already Rust). *Standard ≠ good — it's a lingua franca.* |
| Tool / Capability | **MCP** | Already the tool standard; we expose tools through it. |
| Observability | **OpenTelemetry** (OTLP, W3C traceparent) | Our `TRACE_ID`/`X-Trace-ID` hack is the homegrown OTel; adopt the real semantics. |
| Model Gateway | **OpenAI-compatible** Chat Completions / Responses shape | LiteLLM is one adapter of this shape; **we will swap the adapter** (D-b) without changing the interface. |

The no-standard ports (tenancy, transport, secrets, billing, repository, blob) get
**hand-authored** interfaces — those are the fragile layers precisely because nothing forces
both sides to agree, so the contract must be ours and enforced (ADR-0002).

## Consequences

- We can swap LiteLLM → another gateway by writing a new adapter against the same
  OpenAI-shaped interface; the core never notices.
- Adopting ACP for the agent runtime means a future Codex/other-agent adapter is "write an
  adapter," not "rewrite the controller."
- Open: **D-b** — which concrete gateway interface to "steal" / swap to. Needs a short
  eval of candidates against the OpenAI-compatible shape we already target.
