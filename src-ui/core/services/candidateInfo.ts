// 候选信息编辑只传元数据与固定候选身份；不通过此接口改动 PNG 或槽位。
import { appService } from "./app";
import { IPC } from "../ipc/commands";
import type { CandidateInfo } from "../ipc/generated/CandidateInfo";
import type { CandidateInfoSaveResult } from "../ipc/generated/CandidateInfoSaveResult";

export type CandidateInfoIdentity = { heroId: string; sectionKey: string; canonical: string; hash: string };
export const candidateInfoService = {
  save: (args: CandidateInfoIdentity, base: CandidateInfo, info: CandidateInfo) =>
    appService.command<CandidateInfoSaveResult>(IPC.candidate_info_set, { args, base, info }),
};
