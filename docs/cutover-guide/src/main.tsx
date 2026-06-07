import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter, Routes, Route } from "react-router-dom";
import "reactflow/dist/style.css";
import "./styles.css";
import App from "./App";
import Overview from "./pages/Overview";
import Architecture from "./pages/Architecture";
import DataFlow from "./pages/DataFlow";
import FunctionalDI from "./pages/FunctionalDI";
import Roadmap from "./pages/Roadmap";
import SprintDetail from "./pages/SprintDetail";
import CodeMap from "./pages/CodeMap";
import Logging from "./pages/Logging";
import { TracesIndex, TraceDetail } from "./pages/Traces";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <HashRouter>
      <Routes>
        <Route path="/" element={<App />}>
          <Route index element={<Overview />} />
          <Route path="architecture" element={<Architecture />} />
          <Route path="data-flow" element={<DataFlow />} />
          <Route path="functional-di" element={<FunctionalDI />} />
          <Route path="roadmap" element={<Roadmap />} />
          <Route path="roadmap/:sprint" element={<SprintDetail />} />
          <Route path="code-map" element={<CodeMap />} />
          <Route path="logging" element={<Logging />} />
          <Route path="traces" element={<TracesIndex />} />
          <Route path="traces/:scenario" element={<TraceDetail />} />
        </Route>
      </Routes>
    </HashRouter>
  </React.StrictMode>,
);
