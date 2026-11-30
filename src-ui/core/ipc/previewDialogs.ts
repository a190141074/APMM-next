// Modified by OpenAI - 2026-12-01
// 浏览器文件选择仅提供当前库图片和明确的示例包，不读取或写入用户文件。
import { demo } from "./mock";
import { previewCandidates } from "./mockPackages";
import { MOCK_PLUGIN_FILES, MOCK_EXTENSION_FILES } from "./mockPlugins";
import "./preview-dialogs.css";

export type PreviewFileKind =
  | "images"
  | "packages"
  | "plugins"
  | "extension"
  | "author"
  | "credentials"
  | "all";

/** 使用可取消的页面对话框模拟文件选择，并在关闭后释放节点与事件。 */
function dialog<T>(
  title: string,
  body: (
    container: HTMLDialogElement,
    finish: (value: T | null) => void,
  ) => void,
): Promise<T | null> {
  return new Promise((resolve) => {
    const container = document.createElement("dialog");
    container.className = "preview-file-dialog";
    const heading = document.createElement("h2");
    heading.textContent = title;
    const headingId = `preview-picker-${crypto.randomUUID()}`;
    heading.id = headingId;
    container.setAttribute("aria-labelledby", headingId);
    const note = document.createElement("p");
    note.textContent =
      "浏览器模拟操作，仅影响当前页面；桌面版使用系统文件选择器。";
    note.className = "muted";
    container.append(heading, note);
    const finish = (value: T | null) => {
      container.close();
      container.remove();
      resolve(value);
    };
    container.addEventListener(
      "cancel",
      (event) => {
        event.preventDefault();
        finish(null);
      },
      { once: true },
    );
    body(container, finish);
    // 作为当前向导的子节点打开顶层选择器，避免外部交互误关闭原向导。
    const owner = [
      ...document.querySelectorAll('.modal[data-state="open"]'),
    ].at(-1);
    (owner || document.body).append(container);
    container.showModal();
  });
}

export async function pickPreviewFiles(kind: PreviewFileKind, multiple = kind !== "extension") {
  const choices: Array<{ name: string; path: string }> = [];
  if (["images", "author", "all"].includes(kind))
    choices.push(
      ...previewCandidates(demo)
        .slice(0, 24)
        .map((file) => ({ name: file.sourceName, path: file.previewUrl! })),
    );
  if (["packages", "author", "all"].includes(kind))
    choices.push({
      name: "示例资源包.apmod（当前库前 6 个候选）",
      path: "preview://samples/示例资源包.apmod",
    });
  if (kind === "plugins") choices.push(...MOCK_PLUGIN_FILES);
  if (kind === "extension") choices.push(...MOCK_EXTENSION_FILES);
  return dialog<string[]>("选择预览文件", (container, finish) => {
    const rows = document.createElement("div");
    rows.className = "preview-file-choices";
    const inputs = choices.map((choice) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = multiple ? "checkbox" : "radio";
      if (!multiple) input.name = "preview-file";
      input.value = choice.path;
      label.append(input, document.createTextNode(choice.name));
      rows.append(label);
      return input;
    });
    if (!choices.length)
      rows.textContent = "此类型暂未提供示例，请使用桌面版选择。";
    container.append(rows);
    const actions = document.createElement("div");
    actions.className = "dialog-footer";
    const cancel = document.createElement("button");
    cancel.className = "button";
    cancel.textContent = "取消";
    cancel.onclick = () => finish(null);
    const select = document.createElement("button");
    select.className = "button primary";
    select.textContent = "选择示例";
    select.disabled = !choices.length;
    select.onclick = () => {
      const selected = inputs
        .filter((input) => input.checked)
        .map((input) => input.value);
      if (selected.length) finish(selected);
    };
    actions.append(cancel, select);
    container.append(actions);
  });
}

export async function savePreviewFile(name: string) {
  return dialog<string>("模拟保存文件", (container, finish) => {
    const label = document.createElement("label");
    label.className = "field";
    label.textContent = "文件名";
    const input = document.createElement("input");
    input.value = name;
    label.append(input);
    const actions = document.createElement("div");
    actions.className = "dialog-footer";
    const cancel = document.createElement("button");
    cancel.className = "button";
    cancel.textContent = "取消";
    cancel.onclick = () => finish(null);
    const save = document.createElement("button");
    save.className = "button primary";
    save.textContent = "模拟保存";
    save.onclick = () => {
      if (input.value.trim()) finish(`preview://exports/${input.value.trim()}`);
    };
    actions.append(cancel, save);
    container.append(label, actions);
  });
}
