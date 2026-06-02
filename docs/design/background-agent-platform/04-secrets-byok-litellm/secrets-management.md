# Secrets Management

## Secret categories

- tenant model provider keys
- GitHub tokens
- registry credentials
- environment variables
- database URLs
- webhook signing secrets
- internal service credentials
- run tokens
- LiteLLM virtual keys

## Source of truth

Your application secret vault should be the source of truth for tenant-supplied secrets.

Postgres should store metadata only:

```txt
secret_id
tenant_id
name
scope
version
status
created_by
created_at
```

## Secret scopes

```txt
org
team
repo
environment
run
user
```

## Runtime delivery

Only inject secrets needed for the current run. Prefer injecting short-lived derived credentials instead of long-lived raw secrets.

## Redaction

Redact:

- known stored secret values
- token-looking strings
- provider keys
- GitHub tokens
- database URLs
- `.env` lines
