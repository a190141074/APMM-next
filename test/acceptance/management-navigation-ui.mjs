// 通过真实控件连续操作，核对菜单、受控弹窗与嵌套弹窗关闭后的键盘位置。
import assert from "node:assert/strict";

export async function verifyManagementNavigation({ page, checks }) {
  const button = (scope, name) => scope.getByRole("button", { name, exact: true });
  const focused = async (locator) => {
    await locator.page().waitForFunction((element) => document.activeElement === element, await locator.elementHandle());
  };
  const search = page.getByRole("combobox", { name: "搜索资源" });
  await search.fill("UT_Hero");
  await button(page, "清空搜索").click();
  await focused(search);
  assert.equal(await search.inputValue(), "");

  const menu = page.locator(".package-menu");
  const summary = menu.locator("summary");
  await summary.click();
  await menu.getByRole("button").first().press("Escape");
  await focused(summary);
  assert.equal(await menu.getAttribute("open"), null);
  await summary.click();
  await search.click();
  assert.equal(await menu.getAttribute("open"), null);
  await summary.click();
  await menu.getByRole("button", { name: /导出加密包/ }).click();
  await page.getByRole("dialog", { name: "导出 Mod 包" }).waitFor();
  await page.keyboard.press("Escape");
  await focused(summary);

  await page.locator('.nav-item[title="插件市场"]').click();
  const details = button(page, "APMM 资产工具详情");
  await details.press("Enter");
  await page.getByRole("dialog", { name: "APMM 资产工具详情" }).waitFor();
  await page.keyboard.press("Escape");
  await focused(details);
  await page.locator('.nav-item[title="设置"]').click();
  await page.getByRole("tab", { name: "配色", exact: true }).click();
  const create = button(page, "新建方案");
  await create.click();
  const editor = page.getByRole("dialog", { name: "编辑配色", exact: true });
  const cancel = button(editor, "取消");
  await cancel.click();
  const nested = page.getByRole("dialog", { name: "配色尚未保存" });
  await nested.waitFor();
  await page.keyboard.press("Escape");
  await focused(cancel);
  await cancel.click();
  await button(nested, "丢弃修改").click();
  await focused(create);
  checks.push("清空搜索后直接输入，包菜单退出，关闭向导、插件详情与嵌套配色确认时回到各自入口");
}
