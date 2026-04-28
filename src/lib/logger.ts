export type LogLevel = "info" | "warn" | "error" | "debug";

export function structuredLog(
  level: LogLevel,
  message: string,
  meta?: Record<string, unknown>,
) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...(meta || {}),
  };
  if (level === "error") {
    console.error(JSON.stringify(entry));
  } else {
    console.log(JSON.stringify(entry));
  }
}
