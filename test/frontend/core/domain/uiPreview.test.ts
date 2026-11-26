import { describe, expect, it } from "vitest";
import { buildUiPreviewSessionPayload, canOpenUiPreview, parseUiPreviewHello, parseUiPreviewMessage } from "../../../../src-ui/core/domain/uiPreview";

describe("UI preview iframe boundary", () => {
  it("opens only for a valid installed plugin entrypoint", () => {
    const entrypoint = "http://apmm-preview.localhost/0123456789abcdef0123456789abcdef/viewer/index.html";
    expect(canOpenUiPreview({ installed: true, valid: true, entrypoint })).toBe(true);
    expect(canOpenUiPreview({ installed: true, valid: false, entrypoint })).toBe(false);
    expect(canOpenUiPreview({ installed: true, valid: true, entrypoint: "https://example.invalid/viewer.html" })).toBe(false);
    expect(canOpenUiPreview({ installed: false, valid: true, entrypoint })).toBe(false);
    expect(canOpenUiPreview({ installed: true, valid: true, entrypoint: entrypoint.replace("http:", "https:") })).toBe(false);
  });

  it("accepts only messages from the narrow versioned preview contract", () => {
    const message = { protocol: "apmm.ui-preview", version: 1, nonce: "session-key", type: "navigate", page: "Hero" };
    expect(parseUiPreviewMessage(message, "session-key")).toEqual({ type: "navigate", page: "Hero" });
    expect(parseUiPreviewHello({ ...message, nonce: "0123456789abcdef", type: "ready" })).toBe("0123456789abcdef");
    expect(parseUiPreviewMessage({ ...message, type: "load-page", requestId: "request-1" }, "session-key")).toEqual({ type: "load-page", requestId: "request-1", page: "Hero", viewState: undefined });
    expect(parseUiPreviewMessage({ ...message, nonce: "other" }, "session-key")).toBeNull();
    expect(parseUiPreviewMessage({ ...message, type: "invoke" }, "session-key")).toBeNull();
    expect(parseUiPreviewMessage({ ...message, page: "../../secret" }, "session-key")).toBeNull();
  });

  it("removes local paths before a snapshot crosses into the iframe", () => {
    const result = buildUiPreviewSessionPayload("http://apmm-preview.localhost/0123456789abcdef0123456789abcdef/viewer/index.html", {
      basePath: "B:/acceptance/private/mod-preview",
      session: {
        id: "1234567890abcdef1234",
        scene: { resources: { card: { path: "assets/abcdef.png" } } },
        overrides: {
          card: { path: "B:/acceptance/private/Mods/card.png", hash: "a".repeat(64), sha256: "b".repeat(64), width: 10, height: 12, application_slot: "slot" },
          crop: { path: "B:/acceptance/private/Mods/card.png", hash: "a".repeat(64), sha256: "c".repeat(64), width: 8, height: 9, application_slot: "other-slot" },
        },
        observations: [{ canonical: "slot", files: ["B:/acceptance/private/Mods/card.png"] }],
        inventory: [],
        snapshot: { files: ["B:/acceptance/private/Mods/card.png"] },
      },
    });
    expect(JSON.stringify(result)).not.toContain("B:/acceptance/private");
    expect(result.session.overrides.card.path).toBe("session-assets/" + "b".repeat(64) + ".png");
    expect(result.session.overrides.crop.path).toBe("session-assets/" + "c".repeat(64) + ".png");
    expect(result.assetMap[result.session.overrides.card.path]).toBe(
      "http://apmm-preview.localhost/0123456789abcdef0123456789abcdef/mod-session/1234567890abcdef1234/" + "b".repeat(64),
    );
  });

  it("preserves a fully transparent override instead of inheriting original alpha bounds", () => {
    const result = buildUiPreviewSessionPayload("http://apmm-preview.localhost/0123456789abcdef0123456789abcdef/viewer/index.html", {
      session: {
        id: "1234567890abcdef1234",
        scene: { resources: { card: { path: "assets/abcdef.png", alpha_bounds: [0, 0, 10, 12] } } },
        overrides: { card: { hash: "a".repeat(64), sha256: "b".repeat(64), width: 10, height: 12, application_slot: "slot", alpha_bounds: null } },
      },
    });
    const resolved = { ...result.session.scene.resources.card, ...result.session.overrides.card };
    expect(resolved.alpha_bounds).toBeNull();
    expect(result.session.scene.resources.card.alpha_bounds).toEqual([0, 0, 10, 12]);
  });

  it("preserves the derived override alpha bounds when they differ from the original image", () => {
    const bounds = [2, 3, 8, 10];
    const result = buildUiPreviewSessionPayload("http://apmm-preview.localhost/0123456789abcdef0123456789abcdef/viewer/index.html", {
      session: {
        id: "1234567890abcdef1234",
        scene: { resources: { card: { path: "assets/abcdef.png", alpha_bounds: [0, 0, 10, 12] } } },
        overrides: { card: { hash: "a".repeat(64), sha256: "b".repeat(64), width: 10, height: 12, application_slot: "slot", alpha_bounds: bounds } },
      },
    });
    const resolved = { ...result.session.scene.resources.card, ...result.session.overrides.card };
    expect(resolved.alpha_bounds).toEqual([2, 3, 8, 10]);
    bounds[0] = 0;
    expect(resolved.alpha_bounds).toEqual([2, 3, 8, 10]);
  });
});
