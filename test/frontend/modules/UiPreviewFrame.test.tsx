// 执行真实消息处理器；用最小 hook 宿主控制挂载与卸载，不引入新的 DOM 依赖。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const lifecycle = vi.hoisted(() => ({ refs: [] as Array<{ current: any }>, cursor: 0, layouts: [] as Array<() => () => void> }));
vi.mock("react", async (load) => ({
  ...(await load<typeof import("react")>()),
  useRef: (initial: unknown) => { const index = lifecycle.cursor++; return lifecycle.refs[index] ||= { current: initial }; },
  useLayoutEffect: (setup: () => () => void) => { lifecycle.layouts.push(setup); },
  useEffect: () => {},
}));
import { UiPreviewFrame } from "../../../src-ui/modules/UiPreviewFrame";

describe("插件预览回调生命周期", () => {
  let target: EventTarget;
  let sent: any[];
  let frameWindow: { postMessage: (value: unknown) => void };
  beforeEach(() => {
    lifecycle.refs = []; lifecycle.cursor = 0; lifecycle.layouts = [];
    target = new EventTarget(); sent = [];
    frameWindow = { postMessage: (value) => sent.push(value) };
    vi.stubGlobal("window", target);
  });
  afterEach(() => vi.unstubAllGlobals());
  function mount(onLoadPage: (page: string) => Promise<any>, entrypoint = "version-a") {
    lifecycle.cursor = 0; lifecycle.layouts = [];
    const received: unknown[] = [];
    UiPreviewFrame({ entrypoint, data: { mode: "player", page: "Hero" }, onMessage: (value) => received.push(value), onLoadPage });
    lifecycle.refs[0].current = { contentWindow: frameWindow };
    return { release: lifecycle.layouts[0](), received };
  }
  function message(type: string, nonce: string, extra: object = {}, source: unknown = frameWindow) {
    target.dispatchEvent(Object.assign(new Event("message"), { source, data: { protocol: "apmm.ui-preview", version: 1, nonce, type, ...extra } }));
  }
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  it("卸载后迟到成功或失败均不回传，也不保留消息订阅", async () => {
    for (const reject of [false, true]) {
      let finish!: (value: any) => void;
      const pending = new Promise((resolve, fail) => { finish = reject ? fail : resolve; });
      const { release, received } = mount(() => pending);
      message("ready", "0123456789abcdef");
      message("load-page", "0123456789abcdef", { page: "Hero", requestId: "old" });
      const before = sent.length;
      release();
      message("navigate", "0123456789abcdef", { page: "Card" });
      finish(reject ? new Error("late") : { session: { id: "late" } });
      await flush();
      expect(sent.length).toBe(before);
      expect(received).toEqual([{ type: "load-page", page: "Hero", requestId: "old", viewState: undefined }]);
    }
  });

  it("同一个 WindowProxy 切换 nonce 后拒绝旧回调和旧消息", async () => {
    let finish!: (value: any) => void;
    const first = mount(() => new Promise((resolve) => { finish = resolve; }));
    message("ready", "0123456789abcdef");
    message("load-page", "0123456789abcdef", { page: "Hero", requestId: "old" });
    first.release();
    const next = mount(async () => ({ session: { id: "new" } }), "version-b");
    message("ready", "fedcba9876543210");
    finish({ session: { id: "old" } });
    message("navigate", "0123456789abcdef", { page: "Hero" });
    message("navigate", "fedcba9876543210", { page: "Hero" }, {});
    message("load-page", "fedcba9876543210", { page: "Home", requestId: "new" });
    await flush();
    expect(sent.filter((value) => value.type === "page-session")).toEqual([expect.objectContaining({ nonce: "fedcba9876543210", requestId: "new", session: { id: "new" } })]);
    expect(next.received).toHaveLength(1);
    next.release();
  });
});
