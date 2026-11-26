// 显示分类可以来自官方对象引用，候选管理仍必须使用原部位所属的存储库。
import { describe, expect, it } from "vitest";
import { storageCategory, slotOfResource } from "../../../../src-ui/core/domain/resources";
import type { ResourceRecord } from "../../../../src-ui/core/ipc/generated/ResourceRecord";

describe("资源显示分类与存储库", () => {
  it("作为怪物展示的角色立绘仍管理原角色库候选", () => {
    for (const section of ["card2", "thin_card"]) {
      const row = { category: "monsters", section, entityId: "1061" } as ResourceRecord;
      expect(storageCategory(row)).toBe("heroes");
    }
  });
  it("怪物部位继续使用怪物库", () => {
    const row = { category: "monsters", section: "monster_card" } as ResourceRecord;
    expect(storageCategory(row)).toBe("monsters");
  });
  it("候选重新归类和预设使用部位的完整注册分类", () => {
    const borrowed = { category: "monsters", section: "card2", entityId: "1061" } as ResourceRecord;
    expect(slotOfResource(borrowed).category).toBe("heroes");
    const land = { category: "lands", section: "land", entityId: "101" } as ResourceRecord;
    expect(slotOfResource(land).category).toBe("lands");
  });
  it("装扮显示入口不改变旧名片与地块存储", () => {
    for (const section of ["account_background", "land", "platform", "cursor", "temporary"]) {
      const row = { category: "cosmetics", section } as ResourceRecord;
      expect(storageCategory(row)).toBe("heroes");
    }
  });
});
