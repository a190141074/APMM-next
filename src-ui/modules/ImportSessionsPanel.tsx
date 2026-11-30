// 待处理会话独立于任务历史，重新打开时由后端核对来源、目录身份和分析版本。
import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useActions } from "../hooks/useApp";
import { importSessions } from "../core/services/importSessions";
import { SessionImportDialog } from "./SessionImportDialog";
import { Modal } from "../shared/Ui";
export function ImportSessionsPanel() {
  const { api, act, busy, notice, setNotice } = useActions();
  const client = useQueryClient();
  const sessions = useQuery({
    queryKey: ["import-sessions"],
    queryFn: importSessions.list,
  });
  const [opened, setOpened] = useState("");
  const [discard, setDiscard] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const selected = sessions.data?.sessions.find(
    (session) => session.id === discard,
  );
  return (
    <div className="update-notes">
      <h3 ref={heading} tabIndex={-1}>
        可继续的导入会话 · {sessions.data?.sessions.length || 0}
      </h3>
      {!api.native && (
        <p className="muted">
          浏览器预览：会话和任务仅保存在当前页面内存，刷新后清空；不会写入文件、游戏目录或生成真实导入包。
        </p>
      )}
      {sessions.error && <p role="alert">{String(sessions.error)}</p>}
      {sessions.data?.errors.map((error) => (
        <p role="alert" key={error}>
          {error}；记录已保留，可在存储总览定位。
        </p>
      ))}
      {sessions.isSuccess && !sessions.data.sessions.length && (
        <p>没有未完成会话。</p>
      )}
      {(sessions.data?.sessions || []).map((session) => (
        <div className="directory-row" key={session.id}>
          <div>
            <strong>
              {new Date(session.createdAt * 1000).toLocaleString()} ·{" "}
              {session.state === "committing"
                ? "执行中或等待核对"
                : session.state === "interrupted"
                  ? "待继续"
                  : "待审查"}
            </strong>
            <p>
              {session.completed} / {session.total} 项已完成
            </p>
          </div>
          <button className="button" onClick={() => setOpened(session.id)}>
            继续审查
          </button>
          <button
            className="text-button"
            onClick={() => {
              setNotice("");
              setDiscard(session.id);
            }}
          >
            结束会话
          </button>
        </div>
      ))}
      {opened && (
        <SessionImportDialog
          resumeSessionId={opened}
          onClose={() => {
            setOpened("");
            void sessions.refetch();
          }}
        />
      )}
      {discard && (
        <Modal
          open
          title="结束导入会话"
          closeDisabled={busy}
          onClose={() => setDiscard("")}
          initialFocus={() => cancelButton.current}
          returnFocus={() => heading.current}
        >
          <div className="wizard-body">
            {selected && (
              <p>
                {new Date(selected.createdAt * 1000).toLocaleString()} · 已完成{" "}
                {selected.completed} / {selected.total} 项
              </p>
            )}
            <p>
              结束后不再继续尚未完成的条目。已导入的候选会保留，受管载荷仍受存储保护。
            </p>
            {(!selected || sessions.isError || notice) && (
              <p className="danger" role="alert">
                {sessions.isError
                  ? String(sessions.error)
                  : !selected
                    ? "该会话已结束或移除。"
                    : notice}
              </p>
            )}
            <div className="action-row">
              <button
                ref={cancelButton}
                className="button"
                disabled={busy}
                onClick={() => setDiscard("")}
              >
                取消
              </button>
              <button
                className="button primary"
                disabled={busy || !selected || sessions.isError}
                onClick={() =>
                  void act(
                    async () => {
                      setNotice("");
                      await importSessions.discard(discard);
                      await client.invalidateQueries({
                        queryKey: ["import-sessions"],
                      });
                      setDiscard("");
                    },
                    "",
                    { refresh: false },
                  )
                }
              >
                确认结束会话
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
