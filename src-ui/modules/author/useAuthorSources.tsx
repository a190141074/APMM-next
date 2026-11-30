// Modified by OpenAI - 2026-12-01
// 投稿来源按选择顺序写入草稿，重试仅处理上次未写入的文件。
import { useId, useRef, useState } from "react";
import { uniquePackages } from "../../core/domain/packages";
import { errorText } from "../../core/domain/resources";
import { authorService } from "../../core/services/author";
import type { useActions } from "../../hooks/useApp";
import type { useAuthorDraft } from "../../hooks/useAuthorDraft";
import { Modal } from "../../shared/Ui";

type Source = { path: string; error?: string };
type Batch = { items: Source[]; preview: boolean; completed: number };
const fileName = (path: string) => path.split(/[\\/]/).pop() || path;
const isPackage = (path: string) => path.toLowerCase().endsWith(".apmod");

export function useAuthorSources(
  session: ReturnType<typeof useAuthorDraft>,
  { api, act, busy, notice }: ReturnType<typeof useActions>,
) {
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState<Batch | null>(null);
  const [progress, setProgress] = useState("");

  async function add(batch: Batch, passwords?: FormData) {
    await session.flush();
    const failed: Source[] = [];
    let completed = batch.completed;
    const total = completed + batch.items.length;
    for (const { path } of batch.items) {
      setProgress(
        `正在添加 ${fileName(path)}（已添加 ${completed} / ${total}）`,
      );
      try {
        const saved = await authorService.source(
          session.current().id,
          path,
          String(passwords?.get(path) ?? ""),
          batch.preview,
        );
        session.accept(saved);
        completed++;
      } catch (error) {
        failed.push({ path, error: errorText(error) });
      }
    }
    setProgress(`已添加 ${completed} / ${total} 个来源`);
    setPending(failed.length ? { ...batch, items: failed, completed } : null);
  }

  const choose = (preview: boolean) =>
    void act(
      async () => {
        const selected = await api.chooseFiles(preview ? "images" : "author");
        if (!selected) return;
        const paths = Array.isArray(selected) ? selected : [selected];
        // 同包各卷由后端一次读取，避免用户框选整组分卷时重复添加内容。
        const packages = new Set(uniquePackages(paths));
        const items = [...new Set(paths)]
          .filter((path) => !isPackage(path) || packages.has(path))
          .map((path) => ({ path }));
        if (!items.length) return;
        const batch = { items, preview, completed: 0 };
        setProgress("");
        if (packages.size && !preview) setPending(batch);
        else await add(batch);
      },
      "",
      { refresh: false },
    );

  const dialog = pending && (
    <Modal
      open
      initialFocus={() =>
        form.current?.querySelector<HTMLInputElement>("input") ?? null
      }
      title={
        pending.items.some((item) => item.error)
          ? "部分来源添加失败"
          : "添加投稿包来源"
      }
      closeDisabled={busy}
      onClose={() => setPending(null)}
    >
      <form
        id={formId}
        ref={form}
        className="wizard-body"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          const passwords = new FormData(event.currentTarget);
          event.currentTarget.reset();
          void act(() => add(pending, passwords), "", { refresh: false });
        }}
      >
        {pending.items.map(({ path, error }) => (
          <div key={path}>
            {!pending.preview && isPackage(path) ? (
              <label className="field">
                {fileName(path)} 包密码
                <input
                  type="password"
                  name={path}
                  autoComplete="off"
                  disabled={busy}
                />
              </label>
            ) : (
              <p>{fileName(path)}</p>
            )}
            {error && <p role="alert">{error}</p>}
          </div>
        ))}
        <p role="status">{notice || progress}</p>
      </form>
      <footer className="wizard-footer">
        <button
          form={formId}
          type="submit"
          className="button primary"
          disabled={busy}
        >
          {pending.items.some((item) => item.error)
            ? "重试失败项"
            : "添加到草稿"}
        </button>
      </footer>
    </Modal>
  );
  return { choose, dialog, progress };
}
