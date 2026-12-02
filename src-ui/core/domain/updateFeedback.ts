// 启动回执由原生端一次性领取；界面仅保留可回查的结果字段及该工作区的已读状态。
export type UpdateFeedback = {
  id: string;
  status: string;
  version: string;
  message: string;
  read: boolean;
};

const historyLimit = 20;
const field = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

export function updateFeedbackFromReceipt(
  value: unknown,
): UpdateFeedback | null {
  if (!value || typeof value !== "object") return null;
  const receipt = value as Record<string, unknown>;
  const status = field(receipt.status),
    version = field(receipt.version),
    message = field(receipt.message);
  if (!status && !message) return null;
  const id = JSON.stringify([field(receipt.id), status, version, message]);
  return { id, status, version, message, read: false };
}

export function recordUpdateFeedback(
  history: UpdateFeedback[],
  entry: UpdateFeedback,
) {
  if (history.some((item) => item.id === entry.id)) return history;
  return [entry, ...history].slice(0, historyLimit);
}

export function readUpdateFeedback(key: string): UpdateFeedback[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) || "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (entry): entry is UpdateFeedback =>
          entry &&
          typeof entry.id === "string" &&
          typeof entry.status === "string" &&
          typeof entry.version === "string" &&
          typeof entry.message === "string" &&
          typeof entry.read === "boolean",
      )
      .slice(0, historyLimit);
  } catch {
    return [];
  }
}

export function updateFeedbackLabel(status: string) {
  switch (status) {
    case "complete":
      return { title: "软件更新已完成", tone: "success" };
    case "rolled-back":
      return { title: "更新已回滚", tone: "warning" };
    case "recovery-required":
      return { title: "更新需要恢复", tone: "danger" };
    case "launch-failed":
      return { title: "更新后的启动未确认", tone: "warning" };
    case "installer-failed":
    case "failed-before-apply":
      return { title: "软件更新失败", tone: "danger" };
    case "read-error":
      return { title: "更新状态读取失败", tone: "danger" };
    default:
      return { title: "软件更新结果", tone: "" };
  }
}
