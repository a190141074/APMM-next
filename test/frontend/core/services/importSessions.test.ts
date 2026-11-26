import { beforeEach, expect, it, vi } from "vitest";
const backend = vi.hoisted(() => ({ call: vi.fn(), task: vi.fn() }));
vi.mock("../../../../src-ui/core/services/app", () => ({
  call: backend.call,
  appService: { task: backend.task },
}));
import { importSessions } from "../../../../src-ui/core/services/importSessions";
import type { ImportSession } from "../../../../src-ui/core/ipc/generated/ImportSession";
beforeEach(() => {
  vi.clearAllMocks();
  backend.call.mockResolvedValue({});
});
it("创建只交来源和队列身份，持久服务没有密码参数", async () => {
  await importSessions.create("queue", ["B:/source/a.png"]);
  expect(backend.call).toHaveBeenLastCalledWith("import_session_create", {
    args: {
      queueId: "queue",
      paths: ["B:/source/a.png"],
      target: null,
      dropMode: false,
    },
  });
});
it("确认绑定会话当前分析版本，后台提交只持有会话身份和版本", async () => {
  const session = { id: "session", revision: 7 } as ImportSession;
  const decisions = [
    { id: "item", selected: true, target: { temporary: true } },
  ];
  await importSessions.review(session, decisions, false, true);
  expect(backend.call).toHaveBeenLastCalledWith("import_session_review", {
    args: { id: "session", revision: 7, decisions, apply: false, accept: true },
  });
  await importSessions.commit(session);
  expect(backend.task).toHaveBeenLastCalledWith(
    "import-session",
    "导入已审查资源",
    { id: "session", revision: 7 },
  );
});
it("重新打开和结束只使用固定会话身份", async () => {
  await importSessions.resume("session");
  expect(backend.call).toHaveBeenLastCalledWith("import_session_resume", {
    id: "session",
  });
  await importSessions.discard("session");
  expect(backend.call).toHaveBeenLastCalledWith("import_session_discard", {
    id: "session",
  });
});
it("重启解锁绑定当前会话版本，密码只交给即时校验命令", async () => {
  const session = { id: "session", revision: 9 } as ImportSession;
  const passwords = { "B:/source/a.apmod": "session-only-secret" };
  await importSessions.unlock(session, passwords);
  expect(backend.call).toHaveBeenLastCalledWith("import_session_unlock", {
    args: { id: "session", revision: 9, passwords },
  });
  expect(backend.task).not.toHaveBeenCalled();
});
