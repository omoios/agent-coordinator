#!/usr/bin/env python3
"""Generate repo-scoped secrets design document as PDF."""

from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import inch
from reportlab.lib.colors import HexColor
from reportlab.lib.enums import TA_LEFT, TA_CENTER
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle,
    PageBreak, ListFlowable, ListItem, KeepTogether,
)
from datetime import datetime

WIDTH, HEIGHT = letter

doc = SimpleDocTemplate(
    "/Users/kevinhill/Coding/Projects/agent-coordinator/.sisyphus/drafts/repo-scoped-secrets-design.pdf",
    pagesize=letter,
    leftMargin=0.75 * inch,
    rightMargin=0.75 * inch,
    topMargin=0.75 * inch,
    bottomMargin=0.75 * inch,
)

styles = getSampleStyleSheet()

# Custom styles
styles.add(ParagraphStyle(
    "DocTitle", parent=styles["Title"], fontSize=22, spaceAfter=6,
    textColor=HexColor("#1a1a2e"),
))
styles.add(ParagraphStyle(
    "DocSubtitle", parent=styles["Normal"], fontSize=11, spaceAfter=24,
    textColor=HexColor("#555555"), alignment=TA_CENTER,
))
styles.add(ParagraphStyle(
    "H1", parent=styles["Heading1"], fontSize=16, spaceBefore=20, spaceAfter=10,
    textColor=HexColor("#1a1a2e"),
))
styles.add(ParagraphStyle(
    "H2", parent=styles["Heading2"], fontSize=13, spaceBefore=14, spaceAfter=6,
    textColor=HexColor("#2d3436"),
))
styles.add(ParagraphStyle(
    "H3", parent=styles["Heading3"], fontSize=11, spaceBefore=10, spaceAfter=4,
    textColor=HexColor("#444444"),
))
styles.add(ParagraphStyle(
    "Body", parent=styles["Normal"], fontSize=9.5, leading=14, spaceAfter=6,
))
styles.add(ParagraphStyle(
    "CodeBlock", parent=styles["Code"], fontSize=8, leading=10,
    backColor=HexColor("#f5f6fa"), leftIndent=12,
    borderPadding=4, spaceAfter=6,
))
styles.add(ParagraphStyle(
    "DocBullet", parent=styles["Normal"], fontSize=9.5, leading=13,
    leftIndent=20, bulletIndent=8, spaceAfter=3,
))
styles.add(ParagraphStyle(
    "SmallNote", parent=styles["Normal"], fontSize=8, leading=10,
    textColor=HexColor("#888888"), spaceAfter=4,
))
styles.add(ParagraphStyle(
    "TableHeader", parent=styles["Normal"], fontSize=9, leading=12,
    textColor=HexColor("#ffffff"), alignment=TA_CENTER,
))

def B(text):
    return f"<b>{text}</b>"

def I(text):
    return f"<i>{text}</i>"

def C(text):
    return f"<font face='Courier' size='8'>{text}</font>"

def bullet(text):
    return Paragraph(f"\u2022  {text}", styles["DocBullet"])

def subbullet(text):
    return Paragraph(f"    \u2013  {text}", styles["DocBullet"])

story = []

# ── Title ──
story.append(Paragraph("Repo-Scoped Secrets Architecture", styles["DocTitle"]))
story.append(Paragraph(
    "Design exploration for hierarchical secret injection with authorization-based filtering",
    styles["DocSubtitle"],
))
story.append(Paragraph(
    f"Draft \u2014 {datetime.now().strftime('%B %d, %Y')}",
    styles["SmallNote"],
))
story.append(Spacer(1, 12))

# ── 1. Current Architecture ──
story.append(Paragraph("1. Current Architecture", styles["H1"]))
story.append(Paragraph(
    "Secrets today are scoped to a single dimension: the organization. The "
    "<font face='Courier'>tenant_secret</font> table stores key-value pairs keyed by "
    "<font face='Courier'>organization_id</font>. When any sandbox spawns for any repo "
    "inside that org, <font face='Courier'>fetchTenantSecrets()</font> decrypts "
    "<b>all</b> of the org's secrets and dumps them into the sandbox as environment "
    "variables via <font face='Courier'>user_env_vars</font>.",
    styles["Body"],
))

data = [
    [Paragraph("Layer", styles["TableHeader"]), Paragraph("Detail", styles["TableHeader"])],
    ["Table", "tenant_secret (organization_id, key, encrypted_value, iv, tag)"],
    ["Uniqueness", "UNIQUE(organization_id, key)"],
    ["Scope", "Organization-wide \u2014 no repo awareness"],
    ["Fetch", "getAllDecrypted(orgId) \u2192 ALL secrets for that org"],
    ["Delivery", "buildSandboxEnvVars() \u2192 user_env_vars \u2192 sandbox env"],
    ["Filtering", "None \u2014 every sandbox gets every org secret"],
]
t = Table(data, colWidths=[1.5*inch, 4.5*inch])
t.setStyle(TableStyle([
    ("BACKGROUND", (0, 0), (-1, 0), HexColor("#1a1a2e")),
    ("TEXTCOLOR", (0, 0), (-1, 0), HexColor("#ffffff")),
    ("FONTSIZE", (0, 0), (-1, -1), 9),
    ("GRID", (0, 0), (-1, -1), 0.5, HexColor("#cccccc")),
    ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ("LEFTPADDING", (0, 0), (-1, -1), 6),
    ("RIGHTPADDING", (0, 0), (-1, -1), 6),
    ("TOPPADDING", (0, 0), (-1, -1), 4),
    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [HexColor("#ffffff"), HexColor("#f8f9fa")]),
]))
story.append(t)
story.append(Spacer(1, 6))

# ── 2. Problem Space ──
story.append(Paragraph("2. Problem Space", styles["H1"]))
story.append(Paragraph("Three distinct problems that a multi-repo org encounters:", styles["Body"]))

problems = [
    f"{B('Over-delivery.')} Repo A only needs Anthropic. Repo B only needs Fireworks. "
    "Today both repos get both keys. Unnecessary credential exposure.",
    f"{B('No repo-private secrets.')} A repo might have a deploy token or database "
    "credential that shouldn't be visible to other repos in the same org. Today there is "
    "no way to scope a secret to a specific repo.",
    f"{B('No selective org-secret filtering.')} Even if you want org-level secrets, you "
    "might not want every repo to receive every org secret. Some repos should be excluded "
    "from certain secrets based on policy, environment, or sensitivity.",
]
for p in problems:
    story.append(bullet(p))

story.append(Spacer(1, 8))
story.append(Paragraph("Non-problems (explicitly out of scope):", styles["H3"]))
story.append(bullet("Cross-org secret sharing \u2014 secrets never cross org boundaries"))
story.append(bullet("Secret rotation \u2014 handled separately via the existing PUT endpoint"))
story.append(bullet("Encryption key hierarchy \u2014 master ENCRYPTION_KEY remains unchanged"))

# ── 3. Hierarchical Model ──
story.append(Paragraph("3. Hierarchical Secret Model", styles["H1"]))
story.append(Paragraph(
    "The model has three tiers forming a priority chain:", styles["Body"],
))

tiers = [
    f"{B('Org-level secrets')} \u2014 apply to all repos in the org by default. "
    "Example: <font face='Courier'>ANTHROPIC_API_KEY</font> that every repo uses.",
    f"{B('Org-level with repo exclusion')} \u2014 org secrets that are tagged with "
    "repo exclusions. The secret exists at org level but is filtered out for specific repos.",
    f"{B('Repo-level secrets')} \u2014 scoped to a single repo. Invisible to all other "
    "repos. Example: a <font face='Courier'>DEPLOY_TOKEN</font> unique to repo-A.",
]
for t_item in tiers:
    story.append(bullet(t_item))

story.append(Spacer(1, 6))
story.append(Paragraph("Merge semantics:", styles["H3"]))
story.append(Paragraph(
    "When a sandbox spawns for repo-A, the effective secret set is:",
    styles["Body"],
))
story.append(Paragraph(
    "<font face='Courier' size='9'>effective = (orgSecrets - exclusions) + repoSecrets</font>",
    styles["Body"],
))
story.append(Paragraph(
    "Repo-level secrets win on key collision with org-level secrets. This is "
    "<b>additive with override</b> \u2014 a repo can shadow an org key without "
    "affecting other repos.",
    styles["Body"],
))

# ── 4. Schema Design ──
story.append(Paragraph("4. Schema Design", styles["H1"]))
story.append(Paragraph(
    "The existing <font face='Courier'>tenant_secret</font> table gains two additional "
    "nullable columns and a new exclusion mechanism. Existing rows (where "
    "<font face='Courier'>repo_owner IS NULL AND repo_name IS NULL</font>) are "
    "org-level secrets and continue working identically.",
    styles["Body"],
))

data = [
    [Paragraph("Column", styles["TableHeader"]), Paragraph("Type", styles["TableHeader"]),
     Paragraph("Purpose", styles["TableHeader"])],
    ["organization_id", "TEXT NOT NULL", "Org scope (unchanged)"],
    ["key", "TEXT NOT NULL", "Secret name (unchanged)"],
    ["repo_owner", "TEXT", "NULL = org-level, set = repo-scoped"],
    ["repo_name", "TEXT", "NULL = org-level, set = repo-scoped"],
    ["excluded_repos", "TEXT (JSON array)", 'Org secrets: repos to exclude from injection'],
    ["encrypted_value", "TEXT NOT NULL", "AES-GCM ciphertext (unchanged)"],
]
t = Table(data, colWidths=[1.2*inch, 1.3*inch, 3.5*inch])
t.setStyle(TableStyle([
    ("BACKGROUND", (0, 0), (-1, 0), HexColor("#1a1a2e")),
    ("TEXTCOLOR", (0, 0), (-1, 0), HexColor("#ffffff")),
    ("FONTSIZE", (0, 0), (-1, -1), 9),
    ("GRID", (0, 0), (-1, -1), 0.5, HexColor("#cccccc")),
    ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ("LEFTPADDING", (0, 0), (-1, -1), 6),
    ("RIGHTPADDING", (0, 0), (-1, -1), 6),
    ("TOPPADDING", (0, 0), (-1, -1), 4),
    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [HexColor("#ffffff"), HexColor("#f8f9fa")]),
]))
story.append(t)
story.append(Spacer(1, 6))

story.append(Paragraph("Uniqueness constraint:", styles["H3"]))
story.append(Paragraph(
    "<font face='Courier' size='9'>UNIQUE(organization_id, repo_owner, repo_name, key)</font>",
    styles["Body"],
))
story.append(Paragraph(
    "For org-level secrets, <font face='Courier'>repo_owner</font> and "
    "<font face='Courier'>repo_name</font> are NULL, preserving backward compatibility "
    "with the existing UNIQUE(organization_id, key).",
    styles["Body"],
))

# ── 5. Authorization-Based Filtering ──
story.append(Paragraph("5. Authorization & Filtering Model", styles["H1"]))
story.append(Paragraph(
    "The key insight from the discussion: org-level secrets should be filterable "
    "on a per-repo basis, and the decision of which secrets reach which repo should be "
    "driven by authorization policy, not just static configuration.",
    styles["Body"],
))

story.append(Paragraph("5.1 Three Filtering Dimensions", styles["H2"]))

story.append(Paragraph(B("Dimension A \u2014 Repo Exclusion (static allowlist/blocklist)"), styles["H3"]))
story.append(Paragraph(
    "Each org-level secret carries an optional <font face='Courier'>excluded_repos</font> "
    "field (a JSON array of <font face='Courier'>owner/name</font> pairs). When a sandbox "
    "spawns, org secrets that list the target repo in their exclusion set are filtered out.",
    styles["Body"],
))
story.append(Paragraph("Example:", styles["Body"]))
story.append(Paragraph(
    C('Secret: FIREWORKS_API_KEY (org-level, excluded_repos: ["acme/internal-tool"])'),
    styles["CodeBlock"],
))
story.append(Paragraph(
    "Repo <font face='Courier'>acme/web-app</font> gets the key. "
    "Repo <font face='Courier'>acme/internal-tool</font> does not.",
    styles["Body"],
))

story.append(Paragraph(B("Dimension B \u2014 Repo Tag Matching (selector-based)"), styles["H3"]))
story.append(Paragraph(
    "Each org-level secret gets optional <font face='Courier'>tags</font> (a JSON array "
    "of strings like <font face='Courier'>['production', 'ai', 'anthropy']</font>). "
    "Each repo gets an optional <font face='Courier'>secret_tags</font> setting. Secrets "
    "are injected only when at least one tag matches.",
    styles["Body"],
))
story.append(Paragraph("Example:", styles["Body"]))
story.append(Paragraph(C(
    'Org secret: ANTHROPIC_API_KEY tagged ["llm", "anthropic"]\n'
    'Org secret: SENTRY_DSN tagged ["observability", "production"]\n'
    "Repo A has secret_tags: ['llm'] \u2192 gets ANTHROPIC_API_KEY but not SENTRY_DSN\n"
    "Repo B has secret_tags: ['observability', 'production'] \u2192 gets SENTRY_DSN but not ANTHROPIC_API_KEY"
), styles["Code"]))

story.append(Paragraph(B("Dimension C \u2014 Role-Based Authorization (dynamic)"), styles["H3"]))
story.append(Paragraph(
    "Rather than static config, the decision of which org secrets reach a repo is "
    "determined at sandbox-spawn time by evaluating authorization rules. An "
    "<font face='Courier'>org_secret_policy</font> table maps roles or conditions to "
    "allow/deny decisions.",
    styles["Body"],
))
story.append(Paragraph("Example policy:", styles["Body"]))
story.append(Paragraph(C(
    "Policy: allow secret ANTHROPIC_API_KEY when repo has tag 'ai'\n"
    "Policy: deny  secret PROD_DB_URL   when repo.owner != 'platform-team'\n"
    "Policy: allow secret *              when user.role == 'admin'"
), styles["Code"]))

# ── 6. API Design ──
story.append(Paragraph("6. API Design", styles["H1"]))

story.append(Paragraph("6.1 PUT /api/secrets/:key", styles["H2"]))
story.append(Paragraph("Extended to accept optional scope parameters:", styles["Body"]))
story.append(Paragraph(C(
    '# Set org-level secret (existing behavior)\n'
    'PUT /api/secrets/ANTHROPIC_API_KEY\n'
    '{"value": "sk-ant-..."}\n\n'
    '# Set org-level secret with repo exclusions\n'
    'PUT /api/secrets/FIREWORKS_API_KEY\n'
    '{"value": "fw_...", "excluded_repos": ["acme/internal-tool"]}\n\n'
    '# Set repo-scoped secret\n'
    'PUT /api/secrets/DEPLOY_TOKEN?repo=acme/web-app\n'
    '{"value": "tok_..."}\n\n'
    '# Set org-level secret with tag selectors\n'
    'PUT /api/secrets/SENTRY_DSN\n'
    '{"value": "https://...", "tags": ["observability", "production"]}'
), styles["Code"]))

story.append(Paragraph("6.2 GET /api/secrets", styles["H2"]))
story.append(Paragraph("Accepts optional repo filter:", styles["Body"]))
story.append(Paragraph(C(
    'GET /api/secrets                           # all org secrets\n'
    'GET /api/secrets?repo=acme/web-app         # effective set for that repo\n'
    'GET /api/secrets?repo=acme/web-app&show=repo  # repo-scoped secrets only'
), styles["Code"]))

story.append(Paragraph("6.3 Secret Resolution at Sandbox Spawn", styles["H2"]))
story.append(Paragraph("Updated <font face='Courier'>doSpawn()</font> logic:", styles["Body"]))
story.append(Paragraph(C(
    "orgSecrets  = getAllDecrypted(orgId)          # all org-level secrets\n"
    "exclusions  = getExcludedRepos(orgSecrets)     # filter by excluded_repos\n"
    "tagFiltered = filterByRepoTags(orgSecrets, repo)  # filter by tag matching\n"
    "repoSecrets = getRepoSecrets(orgId, owner, name)  # repo-scoped secrets\n\n"
    "effective = {}\n"
    "for orgSecret in orgSecrets:\n"
    "    if repo not in orgSecret.excluded_repos:\n"
    "        if matchesTags(orgSecret, repo):\n"
    "            effective[orgSecret.key] = orgSecret.value\n"
    "effective.update(repoSecrets)  # repo overrides org\n"
    "return buildSandboxEnvVars(effective, systemVars)"
), styles["Code"]))

# ── 7. Comparison ──
story.append(Paragraph("7. Options Comparison", styles["H1"]))

data = [
    [Paragraph("Criterion", styles["TableHeader"]),
     Paragraph("Exclusion List", styles["TableHeader"]),
     Paragraph("Tag Matching", styles["TableHeader"]),
     Paragraph("RBAC Policy", styles["TableHeader"])],
    ["Granularity", "Per-secret blocklist", "Per-secret + per-repo tag", "Arbitrary conditions"],
    ["Complexity", "Low (JSON array)", "Medium (two tag systems)", "High (policy engine)"],
    ["Backfill effort", "1-2 days", "2-3 days", "1-2 weeks"],
    ["Performance", "O(n) scan", "O(n) join on tags", "Policy eval per secret"],
    ["UI feasibility", "Trivial (multiselect)", "Moderate (tag editor)", "Complex (policy editor)"],
    ["Migration", "No-op for existing", "No-op for existing", "Requires policy creation"],
]
t = Table(data, colWidths=[1.1*inch, 1.6*inch, 1.6*inch, 1.7*inch])
t.setStyle(TableStyle([
    ("BACKGROUND", (0, 0), (-1, 0), HexColor("#1a1a2e")),
    ("TEXTCOLOR", (0, 0), (-1, 0), HexColor("#ffffff")),
    ("FONTSIZE", (0, 0), (-1, -1), 8.5),
    ("GRID", (0, 0), (-1, -1), 0.5, HexColor("#cccccc")),
    ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ("LEFTPADDING", (0, 0), (-1, -1), 5),
    ("RIGHTPADDING", (0, 0), (-1, -1), 5),
    ("TOPPADDING", (0, 0), (-1, -1), 4),
    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [HexColor("#ffffff"), HexColor("#f8f9fa")]),
]))
story.append(t)
story.append(Spacer(1, 6))

# ── 8. Recommendation ──
story.append(Paragraph("8. Recommendation", styles["H1"]))
story.append(Paragraph(
    "Start with <b>Dimension A (exclusion list)</b> as the first increment. It solves the "
    "original problem (keeping org secrets out of specific repos) with minimal schema "
    "change, no new tables, and a simple JSON column. The tag-based approach (Dimension B) "
    "can be added later without breaking exclusion-list semantics \u2014 they compose "
    "naturally (exclusions remove, tags include). RBAC (Dimension C) is future work that "
    "requires a policy engine.",
    styles["Body"],
))

story.append(Paragraph("Implementation order:", styles["H3"]))
steps = [
    "Add <font face='Courier'>repo_owner</font>, <font face='Courier'>repo_name</font>, "
    "and <font face='Courier'>excluded_repos</font> columns to "
    "<font face='Courier'>tenant_secret</font>.",
    "Update <font face='Courier'>secret-repo.ts</font> to filter by repo scope and "
    "respect exclusions.",
    "Update <font face='Courier'>session-do.ts:fetchTenantSecrets()</font> to accept "
    "repo params and perform the merge.",
    "Add <font face='Courier'>?repo=</font> query parameter to GET/PUT/DELETE "
    "<font face='Courier'>/api/secrets</font> endpoints.",
    "Add tag columns and matching logic as follow-up.",
]
for i, step in enumerate(steps, 1):
    story.append(bullet(f"{i}. {step}"))

story.append(Spacer(1, 12))
story.append(Paragraph(
    "The key architectural invariant: <b>org-level secrets are the default, "
    "repo-level secrets are the override, exclusion lists are the circuit breaker.</b> "
    "This keeps the common case simple (one org key for all repos) while providing "
    "escape hatches for both privacy (repo-scoped secrets) and selective filtering "
    "(exclusions and tags).",
    styles["Body"],
))

# ── Build ──
doc.build(story)
print("PDF generated")
