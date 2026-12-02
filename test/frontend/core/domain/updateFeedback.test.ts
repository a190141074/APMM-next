import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readUpdateFeedback,
  recordUpdateFeedback,
  updateFeedbackFromReceipt,
} from "../../../../src-ui/core/domain/updateFeedback";

afterEach(() => vi.unstubAllGlobals());

describe("一次性软件更新回执", () => {
  it("无回执时不生成记录，保留真实消息和版本，舍弃事务文件清单", () => {
    for (const raw of [null, {}, "error", { version: "1.0" }])
      expect(updateFeedbackFromReceipt(raw)).toBeNull();
    const receipt = updateFeedbackFromReceipt({
      status: "rolled-back",
      version: "1.2",
      message: "新版本启动超时",
      files: ["机内路径"],
    });
    expect(receipt).toMatchObject({
      status: "rolled-back",
      version: "1.2",
      message: "新版本启动超时",
      read: false,
    });
    expect(JSON.stringify(receipt)).not.toContain("机内路径");
  });
  it("同一启动回执或读取错误重复到达时保留已读，真实的新事务独立计数", () => {
    const first = {
      id: "job-1",
      status: "complete",
      version: "1.2",
      message: "工作区已就绪",
    };
    const restored = [{ ...updateFeedbackFromReceipt(first)!, read: true }];
    expect(
      recordUpdateFeedback(restored, updateFeedbackFromReceipt(first)!),
    ).toBe(restored);
    const next = updateFeedbackFromReceipt({ ...first, id: "job-2" })!;
    expect(recordUpdateFeedback(restored, next)).toEqual([next, ...restored]);
    const error = updateFeedbackFromReceipt({
      status: "read-error",
      message: "旧工作目录不存在",
    })!;
    expect(recordUpdateFeedback([{ ...error, read: true }], error)).toEqual([
      { ...error, read: true },
    ]);
  });
  it("按工作区读取历史，损坏数据和禁用存储时仍能呈现空历史", () => {
    const item = updateFeedbackFromReceipt({
      id: "x",
      status: "complete",
      message: "完成",
    });
    vi.stubGlobal("localStorage", {
      getItem: (key: string) =>
        key === "current" ? JSON.stringify([item, { read: true }]) : "[",
    });
    expect(readUpdateFeedback("current")).toEqual([item]);
    expect(readUpdateFeedback("other")).toEqual([]);
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw Error("unavailable");
      },
    });
    expect(readUpdateFeedback("current")).toEqual([]);
  });
});
