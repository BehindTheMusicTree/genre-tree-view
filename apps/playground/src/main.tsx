import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@behindthemusictree/genre-tree-view/styles.css";
import { App } from "./App";
import { AncestryExample } from "./AncestryExample";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {new URLSearchParams(window.location.search).has("ancestry") ? <AncestryExample /> : <App />}
  </StrictMode>,
);
