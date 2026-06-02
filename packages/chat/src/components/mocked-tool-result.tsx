import { useState } from "react";

export type MockToolResultVariant = "diff" | "table" | "weather";

interface MockToolResultProps {
  variant: MockToolResultVariant;
  className?: string;
}

const MOCK_DIFF = {
  filePath: "src/lib/auth.ts",
  hunks: [
    {
      oldStart: 42,
      oldLines: [
        "export function verifyToken(token: string) {",
        "  return jwt.verify(token, SECRET);",
        "}",
      ],
      newLines: [
        "export function verifyToken(token: string, opts?: VerifyOpts) {",
        "  const audience = opts?.audience ?? DEFAULT_AUD;",
        "  return jwt.verify(token, SECRET, { audience });",
        "}",
      ],
    },
  ],
} as const;

const MOCK_TABLE = {
  headers: ["Endpoint", "Latency (ms)", "Status"],
  rows: [
    ["/api/sessions", "12", "200"],
    ["/api/sessions/:id", "8", "200"],
    ["/api/sessions/:id/ws", "45", "101"],
    ["/api/sessions/:id/start", "120", "202"],
  ],
} as const;

const MOCK_WEATHER = {
  location: "San Francisco, CA",
  temperature: 62,
  unit: "°F",
  condition: "Partly Cloudy",
  humidity: 72,
  wind: "14 mph W",
  forecast: [
    { day: "Tue", high: 65, low: 54 },
    { day: "Wed", high: 61, low: 52 },
    { day: "Thu", high: 58, low: 50 },
  ],
} as const;

function DiffResult() {
  const [expanded, setExpanded] = useState(false);
  const hunk = MOCK_DIFF.hunks[0];

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/40">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs"
      >
        <span className="font-mono text-amber-400">▸</span>
        <span className="text-zinc-400">📝</span>
        <span className="flex-1 truncate font-mono text-zinc-300">
          Diff: {MOCK_DIFF.filePath}
        </span>
        <span className="text-emerald-400 text-[10px]">+{hunk.newLines.length}</span>
        <span className="text-red-400 text-[10px]">-{hunk.oldLines.length}</span>
        <span className="text-zinc-500">{expanded ? "▾" : "▸"}</span>
      </button>
      {expanded && (
        <div className="border-t border-zinc-800 px-3 py-2">
          <pre className="max-h-72 overflow-y-auto text-xs leading-relaxed">
            {hunk.oldLines.map((l, i) => (
              <div key={`o${i}`} className="text-red-400/80">
                {`- ${l}`}
              </div>
            ))}
            {hunk.newLines.map((l, i) => (
              <div key={`n${i}`} className="text-emerald-400/80">
                {`+ ${l}`}
              </div>
            ))}
          </pre>
        </div>
      )}
    </div>
  );
}

function TableResult() {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 py-2">
      <div className="mb-1.5 flex items-center gap-2 text-xs">
        <span className="text-cyan-400">📊</span>
        <span className="font-mono text-zinc-300">Endpoint Latency Report</span>
      </div>
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-zinc-800 text-zinc-500">
            {MOCK_TABLE.headers.map((h) => (
              <th key={h} className="py-1 pr-4 text-left font-normal">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {MOCK_TABLE.rows.map((row, ri) => (
            <tr key={ri} className="border-b border-zinc-800/50 last:border-0">
              {row.map((cell, ci) => {
                const isStatus = ci === 2;
                const color =
                  isStatus && cell === "200"
                    ? "text-emerald-400"
                    : isStatus && cell === "101"
                      ? "text-cyan-400"
                      : isStatus && cell === "202"
                        ? "text-amber-400"
                        : "text-zinc-300";
                return (
                  <td key={ci} className={`py-1 pr-4 font-mono ${color}`}>
                    {cell}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function WeatherResult() {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 py-2">
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs">
            <span>🌤️</span>
            <span className="font-mono text-zinc-300">{MOCK_WEATHER.location}</span>
          </div>
          <div className="mt-1 text-2xl font-light text-zinc-100">
            {MOCK_WEATHER.temperature}
            {MOCK_WEATHER.unit}
          </div>
          <div className="text-xs text-zinc-400">{MOCK_WEATHER.condition}</div>
        </div>
        <div className="text-right text-[10px] text-zinc-500">
          <div>Humidity: {MOCK_WEATHER.humidity}%</div>
          <div>Wind: {MOCK_WEATHER.wind}</div>
        </div>
      </div>
      <div className="mt-2 flex gap-3 border-t border-zinc-800 pt-2">
        {MOCK_WEATHER.forecast.map((d) => (
          <div key={d.day} className="text-center text-[10px]">
            <div className="text-zinc-500">{d.day}</div>
            <div className="text-zinc-300">
              {d.high}°/<span className="text-zinc-500">{d.low}°</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function MockedToolResult({ variant, className }: MockToolResultProps) {
  const inner =
    variant === "diff" ? (
      <DiffResult />
    ) : variant === "table" ? (
      <TableResult />
    ) : (
      <WeatherResult />
    );

  return <div className={className}>{inner}</div>;
}

export { MOCK_DIFF, MOCK_TABLE, MOCK_WEATHER };
