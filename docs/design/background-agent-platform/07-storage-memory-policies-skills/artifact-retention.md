# Artifact Retention

## Artifact types

- terminal logs
- diffs
- patches
- test output
- eval reports
- screenshots
- traces
- workspace bundles
- setup logs

## Retention questions

- How long are logs kept?
- Are prompts/completions retained?
- Can tenants disable prompt retention?
- Are artifacts encrypted?
- Can users export/delete artifacts?
- Are artifacts redacted before storage?

## Recommended defaults

- Keep metadata longer than raw content.
- Redact before customer-visible logs.
- Store large artifacts in object storage.
- Store pointers and hashes in Postgres.
