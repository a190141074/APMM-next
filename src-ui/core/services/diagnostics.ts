// 所有前端异常共用此入口；日志通道故障必须在这里终止，不能再次上报。
import { IPC } from "../ipc/commands";
import { redactDiagnosticText, safeDiagnostic } from "../domain/diagnostics";
import { appService } from "./app";

let pending = 0;

/** 上报有界脱敏记录；不抛出、不重试，并限制故障风暴中的在途请求。 */
export function reportFrontendError(
  context: string,
  value: unknown,
  detail?: string,
): void {
  if (!appService.native || pending >= 8) return;
  pending++;
  try {
    const request = appService.command(IPC.log_client_error, {
      operation: redactDiagnosticText(context).slice(0, 256),
      message: safeDiagnostic(value),
      stack: detail ? redactDiagnosticText(detail) : null,
    });
    void Promise.resolve(request)
      .catch(() => {})
      .finally(() => {
        pending--;
      });
  } catch {
    pending--;
  }
}

/** 注册全局异常监听；由调用者在页面退出或热更新时释放。 */
export function installGlobalErrorHandlers(target: Window): () => void {
  const error = (event: ErrorEvent) =>
    reportFrontendError(
      "window.error",
      event.error ?? event.message,
      (event.filename || "") +
        ":" +
        (event.lineno || 0) +
        ":" +
        (event.colno || 0),
    );
  const rejection = (event: PromiseRejectionEvent) =>
    reportFrontendError("window.unhandledrejection", event.reason);
  target.addEventListener("error", error);
  target.addEventListener("unhandledrejection", rejection);
  return () => {
    target.removeEventListener("error", error);
    target.removeEventListener("unhandledrejection", rejection);
  };
}
