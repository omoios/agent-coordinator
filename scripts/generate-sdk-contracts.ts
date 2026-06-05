/**
 * generate-sdk-contracts.ts
 *
 * Reads Zod schemas from src/contracts/*.ts and emits plain TypeScript
 * interface declarations into packages/sdk/src/generated/contracts.ts.
 *
 * The generated file is runtime-free (no Zod dependency) so the SDK
 * stays lightweight.
 *
 * Usage:  npx tsx scripts/generate-sdk-contracts.ts
 *
 * Strategy: regex-based parser over the contract source files. The contracts
 * follow a strict, repetitive pattern (z.object, z.enum, z.array, .extend)
 * so a regex approach is reliable and avoids zod/zod-to-ts version coupling.
 */

import * as fs from "node:fs";
import * as path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const CONTRACTS_DIR = path.join(ROOT, "src", "contracts");
const OUTPUT_FILE = path.join(
  ROOT,
  "packages",
  "sdk",
  "src",
  "generated",
  "contracts.ts",
);

const CONTRACT_FILES = [
  "common.ts",
  "user.ts",
  "session.ts",
  "message.ts",
  "secret.ts",
  "environment.ts",
  "run.ts",
  "usage.ts",
];

interface FieldDef {
  name: string;
  typeExpr: string;
  optional: boolean;
}

interface TypeEntry {
  kind: "interface" | "type-alias";
  name: string;
  fields?: FieldDef[];
  extends?: string[];
  innerType?: string;
  comment?: string;
}

function stripMetadata(expr: string): string {
  return expr
    .replace(/\.openapi\(\{[^}]*\}\)/g, "")
    .replace(/\.openapi\("[^"]*"\)/g, "")
    .replace(/\.describe\("[^"]*"\)/g, "")
    .replace(/\.int\(\)/g, "")
    .replace(/\.min\([^)]*\)/g, "")
    .replace(/\.max\([^)]*\)/g, "")
    .replace(/\.positive\(\)/g, "");
}

function zodTypeToTs(rawExpr: string): { tsType: string; optional: boolean } {
  let expr = stripMetadata(rawExpr);
  let optional = false;

  if (expr.includes(".optional()")) {
    optional = true;
    expr = expr.replace(/\.optional\(\)/g, "");
  }
  if (expr.includes(".default(")) {
    expr = expr.replace(/\.default\([^)]*\)/g, "");
  }

  const nullable = expr.includes(".nullable()");
  if (nullable) {
    expr = expr.replace(/\.nullable\(\)/g, "");
  }

  let tsType: string;

  if (/^z\.string\(\)/.test(expr)) {
    tsType = "string";
  } else if (/^z\.number\(\)/.test(expr)) {
    tsType = "number";
  } else if (/^z\.boolean\(\)/.test(expr)) {
    tsType = "boolean";
  } else if (/^z\.array\((.+)\)$/.test(expr)) {
    const inner = expr.match(/^z\.array\((.+)\)$/)?.[1] ?? "z.unknown()";
    const innerClean = inner.replace(/Schema$/, "");
    if (/^[A-Z]\w+$/.test(innerClean)) {
      tsType = `${innerClean}[]`;
    } else {
      tsType = `${zodTypeToTs(inner).tsType}[]`;
    }
  } else if (/^z\.enum\(\[([^\]]*)\]\)/.test(expr)) {
    const rawMembers = expr.match(/^z\.enum\(\[([^\]]*)\]\)/)?.[1]?.trim() ?? "";
    const members = rawMembers
      .split(",")
      .map((m) => m.trim())
      .filter(Boolean)
      .join(" | ");
    tsType = members;
  } else if (/^z\.object\(/.test(expr)) {
    tsType = "Record<string, unknown>";
  } else if (/^[A-Z]\w+$/.test(expr)) {
    tsType = expr.replace(/Schema$/, "").replace(/Enum$/, "");
  } else {
    tsType = "unknown";
  }

  if (nullable) tsType = `${tsType} | null`;
  return { tsType, optional };
}

function schemaVarToTypeName(varName: string): string {
  if (varName.endsWith("Schema")) return varName.slice(0, -6);
  if (varName.endsWith("Enum")) return varName.slice(0, -4);
  return varName;
}

function parseFields(body: string): FieldDef[] {
  const rawLines = body.split("\n");
  const joinedLines: string[] = [];
  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("/*")) continue;
    if (trimmed.startsWith(".")) {
      if (joinedLines.length > 0) {
        joinedLines[joinedLines.length - 1] =
          joinedLines[joinedLines.length - 1] + trimmed;
      }
      continue;
    }
    joinedLines.push(trimmed);
  }

  const fields: FieldDef[] = [];
  for (const line of joinedLines) {
    const match = line.match(/^(\w+):\s*(.+?),?\s*$/);
    if (!match) continue;
    const name = match[1];
    const rawExpr = match[2].replace(/,\s*$/, "");
    const { tsType, optional } = zodTypeToTs(rawExpr);
    if (tsType && tsType !== "unknown") {
      fields.push({ name, typeExpr: tsType, optional });
    }
  }
  return fields;
}

function extractSchemaRhs(source: string, startIndex: number): { varName: string; rhs: string; endIndex: number } | null {
  const headerRe = /export\s+const\s+(\w+)\s*=/;
  const headerMatch = headerRe.exec(source.slice(startIndex));
  if (!headerMatch) return null;

  const varName = headerMatch[1];
  const absStart = startIndex + headerMatch.index + headerMatch[0].length;
  const rest = source.slice(absStart);

  let depth = 0;
  let inString = false;
  let stringChar = "";
  let i = 0;
  for (; i < rest.length; i++) {
    const ch = rest[i];
    if (inString) {
      if (ch === "\\") { i++; continue; }
      if (ch === stringChar) inString = false;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inString = true;
      stringChar = ch;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (ch === ";" && depth <= 0) break;
  }

  return { varName, rhs: rest.slice(0, i).trim(), endIndex: absStart + i };
}

function extractPrecedingComment(source: string, position: number): string | undefined {
  const before = source.slice(0, position).trimEnd();
  if (before.endsWith("*/")) {
    const start = before.lastIndexOf("/**");
    if (start !== -1) {
      const raw = source.slice(start, before.length + 2);
      return raw
        .replace(/^\/\*\*?\s*/m, "")
        .replace(/\s*\*\/$/m, "")
        .replace(/^\s*\*\s?/gm, "")
        .trim();
    }
  }
  return undefined;
}

function parseContractFile(source: string): TypeEntry[] {
  const entries: TypeEntry[] = [];
  let pos = 0;

  while (pos < source.length) {
    const result = extractSchemaRhs(source, pos);
    if (!result) break;

    const { varName, rhs, endIndex } = result;
    pos = endIndex + 1;

    if (/^z\.array\(/.test(rhs)) {
      const innerSchema = rhs.match(/^z\.array\((\w+)\)$/)?.[1];
      if (innerSchema) {
        entries.push({
          kind: "type-alias",
          name: schemaVarToTypeName(varName),
          innerType: `${schemaVarToTypeName(innerSchema)}[]`,
        });
      }
      continue;
    }

    const enumMatch = rhs.match(/^z\.enum\(\[([^\]]*)\]\)/);
    if (enumMatch) {
      const rawMembers = enumMatch[1].trim();
      const members = rawMembers
        .split(",")
        .map((m) => m.trim())
        .filter(Boolean)
        .join(" | ");
      entries.push({
        kind: "type-alias",
        name: schemaVarToTypeName(varName),
        innerType: members,
      });
      continue;
    }

    const extendMatch = rhs.match(/^(\w+)\.extend\(\{([\s\S]*)\}\)\s*\.?/);
    if (extendMatch) {
      const baseSchema = extendMatch[1];
      const extraBody = extendMatch[2];
      const extraFields = parseFields(extraBody);
      const comment = extractPrecedingComment(source, endIndex);
      entries.push({
        kind: "interface",
        name: schemaVarToTypeName(varName),
        extends: [schemaVarToTypeName(baseSchema)],
        fields: extraFields,
        comment,
      });
      continue;
    }

    const objMatch = rhs.match(/^z\s*\n?\s*\.?\s*object\(\{([\s\S]*)\}\)\s*\.?/s);
    if (objMatch) {
      const body = objMatch[1];
      const fields = parseFields(body);
      const comment = extractPrecedingComment(source, endIndex);
      entries.push({
        kind: "interface",
        name: schemaVarToTypeName(varName),
        fields,
        comment,
      });
      continue;
    }
  }

  return entries;
}

function emitHeader(): string {
  return [
    "// Auto-generated from src/contracts/. Do not edit manually.",
    "// Regenerate with:  npx tsx scripts/generate-sdk-contracts.ts",
    "// Pure TypeScript declarations for the SDK; keep this file runtime-free.",
    "",
  ].join("\n");
}

function emitEntry(entry: TypeEntry): string {
  const commentLine = entry.comment
    ? `/** ${entry.comment} */\n`
    : "";

  if (entry.kind === "type-alias") {
    return `${commentLine}export type ${entry.name} = ${entry.innerType};\n`;
  }

  const extendsClause =
    entry.extends && entry.extends.length > 0
      ? ` extends ${entry.extends.join(", ")}`
      : "";

  if (!entry.fields || entry.fields.length === 0) {
    return `${commentLine}export interface ${entry.name}${extendsClause} {}\n`;
  }

  const fieldLines = entry.fields.map((f) => {
    const opt = f.optional ? "?" : "";
    return `  ${f.name}${opt}: ${f.typeExpr};`;
  });

  return `${commentLine}export interface ${entry.name}${extendsClause} {\n${fieldLines.join("\n")}\n}\n`;
}

function main(): void {
  const allEntries: TypeEntry[] = [];

  for (const file of CONTRACT_FILES) {
    const filePath = path.join(CONTRACTS_DIR, file);
    if (!fs.existsSync(filePath)) {
      console.warn(`[warn] ${file} not found, skipping`);
      continue;
    }
    const source = fs.readFileSync(filePath, "utf-8");
    const entries = parseContractFile(source);
    allEntries.push(...entries);
  }

  const seen = new Map<string, TypeEntry>();
  for (const entry of allEntries) {
    seen.set(entry.name, entry);
  }
  const unique = [...seen.values()];

  const output = emitHeader() + unique.map(emitEntry).join("\n") + "\n";

  fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  fs.writeFileSync(OUTPUT_FILE, output, "utf-8");

  console.log(
    `Generated ${unique.length} types → ${path.relative(ROOT, OUTPUT_FILE)}`,
  );
}

main();
