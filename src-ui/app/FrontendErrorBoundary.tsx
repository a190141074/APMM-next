// 边界只恢复界面；后台任务仍由后端管理，不在重试或卸载时发送取消命令。
import { Component, type ReactNode, type ErrorInfo } from "react";
import { IPC } from "../core/ipc/commands";
import { appService } from "../core/services/app";
import { reportFrontendError } from "../core/services/diagnostics";

type Props = { children: ReactNode; context?: string };
type State = { failed: boolean; actionError?: string };

/** 隔离渲染异常，提供诊断、局部重试和正常关闭窗口入口。 */
export class FrontendErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(_error: unknown): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    reportFrontendError(
      this.props.context || "react.render",
      error,
      info.componentStack || undefined,
    );
  }

  private async action(kind: "logs" | "exit") {
    try {
      if (kind === "logs") await appService.command(IPC.logs_reveal);
      else await appService.window("close");
    } catch (error) {
      reportFrontendError("react.recovery." + kind, error);
      this.setState({
        actionError:
          kind === "logs"
            ? "无法打开诊断日志，请稍后重试。"
            : "无法退出应用，请使用窗口关闭按钮。",
      });
    }
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section className="settings-card" role="alert" aria-label="界面恢复">
        <h2>当前界面遇到错误</h2>
        <p>诊断记录位于应用数据目录的 logs 文件夹。可打开日志后重试界面。</p>
        <p>重试界面不会取消后台任务；退出应用前请留意仍在执行的操作。</p>
        <div className="action-row">
          <button className="button" onClick={() => this.action("logs")}>
            打开诊断日志
          </button>
          <button
            className="button primary"
            onClick={() =>
              this.setState({ failed: false, actionError: undefined })
            }
          >
            重试界面
          </button>
          <button className="button" onClick={() => this.action("exit")}>
            退出应用
          </button>
        </div>
        {this.state.actionError && (
          <p role="status">{this.state.actionError}</p>
        )}
      </section>
    );
  }
}
