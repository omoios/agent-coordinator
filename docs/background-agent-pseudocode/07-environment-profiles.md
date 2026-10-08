# 07 — Repo Environment Profiles & Setup Agents

> Slice 7 of the background-agent pseudocode pack. Conventions/file map: [`./_PLAN.md`](./_PLAN.md). Component map: [`./00-architecture.md`](./00-architecture.md). Source: [`../background-agent-design-chatgpt.md`](../background-agent-design-chatgpt.md) §"Repo Environment Profiles" (L5136–5783), §"Three Setup Agents / State Machine / Confidence Scoring" (L22907–23439).

## 1. Purpose

Before a coding agent can run against a repo, the platform must know how to **make that repo runnable**: base image, package manager, install / test / lint / build commands, required secrets, required services, generated mocks, and a verified snapshot to cold-start from. This slice owns that as a durable, **versioned `RepoEnvironmentProfile`** per repo per tenant, plus the run book that produces it.

Profiles are produced by a three-agent pipeline — **Detective** (read-only inspect), **Builder** (bash gated by command-policy / redaction / approval hooks + a repair loop), and **Verifier** (judge-only) — driven by an explicit state machine (`unknown → inspecting_repo → plan_proposed → … → validation_passed → profile_saved → ready_for_agent_runs`). Every transition is an idempotent, ack-required event on a per-`setup_run_id` sequence cursor, so a crashed setup run resumes exactly where it stopped. The Verifier emits a confidence score (0–100, banded) deciding whether the profile is safe for draft PR agents, read-only analysis, or nothing. Every row carries `tenant_id`; every route depends on `current_actor` + `current_tenant`.

## 2. Data shapes

Extends — does **not** redefine — `Actor`, `TenantContext`, `RunPolicy`, `AgentEvent` from [`./_PLAN.md`](./_PLAN.md).

```python
from pydantic import BaseModel, Field
from datetime import datetime
from typing import Literal, Any

PackageManager = Literal["pnpm","npm","yarn","uv","poetry","pip","cargo","go","unknown"]
SetupRunStatus = Literal[
    "unknown","inspecting_repo","plan_proposed","awaiting_plan_approval",
    "validating_in_sandbox","validation_failed","diagnosing_failure","repair_proposed",
    "awaiting_repair_approval","repair_applied","validation_passed","profile_saved",
    "ready_for_agent_runs","stale","degraded","failed_needs_manual_setup","cancelled","timed_out"]
IssueType = Literal[
    "missing_secret","missing_service","missing_setup_command","package_manager_mismatch",
    "node_version_mismatch","private_registry_auth_missing","database_schema_missing",
    "service_healthcheck_failed","network_blocked","command_requires_approval",
    "test_failure_real","test_failure_environmental"]
RepairType = Literal[
    "add_command","add_service","add_secret_requirement","add_mock_secret",
    "change_base_image","add_system_package","skip_command","mark_manual"]
class EnvironmentRepair(BaseModel):
    id: str; issue_id: str; tenant_id: str; type: RepairType
    description: str; proposed_change: dict[str, Any]
    requires_approval: bool = True
    status: Literal["proposed","approved","rejected","applied","failed"] = "proposed"
    approved_by: str | None = None; applied_at: datetime | None = None
class EnvironmentIssue(BaseModel):
    id: str; tenant_id: str; setup_run_id: str; issue_type: IssueType
    severity: Literal["info","warning","blocking"] = "warning"
    evidence: list[str] = []; suggested_repairs: list[EnvironmentRepair] = []
    status: Literal["open","approved","rejected","resolved"] = "open"
    created_at: datetime; resolved_at: datetime | None = None
class EnvironmentProfileVersion(BaseModel):
    id: str; profile_id: str; tenant_id: str; version: int
    base_image: str; package_manager: PackageManager
    commands: dict[str, list[str]] = {}       # {install, setup, test, lint, build, start, smoke}
    services: list[dict] = []                 # {name, image, ports, env, optional}
    required_secrets: list[dict] = []         # {name, required, description, fallback_mock_ref}
    generated_files: list[dict] = []          # {path, purpose, content, generated_by_agent}
    detected_stack: dict[str, Any] | None = None
    network_policy: dict[str, Any] = {}       # mirrors RunPolicy.network_policy
    validation: dict[str, Any] = {}           # {status, last_verified_*, passing/failing_commands}
    created_by: str; created_at: datetime
class RepoEnvironmentProfile(BaseModel):
    id: str; tenant_id: str; repo_id: str; name: str   # "default"|"staging"|"production-like"
    status: SetupRunStatus = "unknown"
    confidence_score: int = Field(ge=0, le=100, default=0)
    current_version_id: str | None = None; snapshot_id: str | None = None
    last_verified_commit: str | None = None; last_verified_at: datetime | None = None
    created_at: datetime; updated_at: datetime
class EnvironmentSetupRun(BaseModel):
    id: str; tenant_id: str; repo_id: str; profile_id: str; status: SetupRunStatus = "unknown"
    harness_type: Literal["manual","pi_detective","pi_builder","pi_verifier","pi_full"] = "manual"
    sandbox_provider: str | None = None; sandbox_id: str | None = None
    detective_session_id: str | None = None; builder_session_id: str | None = None
    verifier_session_id: str | None = None
    last_sequence: int = 0                     # event-replay cursor
    started_at: datetime | None = None; completed_at: datetime | None = None
    logs_artifact_id: str | None = None; created_by: str
class EnvironmentSetupEvent(BaseModel):
    id: str; tenant_id: str; setup_run_id: str; sequence: int   # per-run monotonic cursor
    event_type: str; payload: dict[str, Any]   # environment.* (see §4)
    ack_id: str | None = None                  # present on ack-required events
    acked_at: datetime | None = None; created_at: datetime
class VerifierVerdict(BaseModel):
    status: Literal["passing","failing"]
    confidence_score: int = Field(ge=0, le=100)
    passing_commands: list[str] = []; failing_commands: list[str] = []
    warnings: list[str] = []; recommendation: str
```
DDL (Postgres — the cursor/ack table in full; `environment_profiles`, `environment_profile_versions`, `environment_issues`, `environment_repairs` carry the same `tenant_id`-scoped shape, consolidated in [`./02-data-models.md`](./02-data-models.md)):
```sql
CREATE TABLE environment_setup_events (
  id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, setup_run_id TEXT NOT NULL, sequence INT NOT NULL,
  event_type TEXT NOT NULL, payload_json JSONB NOT NULL, ack_id TEXT, acked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE (setup_run_id, sequence));
CREATE INDEX env_setup_events_cursor ON environment_setup_events (tenant_id, setup_run_id, sequence);
```

## 3. FastAPI pseudocode

```python
import secrets
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, Header, HTTPException, Response
from app.contracts import Actor, TenantContext              # shared-contracts.md
from app.auth import current_actor, current_tenant, require_scope
from app.durable import enqueue, idempotency_guard, arm_alarm
from app.db import tx
from app.envprofiles.models import (RepoEnvironmentProfile, EnvironmentSetupRun,
    EnvironmentSetupEvent, EnvironmentIssue, VerifierVerdict, SetupRunStatus)

router = APIRouter(prefix="/v1/env-profiles", tags=["env-profiles"])
nid = lambda p: f"{p}_{secrets.token_hex(8)}"

FORWARD: dict[SetupRunStatus, set[SetupRunStatus]] = {
    "unknown": {"inspecting_repo", "cancelled"},
    "inspecting_repo": {"plan_proposed", "failed_needs_manual_setup", "timed_out"},
    "plan_proposed": {"awaiting_plan_approval", "validating_in_sandbox"},
    "awaiting_plan_approval": {"validating_in_sandbox", "cancelled"},
    "validating_in_sandbox": {"validation_passed", "validation_failed", "timed_out"},
    "validation_failed": {"diagnosing_failure", "failed_needs_manual_setup"},
    "diagnosing_failure": {"repair_proposed", "failed_needs_manual_setup"},
    "repair_proposed": {"awaiting_repair_approval", "repair_applied"},
    "awaiting_repair_approval": {"repair_applied", "cancelled"},
    "repair_applied": {"validating_in_sandbox"},
    "validation_passed": {"profile_saved"},
    "profile_saved": {"ready_for_agent_runs"},
    "ready_for_agent_runs": {"stale", "degraded"},
    "stale": {"inspecting_repo", "validating_in_sandbox"},
    "degraded": {"inspecting_repo", "validating_in_sandbox"},
}
TERMINAL = {"ready_for_agent_runs", "failed_needs_manual_setup", "cancelled", "timed_out"}
def assert_transition(cur, nxt):
    if cur != nxt and nxt not in FORWARD.get(cur, set()):
        raise HTTPException(409, f"illegal transition {cur} -> {nxt}")

@router.post("", response_model=RepoEnvironmentProfile, status_code=201)
async def create_profile(repo_id: str, name: str = "default", actor: Actor = Depends(current_actor),
        tenant: TenantContext = Depends(current_tenant),
        _i: None = Depends(idempotency_guard("create_profile"))):
    async with tx() as db:
        row = await db.fetchrow(
            "INSERT INTO environment_profiles (id, tenant_id, repo_id, name) VALUES ($1,$2,$3,$4) "
            "ON CONFLICT (tenant_id, repo_id, name) DO UPDATE SET updated_at=now() RETURNING *",
            nid("envp"), tenant.tenant_id, repo_id, name)
    return RepoEnvironmentProfile(**dict(row))

@router.post("/{profile_id}/setup-runs", response_model=EnvironmentSetupRun, status_code=202)
async def start_setup_run(profile_id: str, harness: str = "pi_full", actor: Actor = Depends(current_actor),
        tenant: TenantContext = Depends(require_scope("env:setup")),
        _i: None = Depends(idempotency_guard("start_setup_run"))):
    run = EnvironmentSetupRun(id=nid("envr"), tenant_id=tenant.tenant_id, repo_id="",
        profile_id=profile_id, status="unknown", harness_type=harness,
        created_by=actor.id, started_at=datetime.now(timezone.utc))
    async with tx() as db:
        await db.execute(
            "INSERT INTO environment_setup_runs (id, tenant_id, repo_id, profile_id, status, "
            "harness_type, started_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
            run.id, run.tenant_id, run.repo_id, run.profile_id, run.status,
            run.harness_type, run.started_at, run.created_by)
        await enqueue("env-setup", {"setup_run_id": run.id, "phase": "detective"},
                      dedupe_key=f"envr:{run.id}:detective")
        await _emit(db, run, "environment.setup.started", {"harness": harness}, ack=True)
        await arm_alarm(key=f"envr:{run.id}:stall", ttl_seconds=300,
                        fire=f"/v1/env-profiles/internal/setup-runs/{run.id}/timeout")
    return run

@router.post("/setup-runs/{run_id}/transition", response_model=EnvironmentSetupRun)
async def transition_run(run_id: str, to: SetupRunStatus, actor: Actor = Depends(current_actor),
        tenant: TenantContext = Depends(current_tenant),
        _i: None = Depends(idempotency_guard("transition_run"))):
    async with tx() as db:
        cur = await db.fetchval(
            "SELECT status FROM environment_setup_runs WHERE id=$1 AND tenant_id=$2",
            run_id, tenant.tenant_id)
        if cur is None:
            raise HTTPException(404, "setup run not found")
        assert_transition(cur, to)
        await db.execute("UPDATE environment_setup_runs SET status=$1 WHERE id=$2 AND tenant_id=$3",
                         to, run_id, tenant.tenant_id)
        await _emit(db, _Stub(run_id, tenant.tenant_id), "environment.plan.approved",
                    {"from": cur, "to": to})
    return await _load_run(run_id, tenant.tenant_id)

@router.post("/setup-runs/{run_id}/issues", response_model=EnvironmentIssue, status_code=201)
async def report_issue(run_id: str, issue: EnvironmentIssue, actor: Actor = Depends(current_actor),
        tenant: TenantContext = Depends(current_tenant),
        _i: None = Depends(idempotency_guard("report_issue"))):
    issue.tenant_id, issue.setup_run_id = tenant.tenant_id, run_id
    async with tx() as db:
        await db.execute(
            "INSERT INTO environment_issues (id, tenant_id, setup_run_id, issue_type, severity, "
            "payload_json, evidence_json) VALUES ($1,$2,$3,$4,$5,$6,$7)",
            issue.id, tenant.tenant_id, run_id, issue.issue_type, issue.severity,
            issue.model_dump(mode="json"), issue.evidence)
        await _emit(db, _Stub(run_id, tenant.tenant_id),
                    "environment.issue.detected", {"issue_id": issue.id})
    return issue

@router.post("/issues/{issue_id}/repairs/{repair_id}/approve", status_code=200)
async def approve_repair(issue_id: str, repair_id: str, actor: Actor = Depends(current_actor),
        tenant: TenantContext = Depends(current_tenant),
        _i: None = Depends(idempotency_guard("approve_repair"))):
    async with tx() as db:
        row = await db.fetchrow(
            "UPDATE environment_repairs SET status='approved', approved_by=$1 "
            "WHERE id=$2 AND tenant_id=$3 AND issue_id=$4 AND status='proposed' RETURNING *",
            actor.id, repair_id, tenant.tenant_id, issue_id)
        if not row:
            raise HTTPException(409, "repair not in approvable state")
    await enqueue("env-setup", {"repair_id": repair_id, "phase": "apply_repair"},
                  dedupe_key=f"repair:{repair_id}:apply")
    return row

@router.post("/setup-runs/{run_id}/events", status_code=202)
async def ingest_event(run_id: str, ev: EnvironmentSetupEvent, actor: Actor = Depends(current_actor),
        tenant: TenantContext = Depends(current_tenant)):
    if ev.setup_run_id != run_id or ev.tenant_id != tenant.tenant_id:
        raise HTTPException(403, "cross-tenant event")
    async with tx() as db:
        last = await db.fetchval(
            "SELECT last_sequence FROM environment_setup_runs WHERE id=$1 AND tenant_id=$2",
            run_id, tenant.tenant_id)
        if last is not None and ev.sequence <= last:
            return Response(status_code=204)     # replay/regression; idempotent no-op
        await db.execute(
            "INSERT INTO environment_setup_events (id, tenant_id, setup_run_id, sequence, "
            "event_type, payload_json, ack_id) VALUES ($1,$2,$3,$4,$5,$6,$7) "
            "ON CONFLICT (setup_run_id, sequence) DO NOTHING",
            ev.id, tenant.tenant_id, run_id, ev.sequence, ev.event_type, ev.payload, ev.ack_id)
        await db.execute(
            "UPDATE environment_setup_runs SET last_sequence=$1 WHERE id=$2", ev.sequence, run_id)
    return Response(status_code=202)

@router.post("/setup-runs/{run_id}/events/{ack_id}/ack", status_code=204)
async def ack_setup_event(run_id: str, ack_id: str, tenant: TenantContext = Depends(current_tenant)):
    async with tx() as db:
        await db.execute("UPDATE environment_setup_events SET acked_at=now() WHERE setup_run_id=$1 "
            "AND tenant_id=$2 AND ack_id=$3 AND acked_at IS NULL", run_id, tenant.tenant_id, ack_id)
    return Response(status_code=204)

@router.post("/setup-runs/{run_id}/verdict", response_model=EnvironmentSetupRun)
async def record_verdict(run_id: str, verdict: VerifierVerdict, actor: Actor = Depends(current_actor),
        tenant: TenantContext = Depends(current_tenant),
        _i: None = Depends(idempotency_guard("record_verdict"))):
    async with tx() as db:
        row = await db.fetchrow(
            "SELECT status, profile_id FROM environment_setup_runs WHERE id=$1 AND tenant_id=$2",
            run_id, tenant.tenant_id)
        if row is None:
            raise HTTPException(404, "setup run not found")
        nxt = "validation_passed" if verdict.status == "passing" else "validation_failed"
        assert_transition(row["status"], nxt)
        await db.execute("UPDATE environment_setup_runs SET status=$1, completed_at=now() WHERE id=$2",
                         nxt, run_id)
        if nxt == "validation_passed":
            await db.execute(
                "UPDATE environment_profiles SET confidence_score=$1, last_verified_at=now(), "
                "status='profile_saved', updated_at=now() WHERE id=$2 AND tenant_id=$3",
                verdict.confidence_score, row["profile_id"], tenant.tenant_id)
        await _emit(db, _Stub(run_id, tenant.tenant_id), f"environment.validation.{verdict.status}",
                    {"confidence_score": verdict.confidence_score}, ack=True)
    return await _load_run(run_id, tenant.tenant_id)

@router.post("/internal/setup-runs/{run_id}/timeout", status_code=204)
async def alarm_timeout(run_id: str, x_alarm_key: str = Header(...)):
    async with tx() as db:
        if (await db.fetchval("SELECT status FROM environment_setup_runs WHERE id=$1",
                              run_id)) in TERMINAL:
            return Response(status_code=204)      # lost the race; no-op
        await db.execute("UPDATE environment_setup_runs SET status='timed_out', "
                         "completed_at=now() WHERE id=$1", run_id)
    return Response(status_code=204)

class ScoreCtx(BaseModel):
    services_started: bool = False; secrets_present: bool = False; mocks_used: bool = False
    missing_required_secret: bool = False; services_mocked: int = 0; tests_skipped: bool = False
    generated_env_required: bool = False; has_build_cmd: bool = True; has_test_cmd: bool = True
def score_confidence(v: VerifierVerdict, c: ScoreCtx) -> int:
    gains = {"install": 20, "test": 20, "build": 15, "lint": 10, "smoke": 5}
    s = sum(g for cmd, g in gains.items() if cmd in v.passing_commands)
    s += sum(d for on, d in [(c.services_started, 10), (c.secrets_present, 10), (not c.mocks_used, 10)] if on)
    s -= sum(d for on, d in [(c.missing_required_secret, 15), (c.tests_skipped, 10),
        (c.generated_env_required, 10), (not c.has_build_cmd, 10), (not c.has_test_cmd, 10),
        (bool(v.failing_commands and v.passing_commands), 20)] if on)
    s -= 10 * min(c.services_mocked, 2)
    return max(0, min(100, s))
BANDS = [(90, "high_confidence"), (75, "draft_pr_agents"), (60, "read_only_analysis"),
         (40, "partial_setup"), (0, "unusable")]
def band(score: int) -> str:
    return next(label for thr, label in BANDS if score >= thr)

class _Stub:
    def __init__(self, id, tenant_id): self.id, self.tenant_id = id, tenant_id
async def _emit(db, run, event_type, payload, *, ack=False):
    seq = 1 + await db.fetchval("SELECT last_sequence FROM environment_setup_runs WHERE id=$1", run.id)
    await db.execute(
        "INSERT INTO environment_setup_events (id, tenant_id, setup_run_id, sequence, "
        "event_type, payload_json, ack_id) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        nid("ev"), run.tenant_id, run.id, seq, event_type, payload, nid("ack") if ack else None)
    await db.execute("UPDATE environment_setup_runs SET last_sequence=$1 WHERE id=$2", seq, run.id)
async def _load_run(run_id, tenant_id):
    async with tx() as db:
        row = await db.fetchrow(
            "SELECT * FROM environment_setup_runs WHERE id=$1 AND tenant_id=$2", run_id, tenant_id)
    return EnvironmentSetupRun(**dict(row))
```

## 4. Durable-cue mechanics

Four cues from [`./10-durable-queues.md`](./10-durable-queues.md):

- **Run queue (`env-setup`).** Each phase (Detective, Builder `apply_repair`) is a queue item deduped by `setup_run_id:phase`, so a retry never double-runs a phase. `start_setup_run` enqueues the first cue; `approve_repair` re-enqueues the Builder with `phase=apply_repair` to resume the FSM loop.
- **Sequence cursor (`environment_setup_runs.last_sequence`).** Every event — control-plane-emitted or sandbox-streamed — lands in `environment_setup_events` with a per-run monotonic `sequence`. `ingest_event` rejects `ev.sequence <= last_sequence` (idempotent 204), so crash-replay never double-applies. After restore, a worker replays events `> last_sequence`.
- **Ack-required events.** `setup.started`, `validation.passed|failed`, `repair.applied`, `profile.saved`, `setup.completed` carry an `ack_id` and are re-sent by the queue's ack-sweep until `/setup-runs/{id}/events/{ack_id}/ack` is hit — same ack-required pattern as the run lifecycle.
- **Alarm watchdog (not a sleep loop).** `arm_alarm(key=envr:{id}:stall, ttl=300s)` fires `POST /internal/setup-runs/{id}/timeout` exactly once if the run stalls; the callback no-ops if the run already reached a terminal state (lost-the-race guard).

Event vocabulary: `environment.{setup.started, repo.cloned, repo.inspected, stack.detected, plan.proposed|edited|approved, sandbox.created, secret.injected|missing, service.started, command.started|output|completed, issue.detected, repair.proposed|approved|rejected|applied, validation.passed|failed, profile.saved, setup.completed}` — emitted as `AgentEvent`-shaped envelopes via [`./11-event-stream.md`](./11-event-stream.md).

## 5. Auth & tenant enforcement

Auth precedence is the platform default — `x-api-key` (`ak_live_*`) → `Authorization: Bearer` (`run_*` or session) → Better Auth cookie — resolved by `current_actor`; `current_tenant` is the single org resolver. `start_setup_run` shows the full pattern in one place:

```python
# require_scope wraps current_tenant and enforces the named scope on tenant.scopes.
@router.post("/{profile_id}/setup-runs", response_model=EnvironmentSetupRun, status_code=202)
async def start_setup_run(profile_id: str, harness: str = "pi_full",
        actor: Actor = Depends(current_actor),                     # ak_live_* | session
        tenant: TenantContext = Depends(require_scope("env:setup")),
        _i: None = Depends(idempotency_guard("start_setup_run"))):
    run = EnvironmentSetupRun(id=nid("envr"), tenant_id=tenant.tenant_id, ...)
    # tenant_id is written into the row AND into every queue payload / event,
    # so downstream workers re-scope every query (see ingest_event's 403 guard).
```

Every query is scoped `WHERE tenant_id = $tenant`; `get_profile`, `ingest_event`, `transition_run`, and `approve_repair` all 404/403 on cross-tenant access rather than leaking existence. `env:setup` gates user-triggered Detective runs; `env:read` viewers can `GET` profiles but not start or transition runs. Scope issuance lives in [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md).

## 6. Failure modes & tests

```python
import pytest
from httpx import AsyncClient, ASGITransport
from app.main import app

@pytest.fixture
async def client():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        yield c

# 1. Cross-tenant access is invisible (404, not 403-with-body).
async def test_get_profile_is_tenant_scoped(client, tenant_a_token, tenant_b_token):
    r = await client.post("/v1/env-profiles?repo_id=acme/web",
                          headers={"Authorization": f"Bearer {tenant_a_token}"})
    r2 = await client.get(f"/v1/env-profiles/{r.json()['id']}",
                          headers={"Authorization": f"Bearer {tenant_b_token}"})
    assert r2.status_code == 404                       # not 403 → no existence leak

# 2. Illegal FSM transition is rejected with 409.
async def test_transition_rejects_illegal_edge(client, setup_token):
    pid = (await client.post("/v1/env-profiles?repo_id=acme/web",
             headers={"Authorization": f"Bearer {setup_token}"})).json()["id"]
    run = (await client.post(f"/v1/env-profiles/{pid}/setup-runs",
             headers={"Authorization": f"Bearer {setup_token}"})).json()
    r = await client.post(f"/v1/env-profiles/setup-runs/{run['id']}/transition",
                          params={"to": "validation_passed"},    # unknown -> validation_passed: illegal
                          headers={"Authorization": f"Bearer {setup_token}"})
    assert r.status_code == 409

# 3. Replayed / out-of-order events are idempotent (cursor guard).
async def test_event_sequence_cursor_rejects_regression(client, setup_token, db):
    pid = (await client.post("/v1/env-profiles?repo_id=acme/web",
             headers={"Authorization": f"Bearer {setup_token}"})).json()["id"]
    rid = (await client.post(f"/v1/env-profiles/{pid}/setup-runs",
             headers={"Authorization": f"Bearer {setup_token}"})).json()["id"]
    hdr = {"Authorization": f"Bearer {setup_token}"}
    ev = lambda s: {"id": f"ev_{s}", "tenant_id": "t1", "setup_run_id": rid, "sequence": s,
                     "event_type": "environment.command.output", "payload": {}, "created_at": "2026-06-19T00:00:00Z"}
    p = lambda s: client.post(f"/v1/env-profiles/setup-runs/{rid}/events", json=ev(s), headers=hdr)
    assert (await p(1)).status_code == 202
    assert (await p(1)).status_code == 204          # replay -> no-op
    assert (await p(5)).status_code == 202
    assert (await p(3)).status_code == 204          # regression -> no-op
    async with db() as conn:
        seqs = [r["sequence"] for r in await conn.fetch(
            "SELECT sequence FROM environment_setup_events WHERE setup_run_id=$1 ORDER BY sequence", rid)]
    assert seqs == [1, 5]                                # no dupes, no regressions

# 4. Confidence scorer lands in the right band at every boundary.
def test_confidence_bands():
    from app.envprofiles.routes import score_confidence, band, ScoreCtx, VerifierVerdict
    full = VerifierVerdict(status="passing", confidence_score=0,
                           passing_commands=["install","test","build","lint","smoke"], recommendation="")
    assert score_confidence(full, ScoreCtx(services_started=True, secrets_present=True)) == 100
    for sc, lbl in [(100,"high_confidence"),(90,"high_confidence"),(89,"draft_pr_agents"),
                    (75,"draft_pr_agents"),(74,"read_only_analysis"),(60,"read_only_analysis"),
                    (59,"partial_setup"),(40,"partial_setup"),(39,"unusable")]:
        assert band(sc) == lbl
    assert score_confidence(full, ScoreCtx(services_started=True, secrets_present=True,
        missing_required_secret=True)) == 85                            # -15 for missing secret
```

## 7. Cross-references

**Siblings:** [`./02-data-models.md`](./02-data-models.md) (consolidated tables), [`./03-run-contract.md`](./03-run-contract.md) (`environment_id` → `current_version_id`), [`./04-auth-and-api-keys.md`](./04-auth-and-api-keys.md) (`env:setup`/`env:read` scopes), [`./06-secrets-service.md`](./06-secrets-service.md) (`required_secrets` + mock minting), [`./08-agent-runtime.md`](./08-agent-runtime.md) (Detective/Builder/Verifier as constrained Pi sessions + Builder hook stack), [`./09-sandbox-providers.md`](./09-sandbox-providers.md) (clean sandbox + `snapshot_id`), [`./10-durable-queues.md`](./10-durable-queues.md) (`env-setup` queue + alarms + ack-sweep + cursor), [`./11-event-stream.md`](./11-event-stream.md) (`environment.*` vocabulary + WS/SSE fan-out), [`./14-api-routes.md`](./14-api-routes.md) + [`./15-ui-contracts.md`](./15-ui-contracts.md) (v1 router map + Environment Setup page).

**Source design-doc:** §"Repo Environment Profiles" (L5136–5783), §"Three Setup Agents" (L22907–23049), §"Main State Machine" (L23050–23090), §"Data Model" (L23288–23372), §"Event Types" (L23376–23402), §"Confidence Scoring" (L23404–23439) — the +/− ledger and five bands (0–39 / 40–59 / 60–74 / 75–89 / 90–100).
