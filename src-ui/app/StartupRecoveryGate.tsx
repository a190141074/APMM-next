// 在任何工作区 Provider 之前确认数据可读写，故障页只调用专用恢复通道。
import { useEffect, useState, type ReactNode } from "react";
import {
  startupRecoveryService,
  type StartupRecoveryState,
  type RecoveryPreflight,
} from "../core/services/startupRecovery";
export type { StartupRecoveryState } from "../core/services/startupRecovery";
export function StartupRecoveryGate({
  children,
  initialStatus,
}: {
  children: ReactNode;
  initialStatus?: StartupRecoveryState;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [source, setSource] = useState("");
  const [preflight, setPreflight] = useState<RecoveryPreflight>();
  useEffect(() => {
    let closed = false;
    const check = () => {
      void startupRecoveryService
        .status()
        .then((value) => {
          if (!closed) setStatus(value);
        })
        .catch((value) => {
          if (!closed) {
            setStatus({
              ready: false,
              dataRoot: "",
              issues: [String(value)],
              indexState: "unavailable",
              checkedAt: 0,
            });
          }
        });
    };
    if (!initialStatus) check();
    const timer = setInterval(check, 2500);
    return () => {
      closed = true;
      clearInterval(timer);
    };
  }, [initialStatus]);
  async function action(run: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await run();
    } catch (value) {
      setError(String(value));
    } finally {
      setBusy(false);
    }
  }
  if (status?.ready) return <>{children}</>;
  if (!status)
    return (
      <section className="settings-card" role="status">
        正在检查启动数据…
      </section>
    );
  return (
    <main
      style={{ maxWidth: 800, margin: "48px auto", padding: 24 }}
      aria-label="启动恢复"
    >
      <section className="settings-card" role="alert">
        <h1>启动数据需要核对</h1>
        <p>资源库和后台同步已暂停。原始索引、恢复来源与备份材料会保留。</p>
        {status.dataRoot && (
          <p>
            数据位置：<code>{status.dataRoot}</code>
          </p>
        )}
        <ul>
          {status.issues.map((issue, index) => (
            <li key={index}>{issue}</li>
          ))}
        </ul>
        <div className="action-row">
          <button
            className="button primary"
            disabled={busy}
            onClick={() =>
              action(async () => {
                setStatus(await startupRecoveryService.retry());
              })
            }
          >
            重试启动预检
          </button>
          <button
            className="button"
            disabled={busy}
            onClick={() => action(() => startupRecoveryService.reveal("data"))}
          >
            打开数据位置
          </button>
          <button
            className="button"
            disabled={busy}
            onClick={() => action(() => startupRecoveryService.reveal("logs"))}
          >
            打开诊断日志
          </button>
          <button
            className="button"
            disabled={busy}
            onClick={() => action(() => startupRecoveryService.close())}
          >
            退出应用
          </button>
        </div>
      </section>
      <section className="settings-card" aria-label="恢复来源只读预检">
        <h2>恢复来源只读预检</h2>
        <p>
          选择另一份 data
          后核对格式、候选引用、摘要、目录边界与可用空间。预检不会覆盖当前数据或清理来源与安全点。
        </p>
        <label>
          来源目录{" "}
          <input
            value={source}
            disabled={busy}
            onChange={(event) => {
              setSource(event.target.value);
              setPreflight(undefined);
            }}
          />
        </label>
        <div className="action-row">
          <button
            className="button"
            disabled={busy}
            onClick={() =>
              action(async () => {
                const path = await startupRecoveryService.chooseSource();
                if (path) {
                  setSource(path);
                  setPreflight(undefined);
                }
              })
            }
          >
            选择来源目录
          </button>
          <button
            className="button"
            disabled={busy || !source.trim()}
            onClick={() =>
              action(async () => {
                setPreflight(await startupRecoveryService.preflight(source));
              })
            }
          >
            执行只读预检
          </button>
        </div>
        {preflight && (
          <div role="status">
            <p>
              {preflight.ready ? "预检通过" : "预检未通过"}：{preflight.files}{" "}
              个载荷，{preflight.bytes.toLocaleString()} 字节；计划空间{" "}
              {preflight.requiredBytes.toLocaleString()} 字节，可用{" "}
              {preflight.availableBytes.toLocaleString()} 字节。
            </p>
            <ul>
              {preflight.checks.map((check, index) => (
                <li key={index}>
                  {check.ok ? "通过" : "待处理"}：{check.label} — {check.detail}
                </li>
              ))}
            </ul>
            <p>本页仅提供检查结果；来源与既有恢复安全点均未改变。</p>
          </div>
        )}
      </section>
      {busy && <p role="status">正在核对，请稍候…</p>}
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
