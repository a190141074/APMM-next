import { describe, expect, it } from "vitest";
import { normalizedCandidateInfo } from "../../../../src-ui/core/domain/candidateInfo";
import { mockCandidateInfo } from "../../../../src-ui/core/ipc/mockCandidateInfo";
import { createCandidateInfoSession } from "../../../../src-ui/core/domain/candidateInfoEdit";

function info(author = "初始作者", note = "初始备注") {
  const value = normalizedCandidateInfo();
  value.provenance.author = author;
  value.note = note;
  return value;
}

describe("候选元数据编辑会话", () => {
  it("打开时复制基线和数组，保存提交打开基线并采用后端非冲突合并", async () => {
    const initial = info();
    initial.provenance.authorUrls = ["https://example.test/author"];
    let request: unknown;
    const saved = info("新作者");
    saved.provenance.artist = "导入补充画师";
    const session = createCandidateInfoSession(initial, async (base, draft) => {
      request = { base, draft };
      return { saved: true, info: saved, proposed: saved, conflicts: [] };
    });
    initial.provenance.authorUrls.push("https://example.test/later");
    session.setDraft(info("新作者"));
    expect(await session.save()).toBe(true);
    expect((request as any).base.provenance.author).toBe("初始作者");
    expect((request as any).base.provenance.authorUrls).toEqual(["https://example.test/author"]);
    expect((request as any).draft.provenance.author).toBe("新作者");
    expect(session.read().draft.provenance.artist).toBe("导入补充画师");
    expect(session.read().base).toEqual(saved);
  });

  it("冲突保存拒绝后逐字段选边，保留草稿并绑定当前值重新提交", async () => {
    const current = info("其他窗口作者", "其他窗口备注");
    current.provenance.artist = "导入画师";
    const draft = info("我的作者", "我的备注");
    const proposed = structuredClone(draft);
    proposed.provenance.artist = "导入画师";
    let calls = 0;
    let retried: unknown;
    const session = createCandidateInfoSession(info(), async (base, value) => {
      calls++;
      if (calls === 1) return { saved: false, info: current, proposed, conflicts: [
        { field: "author", current: ["其他窗口作者"], proposed: ["我的作者"] },
        { field: "note", current: ["其他窗口备注"], proposed: ["我的备注"] },
      ] };
      retried = { base, value };
      return { saved: true, info: value, proposed: value, conflicts: [] };
    });
    session.setDraft(draft);
    expect(await session.save()).toBe(false);
    expect(session.read().draft.provenance.author).toBe("我的作者");
    expect(session.read().draft.provenance.artist).toBe("导入画师");
    expect(await session.save()).toBe(false);
    expect(calls).toBe(1);
    session.choose("author", "current");
    session.choose("note", "proposed");
    expect(await session.save()).toBe(true);
    expect((retried as any).base).toEqual(current);
    expect((retried as any).value.provenance.author).toBe("其他窗口作者");
    expect((retried as any).value.note).toBe("我的备注");
  });

  it("保存失败保留基线和草稿供重试", async () => {
    const session = createCandidateInfoSession(info(), async () => { throw new Error("索引保存失败"); });
    session.setDraft(info("待保存作者"));
    expect(await session.save()).toBe(false);
    expect(session.read().draft.provenance.author).toBe("待保存作者");
    expect(session.read().base.provenance.author).toBe("初始作者");
    expect(session.read().error).toContain("索引保存失败");
    expect(session.read().busy).toBe(false);
  });

  it("在途请求不双提交，正在保存时不能改写已提交草稿", async () => {
    let finish!: (value: any) => void;
    let calls = 0;
    const session = createCandidateInfoSession(info(), () => { calls++; return new Promise((resolve) => { finish = resolve; }); });
    const first = session.save();
    session.setDraft(info("在途修改"));
    expect(await session.save()).toBe(false);
    expect(calls).toBe(1);
    expect(session.read().draft.provenance.author).toBe("初始作者");
    finish({ saved: true, info: info(), proposed: info(), conflicts: [] });
    expect(await first).toBe(true);
  });
  it("作品树和当前子包归属共同选边，说明图与本机备注保持独立", async () => {
    const publication = (id: string) => ({ title: "作品", description: "简介", readme: "说明", parts: [{ id, title: id, description: "", parentId: "" }], images: [{ name: "封面.png", sha256: "a".repeat(64), bytes: 99 }] });
    const initial = info();
    initial.provenance.publication = publication("base"); initial.provenance.partId = "base";
    const current = structuredClone(initial); current.provenance.publication = publication("live"); current.provenance.partId = "live";
    const draft = structuredClone(initial); draft.provenance.publication = publication("draft"); draft.provenance.partId = "draft"; draft.note = "本机说明不分享";
    const session = createCandidateInfoSession(initial, async (base, value) => mockCandidateInfo(base, current, value));
    initial.provenance.publication.readme = "外部原对象变化";
    expect(session.read().base.provenance.publication?.readme).toBe("说明");
    session.setDraft(draft);
    expect(await session.save()).toBe(false);
    expect(session.read().conflicts.map(conflict => conflict.field)).toEqual(["publication"]);
    session.choose("publication", "current");
    expect(session.read().draft.provenance.partId).toBe("live");
    expect(session.read().draft.provenance.publication?.parts[0].id).toBe("live");
    expect(session.read().draft.note).toBe("本机说明不分享");
    expect(await session.save()).toBe(true);
    expect(session.read().draft.provenance.publication?.images[0].sha256).toBe("a".repeat(64));
  });

});
