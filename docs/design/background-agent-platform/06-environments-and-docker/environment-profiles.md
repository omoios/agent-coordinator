# Environment Profiles

## Purpose

An environment profile makes a repo runnable for agents.

```txt
Repo + Environment Profile + Secrets + Policy + Snapshot = usable workspace
```

## Fields

```txt
id
tenant_id
repo_id
name
base_image
package_manager
install_commands
setup_commands
test_commands
lint_commands
build_commands
start_commands
services_json
required_secrets_json
generated_files_json
network_policy_json
validation_status
last_verified_commit
last_verified_at
```

## Why profiles matter

Without environment profiles, agents waste time rediscovering setup and repeatedly fail on missing dependencies, services, and secrets.
