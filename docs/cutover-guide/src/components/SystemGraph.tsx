import { useState } from "react";
import ReactFlow, {
  Background,
  Controls,
  MiniMap,
  Handle,
  Position,
  type Node,
  type Edge,
  type NodeProps,
} from "reactflow";
import { FileChip } from "./ui";

type NodeData = {
  t: string;
  s?: string;
  kind: string;
  file?: string;
  blurb?: string;
};

function RFNode({ data }: NodeProps<NodeData>) {
  return (
    <div className={`rfnode ${data.kind}`}>
      <Handle type="target" position={Position.Left} style={{ opacity: 0 }} />
      <div className="t">{data.t}</div>
      {data.s && <div className="s">{data.s}</div>}
      <Handle type="source" position={Position.Right} style={{ opacity: 0 }} />
    </div>
  );
}
const nodeTypes = { rf: RFNode };

const N = (
  id: string,
  x: number,
  y: number,
  data: NodeData,
): Node<NodeData> => ({ id, type: "rf", position: { x, y }, data });

const nodes: Node<NodeData>[] = [
  N("browser", 0, 210, {
    t: "Browser",
    s: "your site / chat",
    kind: "client",
    file: "packages/chat",
    blurb:
      "Your front-end. It never calls the agent directly — it opens ONE WebSocket to the session and sends/receives JSON frames over it.",
  }),
  N("queue", 250, 210, {
    t: "FIFO queue",
    s: "messages table",
    kind: "do",
    file: "src/do/session-do.ts",
    blurb:
      "Inside the Durable Object. Every prompt becomes a row; processMessageQueue() is the single dispatcher, so one session processes one message at a time.",
  }),
  N("root", 250, 70, {
    t: "Composition root",
    s: "buildControllerRuntime()",
    kind: "core",
    file: "src/lib/controller/create-controller.ts",
    blurb:
      "The one place that names concrete adapters. It assembles the controller with today's fakes; swapping a real adapter is a one-line change here.",
  }),
  N("controller", 480, 210, {
    t: "DoAgentController",
    s: "the core",
    kind: "core",
    file: "src/lib/controller/controller-impl.ts",
    blurb:
      "Provider-, agent-, and sink-agnostic. It drives the run loop talking ONLY to the three port interfaces below — it has no idea whether they're fake or real.",
  }),
  N("pProv", 720, 70, {
    t: "SandboxProvider",
    s: "port (interface)",
    kind: "port",
    file: "src/lib/sandbox/provider.ts",
    blurb: "Interface for acquiring a place to run: create / snapshot / restore / stop / destroy.",
  }),
  N("pAgent", 720, 210, {
    t: "CodingAgent",
    s: "port (interface)",
    kind: "port",
    file: "src/lib/agent/coding-agent.ts",
    blurb: "Interface for driving any coding agent: startSession, then prompt() streams AgentEvents.",
  }),
  N("pSink", 720, 350, {
    t: "EventSink",
    s: "port (interface)",
    kind: "port",
    file: "src/lib/controller/event-sink.ts",
    blurb: "Interface the controller writes every event to: append() + resumeFrom().",
  }),
  N("aProv", 960, 70, {
    t: "FakeProvider",
    s: "today's adapter",
    kind: "fake",
    file: "src/lib/sandbox/fake-provider.ts",
    blurb: "In-memory stand-in for a sandbox. Zero infra — lets the whole loop run with nothing deployed.",
  }),
  N("aAgent", 960, 210, {
    t: "EchoCodingAgent",
    s: "today's adapter",
    kind: "fake",
    file: "src/lib/agent/echo-coding-agent.ts",
    blurb: "No-LLM agent: streams the prompt back one word at a time, then completes. Proves the pipe end-to-end.",
  }),
  N("aSink", 960, 350, {
    t: "DoEventBroadcaster",
    s: "today's adapter",
    kind: "fake",
    file: "src/lib/controller/do-broadcast-sink.ts",
    blurb: "Maps each AgentEvent to a wire frame, persists it, and broadcasts it to the browser over the WebSocket.",
  }),
  N("rProv", 1200, 70, {
    t: "LocalProvider",
    s: "S5 — built (not yet default)",
    kind: "real",
    file: "src/lib/sandbox/local-provider.ts",
    blurb: "The first real sandbox adapter (filesystem/in-memory). Passes the SAME contract + fault tests as the fake; FakeProvider is still the controller-mode default. Modal/Daytona come later (S5-cloud).",
  }),
  N("rAgent", 1200, 210, {
    t: "OpenCodeAgent",
    s: "S6 — swap later",
    kind: "real",
    file: "src/lib/agent/opencode-agent.ts",
    blurb: "The real coding-agent adapter (OpenCode over the bridge). Same interface, swapped in at the composition root.",
  }),
  N("rSink", 1200, 350, {
    t: "SqlEventSink",
    s: "S2 — done (wired)",
    kind: "real",
    file: "src/lib/controller/sqlite-event-sink.ts",
    blurb: "Durable event sink with a monotonic (runId, seq). Wired now via CompositeDurableSink alongside DoEventBroadcaster — the first fake → real swap, done.",
  }),
];

const E = (
  id: string,
  source: string,
  target: string,
  label?: string,
  opts: Partial<Edge> = {},
): Edge => ({
  id,
  source,
  target,
  label,
  animated: opts.animated ?? false,
  style: { stroke: "#8a7d76", strokeWidth: 1.5, ...(opts.style || {}) },
  labelStyle: { fontSize: 11, fill: "#5b504b", fontFamily: "ui-monospace, monospace" },
  labelBgStyle: { fill: "#f7f3ee" },
  ...opts,
});

const edges: Edge[] = [
  E("e1", "browser", "queue", "WebSocket", { animated: true, style: { stroke: "#335f86", strokeWidth: 2 } }),
  E("e2", "queue", "controller", "prompt"),
  E("e3", "root", "controller", "builds", { style: { stroke: "#9a3b2e", strokeWidth: 1.5, strokeDasharray: "5 4" } }),
  E("e4", "controller", "pProv", "uses"),
  E("e5", "controller", "pAgent", "uses"),
  E("e6", "controller", "pSink", "uses"),
  E("e7", "pProv", "aProv", "= fake"),
  E("e8", "pAgent", "aAgent", "= fake"),
  E("e9", "pSink", "aSink", "= fake"),
  E("e10", "aProv", "rProv", "swap", { style: { stroke: "#b6a99c", strokeWidth: 1.2, strokeDasharray: "3 4" } }),
  E("e11", "aAgent", "rAgent", "swap", { style: { stroke: "#b6a99c", strokeWidth: 1.2, strokeDasharray: "3 4" } }),
  E("e12", "aSink", "rSink", "swap", { style: { stroke: "#b6a99c", strokeWidth: 1.2, strokeDasharray: "3 4" } }),
  E("eback", "aSink", "browser", "broadcast events", { animated: true, style: { stroke: "#3f7d4f", strokeWidth: 2 } }),
];

export function SystemGraph() {
  const [sel, setSel] = useState<NodeData | null>(nodes[3].data);
  return (
    <>
      <div className="graphwrap">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={{ padding: 0.15 }}
          minZoom={0.3}
          proOptions={{ hideAttribution: true }}
          onNodeClick={(_, n) => setSel(n.data as NodeData)}
        >
          <Background color="#e6ddd2" gap={20} />
          <Controls showInteractive={false} />
          <MiniMap pannable zoomable nodeColor={() => "#d8ccbe"} />
        </ReactFlow>
      </div>
      <div className="graphlegend">
        <span><span className="sw" style={{ background: "#e0e9f2", borderColor: "#335f86" }} />Browser</span>
        <span><span className="sw" style={{ background: "#f6ead0", borderColor: "#b07a1e" }} />Inside the Durable Object</span>
        <span><span className="sw" style={{ background: "#fff", borderColor: "#9a3b2e" }} />Core (provider-neutral)</span>
        <span><span className="sw" style={{ background: "#f7f3ee", borderColor: "#8a7d76", borderStyle: "dashed" }} />Port (interface)</span>
        <span><span className="sw" style={{ background: "#e3efe4", borderColor: "#3f7d4f" }} />Fake adapter (today)</span>
        <span><span className="sw" style={{ background: "#f7f3ee", borderColor: "#8a7d76", borderStyle: "dotted" }} />Real adapter (later)</span>
      </div>
      {sel && (
        <div className="detailpanel">
          <h3>{sel.t} <span className="muted" style={{ fontSize: 13, fontWeight: 400 }}>· {sel.s}</span></h3>
          <p>{sel.blurb}</p>
          {sel.file && <FileChip>{sel.file}</FileChip>}
        </div>
      )}
      <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
        Drag any node. Scroll to zoom. Click a node to see what it is and where it lives.
      </p>
    </>
  );
}
