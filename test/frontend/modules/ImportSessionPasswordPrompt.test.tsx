import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ImportSessionPasswordPrompt } from "../../../src-ui/modules/ImportSessionPasswordPrompt";

function render(passwords: Record<string, string>) {
  return renderToStaticMarkup(
    <ImportSessionPasswordPrompt
      paths={["B:/a.apmod", "B:/b.apmod"]}
      passwords={passwords}
      disabled={false}
      onPassword={() => {}}
      onClose={() => {}}
      onUnlock={() => {}}
    />,
  );
}
it("逐个原包显示密码输入，全部提供后才允许即时校验", () => {
  const partial = render({ "B:/a.apmod": "first" });
  expect(partial.match(/type="password"/g)).toHaveLength(2);
  expect(partial).toContain("B:/a.apmod");
  expect(partial).toContain("B:/b.apmod");
  expect(partial).toMatch(/disabled="">校验原包并继续/);
  expect(partial).toContain("不会写入会话或任务历史");
  expect(render({ "B:/a.apmod": "first", "B:/b.apmod": "second" })).not.toMatch(
    /disabled="">校验原包并继续/,
  );
});
