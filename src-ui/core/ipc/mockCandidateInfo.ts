// 浏览器内存夹具模拟相同的逐字段冲突结果，不写入原生库或文件。
import type { CandidateInfo } from "./generated/CandidateInfo";
import type { CandidateInfoField } from "./generated/CandidateInfoField";
import type { CandidateInfoSaveResult } from "./generated/CandidateInfoSaveResult";
import { normalizedCandidateInfo } from "../domain/candidateInfo";

const fields: CandidateInfoField[] = ["author", "authorUrls", "artist", "artistUrls", "sourceUrl", "version", "note", "publication"];
function normalized(info: CandidateInfo): CandidateInfo {
  const value = structuredClone(normalizedCandidateInfo(info));
  return { ...value, provenance: { ...value.provenance,
    authorUrls: value.provenance.authorUrls.map((v) => v.trim()).filter(Boolean),
    artistUrls: value.provenance.artistUrls.map((v) => v.trim()).filter(Boolean),
    sourceUrl: value.provenance.sourceUrl.trim(),
  } };
}
function values(info: CandidateInfo, field: CandidateInfoField): string[] {
  if (field === "publication") return [JSON.stringify([info.provenance.publication, info.provenance.partId])];
  const value = field === "note" ? info.note : info.provenance[field];
  return Array.isArray(value) ? [...value] : [value];
}
function set(info: CandidateInfo, field: CandidateInfoField, value: string[]) {
  if (field === "note") info.note = value[0] || "";
  else if (field === "publication") {
    const [publication, partId] = JSON.parse(value[0] || '[null,""]');
    info.provenance.publication = publication; info.provenance.partId = partId;
  }
  else if (field === "authorUrls" || field === "artistUrls") info.provenance[field] = [...value];
  else info.provenance[field] = value[0] || "";
}

export function mockCandidateInfo(base: CandidateInfo, current: CandidateInfo, draft: CandidateInfo): CandidateInfoSaveResult {
  base = normalized(base); current = normalized(current); draft = normalized(draft);
  const proposed = normalized(current);
  const conflicts: CandidateInfoSaveResult["conflicts"] = [];
  for (const field of fields) {
    const before = values(base, field), live = values(current, field), edited = values(draft, field);
    if (JSON.stringify(edited) === JSON.stringify(before) || JSON.stringify(edited) === JSON.stringify(live)) continue;
    set(proposed, field, edited);
    if (JSON.stringify(live) !== JSON.stringify(before)) conflicts.push({ field, current: live, proposed: edited });
  }
  return { saved: !conflicts.length, info: conflicts.length ? current : proposed, proposed, conflicts };
}
