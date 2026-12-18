import React from "react";
import ReactDOM from "react-dom/client";
import "./tokens.css";
import "./iconMasks.css";
import App from "./App";
import { watchOpenedBy } from "./openedBy";

watchOpenedBy();
ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
