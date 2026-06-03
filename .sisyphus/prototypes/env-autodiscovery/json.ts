// Pull the first JSON object out of an agent response. Agents wrap JSON in prose
// or ```json fences; this is best-effort and throws loudly when nothing parses,
// so a bad Detective/Verifier response fails the run instead of corrupting the
// profile silently.
export function extractJson<T>(raw: string): T {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : raw;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1) {
    throw new Error(`No JSON object found in agent response:\n${raw.slice(0, 800)}`);
  }
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as T;
  } catch (error) {
    throw new Error(`Agent returned malformed JSON: ${String(error)}\n${raw.slice(0, 800)}`);
  }
}
