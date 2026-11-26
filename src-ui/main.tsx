// 修改日期：2026-11-27。恢复壳先于业务 Provider 挂载。
import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "./app/App";
import { AppearanceProvider } from "./hooks/useAppearance";
import { FrontendErrorBoundary } from "./app/FrontendErrorBoundary";
import { StartupRecoveryGate } from "./app/StartupRecoveryGate";
import { installGlobalErrorHandlers } from "./core/services/diagnostics";
import "./style.css";
import "./workspace.css";
import "./compact-workspace.css";
import "./interface.css";
import "./management-ui.css";
import "./appearance.css";
import "./theme-editor.css";
import "./settings.css";
import "./workshop.css";
import "./overview.css";
import "./resource-list.css";
import "./resource-drop.css";
import "./scrollbars.css";
const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
const releaseErrorHandlers = installGlobalErrorHandlers(window);
window.addEventListener("pagehide", releaseErrorHandlers, { once: true });
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    releaseErrorHandlers();
    window.removeEventListener("pagehide", releaseErrorHandlers);
  });
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <FrontendErrorBoundary>
      <StartupRecoveryGate>
        <QueryClientProvider client={client}>
          <AppearanceProvider>
            <App />
          </AppearanceProvider>
        </QueryClientProvider>
      </StartupRecoveryGate>
    </FrontendErrorBoundary>
  </React.StrictMode>,
);
