import { describe, it, expect } from "vitest";
import { parseFileRead } from "./parse-tool-output.js";

const ENVELOPE =
  "<path>/workspace/app/README.md</path>\n" +
  "<type>file</type>\n" +
  "<content>\n" +
  "32: # Title\n" +
  "33:\n" +
  "34:   indented\n" +
  "35: end\n" +
  "(Showing lines 32-35 of 413. Use offset=36 to continue.)\n" +
  "</content>";

describe("parseFileRead", () => {
  it("strips the XML envelope and the per-line number prefixes", () => {
    const { content } = parseFileRead(ENVELOPE);
    expect(content).toBe("# Title\n\n  indented\nend");
    // No envelope tags survive.
    expect(content).not.toMatch(/<\/?(path|type|content)>/);
    // No "N: " line-number prefixes survive (they collide with the gutter).
    expect(content).not.toMatch(/^\d+:/m);
  });

  it("preserves the code's own indentation when stripping prefixes", () => {
    const { content } = parseFileRead(ENVELOPE);
    expect(content.split("\n")[2]).toBe("  indented");
  });

  it("captures the real first/last line numbers", () => {
    const { startLine, endLine } = parseFileRead(ENVELOPE);
    expect(startLine).toBe(32);
    expect(endLine).toBe(35);
  });

  it("extracts the path from the <path> tag", () => {
    expect(parseFileRead(ENVELOPE).path).toBe("/workspace/app/README.md");
  });

  it("drops the trailing '(Showing lines …)' hint", () => {
    expect(parseFileRead(ENVELOPE).content).not.toMatch(/Showing lines|offset=/);
  });

  it("round-trips clean code unchanged (idempotent on non-enveloped input)", () => {
    const clean = "const x = 1;\nconst y = 2;";
    const parsed = parseFileRead(clean);
    expect(parsed.content).toBe(clean);
    expect(parsed.startLine).toBeUndefined();
    expect(parsed.path).toBeUndefined();
  });

  it("only strips the FIRST 'N:' prefix, leaving code that itself looks numbered", () => {
    // OpenCode prefixes every line, so a content line that is itself "42: foo"
    // arrives as "<n>: 42: foo" — we must keep the inner "42: foo".
    const { content } = parseFileRead("<content>\n7: 42: foo\n</content>");
    expect(content).toBe("42: foo");
  });

  it("returns empty content for empty input", () => {
    expect(parseFileRead("")).toEqual({ content: "" });
  });

  it("unwraps a directory <entries> listing and drops the (N entries) trailer", () => {
    const dir =
      "<path>/workspace/Hello-World</path>\n<type>directory</type>\n<entries>\n" +
      ".git/\n.opencode/\nREADME\n\n(3 entries)\n</entries>";
    const parsed = parseFileRead(dir);
    expect(parsed.content).toBe(".git/\n.opencode/\nREADME");
    expect(parsed.path).toBe("/workspace/Hello-World");
    expect(parsed.content).not.toMatch(/entries|<\/?(path|type)>/);
  });

  it("drops the '(End of file …)' trailer from a file read", () => {
    const { content } = parseFileRead(
      "<content>\n1: Hello World!\n\n(End of file - total 1 lines)\n</content>",
    );
    expect(content).toBe("Hello World!");
  });
});
