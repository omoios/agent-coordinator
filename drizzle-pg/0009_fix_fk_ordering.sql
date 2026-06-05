-- Forward fix for the migration-0006 FK-ordering footgun (no applied file is edited).
--
-- 0006_clumsy_bloodaxe adds the
--   installation_repository.installation_id -> github_installation.installation_id
-- foreign key (line ~237) BEFORE the unique index on
-- github_installation.installation_id is created (line ~256), so a from-scratch
-- replay of 0006 errors ("no unique constraint matching given keys"). 0007 later
-- swapped that unique INDEX for a named UNIQUE CONSTRAINT
-- (github_installation_installation_id_unique).
--
-- This migration makes the unique-ness on github_installation.installation_id
-- explicit and IDEMPOTENT: it guarantees a unique constraint exists before the FK
-- can depend on it. On every already-migrated dev/CI database (which carry the
-- 0007 named constraint) this is a pure no-op. It is the canonical "ensure unique"
-- statement provisioning tooling can lean on.
--
-- NOTE: this does not let the *legacy* 0006 file replay onto a truly empty DB on
-- its own (0006's FK statement still precedes its own index). Fresh databases are
-- provisioned by CLONING an already-migrated database (CREATE DATABASE ... TEMPLATE
-- in test/helpers/pg-global-setup.ts, or a Neon branch) — see AGENTS.md gotcha 3.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.github_installation'::regclass
      AND contype = 'u'
      AND conkey = (
        SELECT array_agg(attnum ORDER BY attnum)
        FROM pg_attribute
        WHERE attrelid = 'public.github_installation'::regclass
          AND attname = 'installation_id'
      )
  )
  AND NOT EXISTS (
    SELECT 1
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'github_installation'
      AND indexname IN (
        'github_installation_installation_id_uidx',
        'github_installation_installation_id_unique'
      )
  )
  THEN
    ALTER TABLE "github_installation"
      ADD CONSTRAINT "github_installation_installation_id_unique" UNIQUE ("installation_id");
  END IF;
END
$$;
