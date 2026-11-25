// 候选回收操作仅提交后端记录编号。
import { call } from "./app";
import type { ResourceSlot } from "../ipc/generated/ResourceSlot";
export type TrashRecord = {
  id: string;
  sourceName: string;
  slot: ResourceSlot;
  originalPath: string;
  status: string;
  bytes: number;
  removedAt: number;
  wasActive: boolean;
  sharedReferences: number;
  error: string | null;
  canRestore: boolean;
  canRetryCleanup: boolean;
};
export const candidateTrashService = {
  list: (): Promise<TrashRecord[]> => call("candidate_trash_list"),
  restore: (id: string): Promise<void> =>
    call("candidate_trash_restore", { id }),
  retryCleanup: (id: string): Promise<void> =>
    call("candidate_trash_retry_cleanup", { id }),
};
