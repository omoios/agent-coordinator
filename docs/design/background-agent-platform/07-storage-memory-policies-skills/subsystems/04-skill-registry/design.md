# Skill Registry — Design

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

---

## Layer 1 — Flat Diagram

```
Skills are reusable procedures the agent can load and follow.

                    ┌──────────────────────┐
                    │    SkillRegistry     │
                    │                      │
                    │  getSkill()          │── reads from VFS (/skills/)
                    │  listSkills()        │── lists available skills
                    │  activateForTask()   │── matches skills to task
                    │  publish()           │── writes to VFS
                    └──────────────────────┘
                          │
              ┌───────────┴───────────┐
              │                       │
              ▼                       ▼
      ┌──────────────┐      ┌────────────────┐
      │   VFS        │      │  Skill Index   │
      │ (/skills/)   │      │  (task→skill   │
      │              │      │   matching)    │
      └──────────────┘      └────────────────┘
```

**Skills answer: "How do I do X?"** The agent reads the SKILL.md, follows the procedure, and completes the task faster.

---

## Layer 2 — Pseudocode

```python
# Pseudocode: skill activation

def activate_for_task(task, context):
    # 1. Find candidate skills
    candidates = []
    for skill in list_all_skills(context.scope):
        score = match_skill_to_task(skill, task)
        if score > 0.3:
            candidates.append((skill, score))

    # 2. Sort by relevance
    candidates.sort(key=lambda x: x[1], reverse=True)

    # 3. Return top 3 most relevant
    return candidates[:3]


def publish_skill(name, content, scope):
    # 1. Check for existing skill with same name
    existing = get_skill(name)
    new_version = (existing.version + 1) if existing else 1

    # 2. Write to VFS
    path = f"/skills/{name}/SKILL.md"
    vfs.write(path, content, scope=scope)

    # 3. Record version
    record_version(name, new_version, content)

    # 4. Rebuild skill index
    reindex_skill(name, content, scope)

    return {"name": name, "version": new_version}
```

---

## Layer 3 — Near-Real TypeScript

```typescript
// ─── Core types ───

interface Skill {
  name: string;
  version: number;
  path: string;                    // full VFS path
  content: string;                 // SKILL.md content
  scope: ScopeRef;
  metadata: {
    description: string;
    keywords: string[];
    languages: string[];
    dependencies?: string[];       // other skills this depends on
    author: string;
    createdAt: Date;
    updatedAt: Date;
  };
  assets: SkillAsset[];            // optional supporting files
}

interface SkillAsset {
  name: string;                    // e.g., "template.tsx"
  path: string;                    // e.g., "/skills/nextjs-route/template.tsx"
  content: string;
}

interface SkillSummary {
  name: string;
  version: number;
  description: string;
  keywords: string[];
  scope: ScopeRef;
}

interface ActivatedSkill {
  skill: Skill;
  relevanceScore: number;
  matchedKeywords: string[];
}

// ─── SkillRegistry interface ───

interface SkillRegistry {
  getSkill(name: string, version?: number): Promise<Skill | null>;
  listSkills(scope: ScopeRef): Promise<SkillSummary[]>;
  activateForTask(task: string, context: RunContext): Promise<ActivatedSkill[]>;
  publish(input: NewSkill): Promise<Skill>;
  deprecate(name: string, reason: string): Promise<void>;
}

// ─── Implementation ───

class SkillRegistryImpl implements SkillRegistry {
  constructor(
    private vfs: VirtualFileSystem,
    private index: SkillIndex,
    private db: D1Database | PostgresClient,
  ) {}

  async getSkill(name: string, version?: number): Promise<Skill | null> {
    // Build the VFS path
    const path = `/skills/${name}/SKILL.md`;

    try {
      const file = await this.vfs.read(path);
      return this.parseSkill(file);
    } catch (err) {
      if (err instanceof NotFoundError) return null;
      throw err;
    }
  }

  async listSkills(scope: ScopeRef): Promise<SkillSummary[]> {
    const files = await this.vfs.list("/skills/");

    // Filter to SKILL.md entries only (not assets)
    const skillFiles = files.filter(f =>
      f.path.endsWith("/SKILL.md"),
    );

    return skillFiles.map(f => this.parseSummary(f));
  }

  async activateForTask(
    task: string,
    context: RunContext,
  ): Promise<ActivatedSkill[]> {
    // 1. Get all available skills for this scope
    const allSkills = await this.listSkills(context.scope);

    // 2. Score each skill against the task
    const scored: { summary: SkillSummary; score: number; matches: string[] }[] = [];

    for (const summary of allSkills) {
      const { score, matches } = await this.index.score(summary, task);
      if (score >= 0.3) {
        scored.push({ summary, score, matches });
      }
    }

    // 3. Sort and take top 3
    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, 3);

    // 4. Fetch full skill content
    const activated: ActivatedSkill[] = [];
    for (const { summary, score, matches } of top) {
      const skill = await this.getSkill(summary.name);
      if (skill) {
        activated.push({
          skill,
          relevanceScore: score,
          matchedKeywords: matches,
        });
      }
    }

    return activated;
  }

  async publish(input: NewSkill): Promise<Skill> {
    const path = `/skills/${input.name}/SKILL.md`;

    // 1. Check for existing version
    let newVersion = 1;
    try {
      const existing = await this.vfs.read(path);
      newVersion = this.parseVersion(existing) + 1;
    } catch (err) {
      if (!(err instanceof NotFoundError)) throw err;
    }

    // 2. Build skill content with metadata
    const content = this.formatSkillContent(input, newVersion);

    // 3. Write to VFS
    const file = await this.vfs.write(path, content, {
      kind: "skill",
      scope: input.scope,
      writableByAgent: false,
    });

    // 4. Write assets
    for (const asset of input.assets ?? []) {
      const assetPath = `/skills/${input.name}/${asset.name}`;
      await this.vfs.write(assetPath, asset.content, {
        kind: "skill",
        scope: input.scope,
        writableByAgent: false,
      });
    }

    // 5. Rebuild skill index entry
    await this.index.build(input.name, content, input.scope);

    return this.parseSkill(file);
  }

  async deprecate(name: string, reason: string): Promise<void> {
    // Mark skill as deprecated by prefixing its path
    // VFS-level soft-delete
    const path = `/skills/${name}/SKILL.md`;
    const deprecatedPath = `/skills/_deprecated/${name}/SKILL.md`;

    const file = await this.vfs.read(path);
    const content = `> **DEPRECATED**: ${reason}\n\n${file.content}`;

    await this.vfs.write(deprecatedPath, content, file.metadata.scope);
    await this.vfs.delete(path);

    // Remove from index
    await this.index.remove(name);
  }

  // ─── Private ───

  private parseSkill(file: FileEntry): Skill {
    // Parse SKILL.md: YAML frontmatter + markdown body
    const { frontmatter, body } = this.parseFrontmatter(file.content);

    return {
      name: frontmatter.name ?? file.path.split("/")[2],
      version: frontmatter.version ?? 1,
      path: file.path,
      content: body,
      scope: file.metadata.scope,
      metadata: {
        description: frontmatter.description ?? "",
        keywords: frontmatter.keywords ?? [],
        languages: frontmatter.languages ?? [],
        dependencies: frontmatter.depends_on,
        author: frontmatter.author ?? "unknown",
        createdAt: file.metadata.createdAt,
        updatedAt: file.metadata.updatedAt,
      },
      assets: [], // loaded on demand
    };
  }

  private parseSummary(file: FileEntry): SkillSummary {
    const { frontmatter } = this.parseFrontmatter(file.content);
    return {
      name: frontmatter.name ?? file.path.split("/")[2],
      version: frontmatter.version ?? 1,
      description: frontmatter.description ?? "",
      keywords: frontmatter.keywords ?? [],
      scope: file.metadata.scope,
    };
  }

  private parseVersion(file: FileEntry): number {
    const { frontmatter } = this.parseFrontmatter(file.content);
    return frontmatter.version ?? 1;
  }

  private parseFrontmatter(content: string): {
    frontmatter: Record<string, any>;
    body: string;
  } {
    // Simple frontmatter parser
    // In production, use gray-matter or similar
    const match = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
    if (!match) {
      return { frontmatter: {}, body: content };
    }

    const frontmatter: Record<string, any> = {};
    for (const line of match[1].split("\n")) {
      const [key, ...rest] = line.split(":");
      if (key && rest.length > 0) {
        const value = rest.join(":").trim();
        // Parse YAML-like lists
        if (value.startsWith("[")) {
          frontmatter[key.trim()] = JSON.parse(value);
        } else {
          frontmatter[key.trim()] = value;
        }
      }
    }

    return { frontmatter, body: match[2].trim() };
  }

  private formatSkillContent(input: NewSkill, version: number): string {
    return `---
name: ${input.name}
version: ${version}
description: ${input.description}
keywords: [${input.keywords.map(k => `"${k}"`).join(", ")}]
languages: [${(input.languages ?? []).map(l => `"${l}"`).join(", ")}]
author: ${input.author}
---

# ${input.name}

${input.description}

## Procedure

${input.content}
`;
  }
}

// ─── Skill Index ───

interface SkillIndex {
  score(skill: SkillSummary, task: string): Promise<{ score: number; matches: string[] }>;
  build(name: string, content: string, scope: ScopeRef): Promise<void>;
  remove(name: string): Promise<void>;
}

class SimpleSkillIndex implements SkillIndex {
  async score(summary: SkillSummary, task: string): Promise<{
    score: number;
    matches: string[];
  }> {
    const taskLower = task.toLowerCase();
    const matches: string[] = [];

    // Match against keywords
    for (const kw of summary.keywords) {
      if (taskLower.includes(kw.toLowerCase())) {
        matches.push(kw);
      }
    }

    // Match against description
    if (taskLower.includes(summary.description.toLowerCase().slice(0, 20))) {
      matches.push("description_match");
    }

    // Simple scoring: 0.3 base + 0.2 per keyword match
    const score = 0.3 + (matches.length * 0.2);
    return { score: Math.min(score, 1.0), matches };
  }

  async build(name: string, _content: string, _scope: ScopeRef): Promise<void> {
    // In v1: lightweight. In v2: build embeddings for semantic matching.
  }

  async remove(name: string): Promise<void> {
    // Remove from index (no-op in v1)
  }
}
```

---

## Layer 4 — Example SKILL.md

```markdown
---
name: stripe-webhook
version: 3
description: Implement a Stripe webhook endpoint with signature verification
keywords: ["stripe", "webhook", "payment", "endpoint"]
languages: ["TypeScript", "Python"]
depends_on: ["nextjs-route"]
author: "platform"
---

# Stripe Webhook Implementation

## When to use this skill

The task involves adding a Stripe webhook handler that
receives events like `checkout.session.completed`.

## Steps

1. Create a new route/endpoint at `/api/webhooks/stripe`
2. Use the raw body for signature verification
3. Verify the signature using `stripe.webhooks.constructEvent()`
4. Handle the specific event types needed
5. Return 200 quickly — don't do heavy work in the handler
6. Enqueue any async work to a job queue

## Files to create

- `src/app/api/webhooks/stripe/route.ts` (Next.js App Router)
- `src/lib/stripe/webhook-handler.ts`
- `src/__tests__/stripe-webhook.test.ts`

## Dependencies

```
npm install stripe
```

## Verification

```
pnpm test stripe-webhook
```
```

---

## Layer 5 — Wiring: Skill Activation at Run Start

```typescript
class RunSkillPrep {
  constructor(private skillRegistry: SkillRegistry) {}

  async prepareSkills(runContext: RunContext): Promise<{
    activated: ActivatedSkill[];
    summary: string;
  }> {
    const activated = await this.skillRegistry.activateForTask(
      runContext.task,
      runContext,
    );

    // Make activated skills available at a special VFS path
    // so the agent can read them like files
    return {
      activated,
      summary: activated.map(s =>
        `- ${s.skill.name} v${s.skill.version} (relevance: ${(s.relevanceScore * 100).toFixed(0)}%)`
      ).join("\n"),
    };
  }
}
```

The activated skills are written to:
```
/skills/_activated/
```

So the agent can reference them:
```
Agent: "I see 3 activated skills for this task:
  - stripe-webhook (relevance: 85%)
  - nextjs-route (relevance: 70%)
  - test-repair (relevance: 45%)

I'll use stripe-webhook to implement the endpoint."
```
