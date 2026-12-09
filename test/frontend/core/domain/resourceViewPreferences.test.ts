// 修改日期：2026-12-08。验证布局与排列迁移为全局偏好后，分类之间不会重新覆盖。
import { describe, expect, it } from "vitest";
import { initializeResourceViewPreferences, readResourceLayout, readResourceListOrder } from "../../../../src-ui/core/domain/resourcePresentation";

function storage(values: Record<string, string>) {
  return { getItem: (key: string) => values[key] ?? null, setItem: (key: string, value: string) => { values[key] = value; } };
}

describe("统一资源浏览偏好", () => {
  it("首次从当前板块迁移，之后分类、装扮和详情共用全局值", () => {
    const s = storage({ "apmm.resource-layout.heroes": "compact", "apmm.resource-list-order.heroes": "part", "apmm.resource-layout.cards": "grid" });
    initializeResourceViewPreferences(s, "heroes");
    initializeResourceViewPreferences(s, "cards");
    for (const route of ["heroes", "cards", "monsters", "cosmetics:avatars"]) {
      expect(readResourceLayout(s, route)).toBe("list");
      expect(readResourceListOrder(s, route)).toBe("part");
    }
  });
  it("已有全局选择优先，切换页面不再使用各自旧布局", () => {
    const s = storage({ "apmm.resource-layout-global": "grid", "apmm.resource-list-order-global": "part", "apmm.resource-layout.heroes": "list" });
    initializeResourceViewPreferences(s, "heroes");
    expect(readResourceLayout(s, "heroes")).toBe("grid");
    expect(readResourceListOrder(s, "heroes")).toBe("part");
  });
  it("空设置以统一分组和皮肤顺序开始，无效全局值可从旧设置恢复", () => {
    const empty = storage({});
    initializeResourceViewPreferences(empty, "heroes");
    expect(readResourceLayout(empty, "cards")).toBe("grid");
    const legacy = storage({ "apmm.resource-layout-global": "invalid", "apmm.resource-layout.heroes": "list" });
    initializeResourceViewPreferences(legacy, "heroes");
    expect(readResourceLayout(legacy, "monsters")).toBe("list");
  });
});
