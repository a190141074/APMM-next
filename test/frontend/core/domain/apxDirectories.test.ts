import { describe, expect, it } from "vitest";
import {
  manualDirectoryPolicy,
  planDirectoryRepair,
  selectedDirectoryRepairs,
  shouldConfirmManualDirectory,
} from "../../../../src-ui/core/domain/apxDirectories";

describe("APX 目录指定偏好", () => {
  it("默认询问，选择是长期保留，选择仅一次只保留当前版本", () => {
    expect(shouldConfirmManualDirectory(undefined)).toBe(true);
    expect(manualDirectoryPolicy("ask", "keep")).toBe("keep");
    expect(manualDirectoryPolicy("ask", "once")).toBe("once");
  });

  it("不再提醒默认保留手动目录并跳过确认", () => {
    expect(shouldConfirmManualDirectory("keep")).toBe(false);
    expect(manualDirectoryPolicy("keep", undefined)).toBe("keep");
  });

  it("设置为自动修正时，手动指定目录只保留到当前版本", () => {
    expect(shouldConfirmManualDirectory("repair")).toBe(false);
    expect(manualDirectoryPolicy("repair", undefined)).toBeUndefined();
  });

  it("一键修复会覆盖锁定，并把每个模糊目录交给用户选择", () => {
    expect(
      planDirectoryRepair([
        { which: "locallow", paths: ["new-cache"] },
        { which: "data", paths: ["old-data", "new-data"] },
        { which: "root", paths: [] },
      ]),
    ).toEqual({
      apply: [{ which: "locallow", path: "new-cache" }],
      choices: [{ which: "data", paths: ["old-data", "new-data"] }],
      missing: ["root"],
    });
  });

  it("多个完整安装只选择一次根目录，同步使用同一个安装的 Data", () => {
    expect(
      planDirectoryRepair([
        { which: "root", paths: ["B:/one", "D:/two"] },
        {
          which: "data",
          paths: ["B:/one/吉星派对_Data", "D:/two/吉星派对_Data"],
        },
        { which: "locallow", paths: ["B:/cache"] },
      ]),
    ).toEqual({
      apply: [{ which: "locallow", path: "B:/cache" }],
      choices: [{ which: "root", paths: ["B:/one", "D:/two"] }],
      missing: [],
      linkedData: {
        "B:/one": "B:/one/吉星派对_Data",
        "D:/two": "D:/two/吉星派对_Data",
      },
    });
  });

  it("Windows 的大小写和分隔符差异不会重复要求选择", () => {
    expect(
      planDirectoryRepair([
        { which: "root", paths: ["B:/Game", "b:\\game\\"] },
      ]),
    ).toEqual({
      apply: [{ which: "root", path: "B:/Game" }],
      choices: [],
      missing: [],
    });
  });

  it("实际提交只写所选安装及其 Data，未选择或伪造候选时不写入", () => {
    const plan = planDirectoryRepair([
      { which: "root", paths: ["B:/one", "D:/two"] },
      {
        which: "data",
        paths: ["B:/one/吉星派对_Data", "D:/two/吉星派对_Data"],
      },
    ]);
    expect(selectedDirectoryRepairs(plan, { root: "D:/two" })).toEqual([
      { which: "root", path: "D:/two" },
      { which: "data", path: "D:/two/吉星派对_Data" },
    ]);
    expect(selectedDirectoryRepairs(plan, {})).toBeNull();
    expect(selectedDirectoryRepairs(plan, { root: "E:/other" })).toBeNull();
  });
});
