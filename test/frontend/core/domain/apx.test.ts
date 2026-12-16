// Steam 双渠道只在两份检查结果明确时比较版本，并使用共用安装收据识别当前补丁。
import { describe, expect, it } from "vitest";
import {
  compareApxVersions,
  compareSteamApxChannels,
} from "../../../../src-ui/core/domain/apx";

describe("Steam APX 双渠道版本比较", () => {
  it("按数值比较版本并支持超长版本段", () => {
    expect(compareApxVersions("1.10.0", "1.9.9")).toBe(1);
    expect(compareApxVersions("v1.2", "1.2.0")).toBe(0);
    expect(compareApxVersions("1.x", "1.2")).toBeNull();
    expect(compareApxVersions("1.999999999999999999999999999", "2.0")).toBe(-1);
  });

  it("提示更新的渠道与版本，但保留当前测试版安装来源", () => {
    const comparison = compareSteamApxChannels([
      {
        status: {
          platform: "CN_STEAM",
          platformLabel: "Steam 国服",
          remoteVersion: "2.0.0",
          updateCheckCompleted: true,
        },
      },
      {
        status: {
          platform: "CN_STEAM_TEST",
          platformLabel: "Steam 国服测试版",
          localPluginVersion: "1.8.0",
          localPluginPlatform: "CN_STEAM_TEST",
          remoteVersion: "2.1.0",
          updateCheckCompleted: true,
        },
      },
    ]);

    expect(comparison).toMatchObject({
      installed: true,
      installedVersion: "1.8.0",
      installedPlatform: "CN_STEAM_TEST",
      latestVersion: "2.1.0",
      latestPlatform: "CN_STEAM_TEST",
      needsUpdate: true,
      unresolved: false,
    });
  });

  it("只在另一渠道明确未发布时使用已发布渠道版本", () => {
    expect(
      compareSteamApxChannels([
        {
          status: {
            platform: "CN_STEAM",
            localPluginVersion: "1.0.0",
            remoteVersion: "2.0.0",
            updateCheckCompleted: true,
          },
        },
        {
          status: {
            platform: "CN_STEAM_TEST",
            updateCheckCompleted: true,
            updateNotPublished: true,
          },
        },
      ]),
    ).toMatchObject({
      latestVersion: "2.0.0",
      latestPlatform: "CN_STEAM",
      needsUpdate: true,
      unresolved: false,
    });
  });

  it("相同最高版本优先沿用当前渠道，且未安装时仍能比较已发布版本", () => {
    const channels = [
      {
        status: {
          platform: "CN_STEAM",
          remoteVersion: "2.1.0",
          updateCheckCompleted: true,
        },
      },
      {
        status: {
          platform: "CN_STEAM_TEST",
          remoteVersion: "2.1.0",
          updateCheckCompleted: true,
        },
      },
    ];

    expect(compareSteamApxChannels(channels, "CN_STEAM")).toMatchObject({
      installed: false,
      latestVersion: "2.1.0",
      latestPlatform: "CN_STEAM",
      needsUpdate: false,
      unresolved: false,
    });
    expect(
      compareSteamApxChannels([
        {
          ...channels[0],
          status: {
            ...channels[0].status,
            localPluginVersion: "2.1.0",
            localPluginPlatform: "CN_STEAM_TEST",
          },
        },
        channels[1],
      ]),
    ).toMatchObject({
      installed: true,
      installedPlatform: "CN_STEAM_TEST",
      latestPlatform: "CN_STEAM_TEST",
      needsUpdate: false,
    });
  });

  it("未安装 Steam APX 时不产生提示，任一检查失败时不猜最新版本", () => {
    const channels = [
      {
        status: {
          platform: "CN_STEAM",
          remoteVersion: "2.0.0",
          updateCheckCompleted: true,
        },
      },
      {
        status: {
          platform: "CN_STEAM_TEST",
          platformLabel: "Steam 国服测试版",
          updateCheckError: "网络中断",
        },
      },
    ];
    expect(compareSteamApxChannels(channels)).toMatchObject({
      installed: false,
      needsUpdate: false,
      unresolved: false,
    });
    expect(
      compareSteamApxChannels([
        {
          status: {
            platform: "CN_STEAM",
            localPluginVersion: "1.0.0",
            remoteVersion: "2.0.0",
            updateCheckCompleted: true,
          },
        },
        { status: channels[1].status },
      ]),
    ).toMatchObject({
      installed: true,
      latestVersion: null,
      needsUpdate: false,
      unresolved: true,
      error: "Steam 国服测试版：网络中断",
    });
  });
});
