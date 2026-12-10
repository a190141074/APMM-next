// Modified by OpenAI - 2026-12-10
// 混合范围只把深度发现方向转成已有身份，保留具名方向的动态查询。创建日期：2026-11-28。
import {
  assetRequiresDiscovery,
  savedAssetScope,
  splitAssetDiscoveryQueries,
  type AssetQuery,
  type AssetScope,
  type AssetResolvedSelection,
  type AssetSection,
} from "../domain/assetWorkbench";

type Resolver = (scopes: AssetScope[]) => Promise<AssetResolvedSelection>;

/**
 * 每个待解析方向必须单独命中，不能用其他方向的命中掩盖空结果。
 * 旧插件将全部查询转成已有身份；新插件保留具名查询以匹配尚未加载的图片。
 * 多次只读解析必须来自同一目录快照，避免拼接来源变化前后的身份。
 */
export async function resolveAssetScopePlan(
  queries: AssetQuery[],
  resolve: Resolver,
  resolveAll = false,
  sections?: readonly AssetSection[],
): Promise<{ queries: AssetQuery[]; catalogFingerprint: string }> {
  const planned: AssetQuery[] = [];
  let fingerprint: string | undefined;
  for (const [index, query] of splitAssetDiscoveryQueries(
    queries,
    sections,
  ).entries()) {
    const discovery = assetRequiresDiscovery([query], sections);
    if (!resolveAll && !discovery) {
      planned.push(query);
      continue;
    }
    const result = await resolve([
      savedAssetScope("逐项范围", query, "resolve-" + index),
    ]);
    if (!result.ids.length)
      throw new Error(
        discovery
          ? "这个界面或未分类范围没有匹配图片，请显式扫描全部图片（较慢）后再试。"
          : "当前插件无法在已有清单中匹配该范围，请升级插件或先加载需要的图片。",
      );
    if (fingerprint !== undefined && fingerprint !== result.catalogFingerprint)
      throw new Error("资产清单在解析范围时发生变化，请重新选择后提交。");
    fingerprint = result.catalogFingerprint;
    planned.push({ ids: [...new Set(result.ids)] });
  }
  return { queries: planned, catalogFingerprint: fingerprint || "" };
}
