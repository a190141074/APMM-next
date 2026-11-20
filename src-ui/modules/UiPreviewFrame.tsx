import { useEffect, useLayoutEffect, useRef } from "react";
import {
  parseUiPreviewHello,
  parseUiPreviewMessage,
  UI_PREVIEW_PROTOCOL,
  UI_PREVIEW_PROTOCOL_VERSION,
  type UiPreviewFrameMessage,
} from "../core/domain/uiPreview";

export interface UiPreviewFrameData {
  mode: "player" | "mod";
  page: string;
  session?: Record<string, unknown>;
  assetMap?: Record<string, string>;
  viewState?: Record<string, unknown>;
}

export interface UiPreviewPageSession {
  session: Record<string, unknown>;
  assetMap?: Record<string, string>;
}

/** 只向通过签名入口加载的隔离查看器发送只读场景数据。 */
export function UiPreviewFrame({
  entrypoint,
  data,
  onMessage,
  onLoadPage,
}: {
  entrypoint: string;
  data: UiPreviewFrameData;
  onMessage: (message: UiPreviewFrameMessage) => void;
  onLoadPage?: (page: string, viewState?: Record<string, unknown>) => Promise<UiPreviewPageSession>;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const nonce = useRef<string | null>(null);
  const latestData = useRef(data);
  const lastSent = useRef<UiPreviewFrameData | null>(null);
  const loadPage = useRef(onLoadPage);
  const messageHandler = useRef(onMessage);
  latestData.current = data;
  loadPage.current = onLoadPage;
  messageHandler.current = onMessage;

  useLayoutEffect(() => {
    nonce.current = null;
    lastSent.current = null;
    const receive = (event: MessageEvent) => {
      if (!frame.current?.contentWindow || event.source !== frame.current.contentWindow) return;
      if (!nonce.current) {
        const accepted = parseUiPreviewHello(event.data);
        if (!accepted) return;
        nonce.current = accepted;
        frame.current.contentWindow.postMessage({
          protocol: UI_PREVIEW_PROTOCOL,
          version: UI_PREVIEW_PROTOCOL_VERSION,
          nonce: accepted,
          type: "init",
          ...latestData.current,
        }, "*");
        lastSent.current = latestData.current;
        return;
      }
      const parsed = parseUiPreviewMessage(event.data, nonce.current);
      if (!parsed) return;
      if (parsed.type === "ready") return;
      if (parsed.type === "load-page") {
        const target = frame.current.contentWindow;
        const accepted = nonce.current;
        if (!loadPage.current) return;
        void loadPage.current(parsed.page, parsed.viewState).then((payload) => {
          if (nonce.current !== accepted || frame.current?.contentWindow !== target) return;
          target.postMessage({
            protocol: UI_PREVIEW_PROTOCOL,
            version: UI_PREVIEW_PROTOCOL_VERSION,
            nonce: accepted,
            type: "page-session",
            requestId: parsed.requestId,
            page: parsed.page,
            session: payload.session,
            assetMap: payload.assetMap ?? {},
          }, "*");
        }).catch((error) => {
          if (nonce.current !== accepted || frame.current?.contentWindow !== target) return;
          target.postMessage({
            protocol: UI_PREVIEW_PROTOCOL,
            version: UI_PREVIEW_PROTOCOL_VERSION,
            nonce: accepted,
            type: "page-session",
            requestId: parsed.requestId,
            page: parsed.page,
            error: String(error).slice(0, 1000),
          }, "*");
        });
      }
      messageHandler.current(parsed);
    };
    window.addEventListener("message", receive);
    return () => {
      window.removeEventListener("message", receive);
      nonce.current = null;
    };
  }, [entrypoint]);

  useEffect(() => {
    const accepted = nonce.current;
    if (!accepted || lastSent.current === data) return;
    frame.current?.contentWindow?.postMessage({
      protocol: UI_PREVIEW_PROTOCOL,
      version: UI_PREVIEW_PROTOCOL_VERSION,
      nonce: accepted,
      type: "update",
      ...data,
    }, "*");
    lastSent.current = data;
  }, [data]);

  return (
    <iframe
      ref={frame}
      className="ui-preview-frame"
      src={entrypoint}
      title={data.mode === "player" ? "游戏界面布局预览" : "Mod 效果预览"}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      loading="eager"
    />
  );
}
