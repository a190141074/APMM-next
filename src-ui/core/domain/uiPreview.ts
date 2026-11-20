export interface UiPreviewStatus {
  installed: boolean;
  valid: boolean;
  version?: string | null;
  bytes?: number;
  pages?: number;
  message?: string;
  entrypoint?: string | null;
}

export type UiPreviewSource =
  | { kind: "original" }
  | { kind: "applied" }
  | { kind: "candidate"; canonical: string; hash: string };

export interface UiPreviewCandidate { canonical: string; hash: string; name: string }

export type UiPreviewFrameMessage =
  | { type: "ready" }
  | { type: "navigate"; page: UiPreviewPage; viewState?: Record<string, unknown> }
  | { type: "load-page"; requestId: string; page: UiPreviewPage; viewState?: Record<string, unknown> }
  | { type: "state"; page: UiPreviewPage; mode?: string; state?: Record<string, unknown> }
  | { type: "error"; message: string };

export const UI_PREVIEW_PAGES = ["Home", "Hero", "Fashion", "NewGameLibrary", "AccountInfo"] as const;
export type UiPreviewPage = (typeof UI_PREVIEW_PAGES)[number];
export const UI_PREVIEW_PROTOCOL = "apmm.ui-preview";
export const UI_PREVIEW_PROTOCOL_VERSION = 1;
const INSTALL_ID = /^[a-f0-9]{32}$/;
const SESSION_ID = /^[a-f0-9]{20,64}$/;
const CONTENT_HASH = /^[a-f0-9]{64}$/;
const ENTRYPOINT = /^(?:http:\/\/apmm-preview\.localhost|apmm-preview:\/\/localhost)\/([a-f0-9]{32})\/viewer\/index\.html$/;

export function canOpenUiPreview(status: UiPreviewStatus | null | undefined) {
  const match = status?.entrypoint?.match(ENTRYPOINT);
  return !!status?.installed && !!status.valid && !!match && INSTALL_ID.test(match[1]);
}

export function uiPreviewInstallId(status: UiPreviewStatus | null | undefined) {
  return status?.entrypoint?.match(ENTRYPOINT)?.[1] ?? null;
}

function isPage(value: unknown): value is UiPreviewPage {
  return typeof value === "string" && (UI_PREVIEW_PAGES as readonly string[]).includes(value);
}

export function parseUiPreviewHello(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const message = value as Record<string, unknown>;
  return message.protocol === UI_PREVIEW_PROTOCOL &&
    message.version === UI_PREVIEW_PROTOCOL_VERSION &&
    message.type === "ready" &&
    typeof message.nonce === "string" &&
    /^[a-zA-Z0-9_-]{16,96}$/.test(message.nonce)
    ? message.nonce
    : null;
}

export function parseUiPreviewMessage(value: unknown, nonce: string): UiPreviewFrameMessage | null {
  if (!value || typeof value !== "object") return null;
  const message = value as Record<string, unknown>;
  if (
    message.protocol !== UI_PREVIEW_PROTOCOL ||
    message.version !== UI_PREVIEW_PROTOCOL_VERSION ||
    message.nonce !== nonce
  ) return null;
  if (message.type === "ready") return { type: "ready" };
  if (message.type === "load-page" && typeof message.requestId === "string" && /^[a-zA-Z0-9_-]{1,96}$/.test(message.requestId) && isPage(message.page)) {
    return { type: "load-page", requestId: message.requestId, page: message.page, ...(safeViewState(message.viewState) ? { viewState: message.viewState as Record<string, unknown> } : {}) };
  }
  if (message.type === "navigate" && isPage(message.page)) {
    return {
      type: "navigate",
      page: message.page,
      ...(safeViewState(message.viewState)
        ? { viewState: message.viewState as Record<string, unknown> }
        : {}),
    };
  }
  if (message.type === "state" && isPage(message.page)) {
    return {
      type: "state",
      page: message.page,
      ...(typeof message.mode === "string" ? { mode: message.mode.slice(0, 32) } : {}),
      ...(safeViewState(message.state) ? { state: message.state as Record<string, unknown> } : {}),
    };
  }
  if (message.type === "error" && typeof message.message === "string") {
    return { type: "error", message: message.message.slice(0, 1000) };
  }
  return null;
}

function safeViewState(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  try {
    const json = JSON.stringify(value);
    return json.length <= 16_384 && !json.includes("\\u0000");
  } catch {
    return false;
  }
}

export interface UiPreviewSessionPayload {
  session: Record<string, any>;
  assetMap: Record<string, string>;
}

/** 移除快照中的宿主路径，并把临时候选映射到受会话约束的本地图片路由。 */
export function buildUiPreviewSessionPayload(entrypoint: string, document: unknown): UiPreviewSessionPayload {
  if (!ENTRYPOINT.test(entrypoint) || !document || typeof document !== "object") throw new Error("UI 预览安装或会话标识无效。");
  const loaded = document as { session?: Record<string, any> };
  const original = loaded.session;
  if (!original || typeof original !== "object" || !SESSION_ID.test(String(original.id ?? "")) || !original.scene || typeof original.scene !== "object") throw new Error("Mod 预览会话格式无效。");

  const session = structuredClone(original) as Record<string, any>;
  const assetMap: Record<string, string> = {};
  const overrides: Record<string, Record<string, unknown>> = {};
  for (const [key, value] of Object.entries(original.overrides ?? {})) {
    if (!value || typeof value !== "object") continue;
    const override = value as Record<string, unknown>;
    const hash = typeof override.hash === "string" ? override.hash : "";
    const digest = typeof override.sha256 === "string" ? override.sha256 : "";
    if (!CONTENT_HASH.test(hash) || !CONTENT_HASH.test(digest)) continue;
    const logicalPath = "session-assets/" + digest + ".png";
    const bounds = override.alpha_bounds;
    const validBounds = Array.isArray(bounds) && bounds.length === 4 &&
      bounds.every((coordinate) => Number.isInteger(coordinate) && coordinate >= 0) &&
      typeof override.width === "number" && typeof override.height === "number" &&
      bounds[0] < bounds[2] && bounds[1] < bounds[3] &&
      bounds[2] <= override.width && bounds[3] <= override.height;
    overrides[key] = {
      path: logicalPath,
      width: override.width,
      height: override.height,
      application_slot: override.application_slot,
      hash,
      sha256: digest,
      ...(bounds === null ? { alpha_bounds: null } : validBounds ? { alpha_bounds: [...bounds] } : {}),
      ...(typeof override.name === "string" ? { name: override.name } : {}),
      ...(typeof override.source === "string" ? { source: override.source } : {}),
    };
    assetMap[logicalPath] = new URL("../mod-session/" + original.id + "/" + digest, entrypoint).href;
  }
  session.overrides = overrides;
  for (const field of ["observations", "inventory"]) {
    if (Array.isArray(original[field])) {
      session[field] = original[field].map((row: Record<string, unknown>) => {
        const { files: _files, path: _path, ...safe } = row;
        return safe;
      });
    }
  }
  if (original.snapshot && typeof original.snapshot === "object") {
    const { files: _files, path: _path, ...snapshot } = original.snapshot;
    session.snapshot = snapshot;
  }
  return { session, assetMap };
}
