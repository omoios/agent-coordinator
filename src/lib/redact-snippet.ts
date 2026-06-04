/**
 * Best-effort redaction of secret-shaped substrings from a free-text snippet
 * before it is returned to an API caller or written to a log. This is
 * defense-in-depth only: the primary protections are that system env vars
 * override user secrets (RESERVED_SYSTEM_KEYS) and that the snippet is the
 * model's own output, which rarely echoes an injected key.
 */
export function redactSnippet(text: string, maxLength: number): string {
  let result = text.slice(0, maxLength);
  // Hyphen is last in the class so it is a literal, not a range operator. The
  // `_`/`-` additions catch multi-segment keys (Anthropic `sk-ant-api03-…`,
  // OpenAI `sk-proj-…`, LiteLLM `sk-litellm-…`) that the bare `[a-zA-Z0-9]+`
  // truncated at the first dash, leaking the key body.
  result = result.replace(/sk-[a-zA-Z0-9_-]+/g, "sk-***");
  result = result.replace(/key-[a-zA-Z0-9]+/g, "key-***");
  result = result.replace(/Bearer\s+\S+/gi, "Bearer ***");
  // GitHub tokens: ghp_ (PAT), gho_ (OAuth), ghu_ (user-to-server),
  // ghs_ (installation — used in clone/push), ghr_ (refresh),
  // github_pat_ (fine-grained PAT). All redact to a single ghp_*** marker.
  result = result.replace(/gh[psour]_[a-zA-Z0-9_]+/g, "ghp_***");
  result = result.replace(/github_pat_[a-zA-Z0-9_]+/g, "ghp_***");
  // AWS access key IDs.
  result = result.replace(/AKIA[A-Z0-9]{16}/g, "AKIA***");
  // Capture the `key:`/`key=` prefix (group 1) and DROP the value. The previous
  // implementation used `$&`, which re-emitted the entire match (prefix AND
  // value) and merely appended a marker — leaking the very value it claimed to
  // mask. Replacing only the value with the marker is the correct behavior.
  result = result.replace(
    /(["']?(?:api[_-]?key|token|secret|password|credential)["']?\s*[:=]\s*["']?)[^\s"'{},]+/gi,
    "$1***REDACTED***",
  );
  return result;
}
