import {
  Children,
  isValidElement,
  type ButtonHTMLAttributes,
  type ComponentProps,
  type MouseEvent,
  type ReactElement,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ResourceRecord } from "../../../src-ui/core/ipc/generated/ResourceRecord";
import { resourceSelection } from "../../../src-ui/core/domain/resourceSelection";
import { ResourceSelectionBar } from "../../../src-ui/modules/ResourceSelectionBar";

const row = (key: string, hashes: string[], category = "heroes") =>
  ({
    key,
    category,
    entityId: key,
    section: "card",
    canonical: key,
    files: hashes.map((hash) => ({
      hash,
      sourceName: hash + ".png",
      path: hash + ".png",
    })),
  }) as ResourceRecord;
const first = row("first", ["a", "b"]);
const second = row("second", ["c"]);
const groups = [{ key: "pair", resources: [first, second] }];
const scope = (selected = new Set(["pair", "hidden"]), pending = {}) =>
  resourceSelection(groups, selected, pending);

function setup(
  selection = scope(),
  overrides: Partial<ComponentProps<typeof ResourceSelectionBar>> = {},
) {
  const onRestore = vi.fn();
  const onExport = vi.fn();
  const onClear = vi.fn();
  const props = {
    selection,
    wholeGroups: true,
    onRestore,
    onExport,
    onClear,
    ...overrides,
  };
  const tree = ResourceSelectionBar(props);
  const html = renderToStaticMarkup(tree);
  const buttons = Children.toArray(tree?.props.children).filter(
    (child): child is ReactElement<ButtonHTMLAttributes<HTMLButtonElement>> =>
      isValidElement(child) && child.type === "button",
  );
  const click = (index: number) =>
    buttons[index].props.onClick?.({} as MouseEvent<HTMLButtonElement>);
  return { html, buttons, click, onRestore, onExport, onClear, tree };
}

describe("资源选择操作条", () => {
  it("清晰区分组、资源和文件数量，明确隐藏项及整组操作范围", () => {
    const selection = scope();
    const result = setup(selection);
    expect(result.html).toContain("当前结果已选 1 / 1 个资源组");
    expect(result.html).toContain("2 个资源 · 3 个 Mod 文件");
    expect(result.html).toContain("筛选隐藏的已选资源组 1 个，不参与本次操作");
    expect(result.html).toContain("操作包含所选组的全部部位");
    expect(result.html).toContain("还原所选（2 个资源）");
    expect(result.html).toContain("导出所选 Mod（3 个文件）");
    expect(result.buttons[0].props.disabled).toBe(false);
    expect(result.buttons[1].props.disabled).toBe(false);
    result.click(0);
    result.click(1);
    expect(result.onRestore.mock.calls[0][0]).toBe(selection.restoreItems);
    expect(result.onExport.mock.calls[0][0]).toBe(selection.exportItems);
    result.click(2);
    expect(result.onClear).toHaveBeenCalledOnce();
    expect(result.html).toContain("取消全部选择");
  });

  it("空筛选保留隐藏选择提示，两个操作均禁用且不会提交空任务", () => {
    const selection = resourceSelection([], new Set(["hidden"]), {});
    const result = setup(selection);
    expect(result.html).toContain("当前结果已选 0 / 0 个资源组");
    expect(result.html).toContain("筛选隐藏的已选资源组 1 个，不参与本次操作");
    expect(result.html).toContain("还原所选（0 个资源）");
    expect(result.html).toContain("导出所选 Mod（0 个文件）");
    expect(result.buttons[0].props.disabled).toBe(true);
    expect(result.buttons[1].props.disabled).toBe(true);
    result.click(0);
    result.click(1);
    expect(result.onRestore).not.toHaveBeenCalled();
    expect(result.onExport).not.toHaveBeenCalled();
    expect(result.buttons[2].props.disabled).toBeUndefined();
  });

  it("待处理组显示动效与跳过原因，按钮数目与空任务资格一致", () => {
    const result = setup(scope(new Set(["pair"]), { first: null }));
    expect(result.html).toContain("1 个资源组处理中，本次跳过整组");
    expect(result.html).toContain("resource-pending-spinner");
    expect(result.buttons[0].props["aria-busy"]).toBe(true);
    expect(result.buttons[0].props.disabled).toBe(true);
    expect(result.buttons[1].props.disabled).toBe(true);
  });

  it("混合待处理和可用组时只提交按钮所列的可用资源及文件", () => {
    const ready = row("ready", ["ready1"]);
    const selection = resourceSelection(
      [...groups, { key: "ready", resources: [ready] }],
      new Set(["pair", "ready"]),
      { first: null },
    );
    const result = setup(selection);
    expect(result.html).toContain("还原所选（1 个资源）");
    expect(result.html).toContain("导出所选 Mod（1 个文件）");
    expect(result.buttons[0].props.disabled).toBe(false);
    result.click(0);
    result.click(1);
    expect(result.onRestore).toHaveBeenCalledWith([
      { entityId: "ready", section: "card", canonical: "ready", hash: null },
    ]);
    expect(
      result.onExport.mock.calls[0][0].map(
        (item: { hash: string }) => item.hash,
      ),
    ).toEqual(["ready1"]);
  });

  it("临时资源还原禁用，导出计数和参数仍只包含实际 Mod 文件", () => {
    const temporary = row("temporary", ["t1", "t2"], "temporary");
    const selection = resourceSelection(
      [{ key: "temp", resources: [temporary] }],
      new Set(["temp"]),
      {},
    );
    const result = setup(selection);
    expect(result.html).toContain("1 个临时资源不能还原，可导出已有 Mod");
    expect(result.buttons[0].props.disabled).toBe(true);
    expect(result.buttons[1].props.disabled).toBe(false);
    expect(result.html).toContain("导出所选 Mod（2 个文件）");
    result.click(0);
    result.click(1);
    expect(result.onRestore).not.toHaveBeenCalled();
    expect(result.onExport).toHaveBeenCalledWith(selection.exportItems);
  });

  it("没有 Mod 的普通资源仍可还原，导出禁用；列表说明只包含筛选匹配资源", () => {
    const empty = row("empty", []);
    const selection = resourceSelection(
      [{ key: "empty", resources: [empty] }],
      new Set(["empty"]),
      {},
    );
    const result = setup(selection, { wholeGroups: false });
    expect(result.html).toContain("操作仅包含当前筛选匹配的资源");
    expect(result.buttons[0].props.disabled).toBe(false);
    expect(result.buttons[1].props.disabled).toBe(true);
  });

  it("没有任何选择时不显示操作条", () => {
    expect(setup(scope(new Set())).tree).toBeNull();
  });
});
