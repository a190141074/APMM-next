// 持久会话只传来源与决定，密码只在解密请求内存中使用。
import { appService, call } from "./app";
import { IPC } from "../ipc/commands";
import type { ImportSession } from "../ipc/generated/ImportSession";
import type { ImportSessionResume } from "../ipc/generated/ImportSessionResume";
import type { ImportDecision } from "../ipc/generated/ImportDecision";
import type { ImportSessionListing } from "../ipc/generated/ImportSessionListing";
import type { ImportTarget } from "../domain/packages";
export type ResumableImportSession = ImportSession &
  Partial<ImportSessionResume>;
export const importSessions = {
  list: () => call<ImportSessionListing>(IPC.import_sessions_list),
  resume: (id: string) =>
    call<ResumableImportSession>(IPC.import_session_resume, { id }),
  unlock: (session: ImportSession, passwords: Record<string, string>) =>
    call<ImportSession>(IPC.import_session_unlock, {
      args: { id: session.id, revision: session.revision, passwords },
    }),
  create: (
    queueId: string | null,
    paths: string[],
    target?: ImportTarget,
    dropMode = false,
  ) =>
    call<ImportSession>(IPC.import_session_create, {
      args: { queueId, paths, target: target ?? null, dropMode },
    }),
  review: (
    session: ImportSession,
    decisions: ImportDecision[],
    apply: boolean,
    accept: boolean,
  ) =>
    call<ImportSession>(IPC.import_session_review, {
      args: {
        id: session.id,
        revision: session.revision,
        decisions,
        apply,
        accept,
      },
    }),
  discard: (id: string) => call<void>(IPC.import_session_discard, { id }),
  commit: (session: ImportSession) =>
    appService.task("import-session", "导入已审查资源", {
      id: session.id,
      revision: session.revision,
    }),
};
