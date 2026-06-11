/**
 * SecretsManager port conformance — proves the SAME contract holds for BOTH
 * adapters (the in-memory FakeSecrets and the real Pg-backed PgSecretsManager),
 * so the domain can switch one in for the other without behavioural drift.
 *
 * The Pg adapter runs against the isolated `agent_coordinator_test` database
 * (the same one the auth/integration tests use). `tenant_secret` carries no FK
 * on organization_id, so each test's fresh random tenant id is a valid tenant
 * for the real store — no org seeding required.
 */

import { env } from "cloudflare:test";
import { FakeSecrets } from "../../src/lib/secrets/fake-secrets";
import { PgSecretsManager } from "../../src/lib/secrets/pg-secrets";
import { getPgDb } from "../../src/db/pg/pool";
import { TEST_CONN } from "../helpers/auth";
import { runSecretsManagerConformance } from "./secrets-conformance-suite";

const tenant = (): string => `org_${crypto.randomUUID()}`;

// In-memory fake — one shared instance; tests isolate via fresh tenant ids.
const fake = new FakeSecrets();
runSecretsManagerConformance("FakeSecrets", { make: () => fake, tenant });

// Real Pg-backed store against the isolated test database. One db handle for
// the file; createSecretRepo is built per call inside the adapter.
const pgDb = getPgDb(TEST_CONN);
runSecretsManagerConformance("PgSecretsManager", {
  make: () => new PgSecretsManager(pgDb, env.ENCRYPTION_KEY),
  tenant,
});
