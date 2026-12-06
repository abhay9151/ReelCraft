import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import "./index.css";
import "./app.css";
import { Toaster } from "sonner";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <div className="grain-overlay" aria-hidden="true" />
      <App />
      <Toaster theme="dark" position="top-right" closeButton richColors />
    </ErrorBoundary>
  </React.StrictMode>
);
