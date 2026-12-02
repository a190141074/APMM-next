// 工作区就绪后领取一次更新回执。任务视图负责已读，关闭小窗后仍可回查结果。
import { useEffect, useRef, useState } from "react";
import { IPC } from "../core/ipc/commands";
import { appService } from "../core/services/app";
import { errorText } from "../core/domain/resources";
import {
  readUpdateFeedback,
  recordUpdateFeedback,
  updateFeedbackFromReceipt,
  type UpdateFeedback,
} from "../core/domain/updateFeedback";

export function useUpdateFeedback(
  dataDir: string | undefined,
  visible: boolean,
) {
  const key =
    appService.native && dataDir
      ? "apmm.update-feedback:" + dataDir.replaceAll("\\", "/").toLowerCase()
      : "";
  const [journal, setJournal] = useState<{
    key: string;
    entries: UpdateFeedback[];
  }>({ key: "", entries: [] });
  const request = useRef<{ key: string; promise: Promise<unknown> }>();
  useEffect(() => {
    if (!key) return;
    let disposed = false;
    setJournal({ key, entries: readUpdateFeedback(key) });
    if (request.current?.key !== key)
      request.current = {
        key,
        promise: appService.command(IPC.update_startup_status),
      };
    const record = (value: unknown) => {
      const receipt = updateFeedbackFromReceipt(value);
      if (disposed || !receipt) return;
      setJournal((current) => {
        if (current.key !== key) return current;
        const entries = recordUpdateFeedback(current.entries, receipt);
        return entries === current.entries ? current : { key, entries };
      });
    };
    void request.current.promise.then(record, (error) =>
      record({
        status: "read-error",
        message: errorText(error) || "无法读取更新启动回执。",
      }),
    );
    return () => {
      disposed = true;
    };
  }, [key]);

  useEffect(() => {
    if (!key || journal.key !== key || !journal.entries.length) return;
    if (visible && journal.entries.some((entry) => !entry.read)) {
      setJournal((current) =>
        current === journal
          ? {
              key,
              entries: current.entries.map((entry) => ({
                ...entry,
                read: true,
              })),
            }
          : current,
      );
      return;
    }
    try {
      localStorage.setItem(key, JSON.stringify(journal.entries));
    } catch {
      /* 存储不可用时，当前窗口仍保留记录。 */
    }
  }, [journal, key, visible]);
  return journal.key === key ? journal.entries : [];
}
