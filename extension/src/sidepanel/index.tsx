import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BUILD_MODE } from "../shared/config";
import { App } from "./App";
import { watchForNewBuilds } from "./devReload";
import "./styles.css";

// Entry of the side panel page. (Named index.tsx: main.tsx would clash with Main.tsx on Windows and macOS.)
if (BUILD_MODE === "development" || BUILD_MODE === "office") watchForNewBuilds();
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
