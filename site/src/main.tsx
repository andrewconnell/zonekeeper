import "@fontsource/sora/latin-400.css";
import "@fontsource/sora/latin-500.css";
import "@fontsource/sora/latin-600.css";
import "@fontsource/sora/latin-700.css";
import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import content from "virtual:site-content";
import { App } from "./App";
import "./index.css";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

const app = (
  <StrictMode>
    <App content={content} />
  </StrictMode>
);

// The build prerenders the page into #root, and React attaches to it.
// The dev server sends an empty #root, so React renders from scratch.
if (root.firstElementChild) hydrateRoot(root, app);
else createRoot(root).render(app);
