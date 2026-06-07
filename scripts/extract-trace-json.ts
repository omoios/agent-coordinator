import { readFileSync, writeFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));

const raw = readFileSync("/tmp/trace-output.txt", "utf8");
const match = raw.match(/TRACE_DATA_START\n([\s\S]*?)\nTRACE_DATA_END/);
if (!match) {
  console.error("No TRACE_DATA markers found in /tmp/trace-output.txt");
  process.exit(1);
}
const data = JSON.parse(match[1]);
const out = resolve(__dirname, "..", "docs", "cutover-guide", "src", "data", "traces.json");
writeFileSync(out, JSON.stringify(data, null, 2));
console.log(`Wrote ${data.traces?.length ?? 0} real traces (captured ${data.capturedAt}) to ${out}`);
