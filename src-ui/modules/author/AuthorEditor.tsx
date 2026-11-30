// Modified by OpenAI - 2026-12-01
// 草稿编辑、来源选择和提交预览各有独立边界，分类选择引用现有资源槽位。
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { authorService } from "../../core/services/author";
import type { Work } from "../../core/ipc/generated/Work";
import type { AuthorDraft } from "../../core/ipc/generated/AuthorDraft";
import type { AuthorPreview } from "../../core/ipc/generated/AuthorPreview";
import { useAuthorDraft } from "../../hooks/useAuthorDraft";
import { useActions, useWorkspace } from "../../hooks/useApp";
import { Modal } from "../../shared/Ui";
import { AuthorDraftFiles } from "./AuthorDraftFiles";
import { useAuthorSources } from "./useAuthorSources";
import { bytes } from "../../core/domain/resources";
import { AuthorMetadataFields } from "./AuthorMetadataFields";
import { AuthorCoverEditor } from "./AuthorCoverEditor";
import { AuthorCardPreview } from "./AuthorCardPreview";
import { HierarchicalSelection } from "../../shared/HierarchicalSelection";
import { ZoomableAssetImage } from "../../shared/ZoomableAssetImage";
import { authorLibraryItems } from "./authorLibrary";
export function AuthorEditor({
  initial,
  onBack,
}: {
  initial: AuthorDraft;
  onBack: () => void;
}) {
  const session = useAuthorDraft(initial);
  const { draft } = session;
  const actions = useActions();
  const { api, busy, notice } = actions;
  const act = <T,>(action: () => Promise<T>, message?: string) =>
    actions.act(action, message, { refresh: false });
  const sources = useAuthorSources(session, actions);
  const workspace = useWorkspace();
  const author = useQuery({
    queryKey: ["author-state"],
    queryFn: authorService.state,
  });
  const published = author.data?.works.find(
    (work) => work.id === draft.workId,
  )?.published;
  const [preview, setPreview] = useState<AuthorPreview | null>(null);
  const [exportedPath, setExportedPath] = useState("");
  const [previewPublished, setPreviewPublished] = useState<Work | null>(null);
  const [library, setLibrary] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const libraryItems = useMemo(
    () => (library ? authorLibraryItems(workspace.data?.resources || []) : []),
    [library, workspace.data?.resources],
  );
  const setCover = () =>
    void act(async () => {
      const selected = await api.chooseFiles("images", false);
      const path = Array.isArray(selected) ? selected[0] : selected;
      if (!path) return;
      await session.flush();
      const current = session.current();
      session.accept(
        await authorService.cover(current.id, current.revision, path),
      );
    }, "");
  return (
    <>
      <div className="author-toolbar">
        <button
          className="button"
          disabled={busy || session.saving}
          onClick={() =>
            void act(async () => {
              await session.flush();
              onBack();
            }, "")
          }
        >
          返回草稿
        </button>
        <small role="status">
          {session.error ||
            (session.saving
              ? "正在保存…"
              : session.dirty
                ? "等待保存"
                : "草稿已保存")}
        </small>
        {session.error && (
          <button className="button" onClick={() => void act(session.flush)}>
            重试保存
          </button>
        )}
      </div>
      <fieldset disabled={busy} className="author-editor-fields">
        <AuthorMetadataFields
          value={draft.metadata}
          inUseIds={(draft.metadataOnly
            ? [...draft.files, ...(published?.files || [])]
            : draft.files
          ).map((file) => file.partId)}
          onChange={(metadata) => session.edit((d) => ({ ...d, metadata }))}
        />
        <label className="check">
          <input
            type="checkbox"
            checked={draft.metadataOnly}
            disabled={!published}
            onChange={(e) =>
              session.edit((d) => ({ ...d, metadataOnly: e.target.checked }))
            }
          />
          仅更新资料（已发布作品）
        </label>
        {published && !draft.metadataOnly && (
          <p className="inline-notice">
            内容更新会以本次完整资源清单替换旧版。请添加所有需要保留的资源，并在预检中核对删除项。
          </p>
        )}
        <h3>作品资源</h3>
        <div className="author-toolbar">
          <button
            className="button"
            disabled={draft.metadataOnly}
            onClick={() => sources.choose(false)}
          >
            添加 PNG / ZIP / .apmod
          </button>
          <button
            className="button"
            disabled={draft.metadataOnly}
            onClick={() => {
              setChosen([]);
              setLibrary(true);
            }}
          >
            从本地库选择
          </button>
        </div>
        <AuthorDraftFiles
          files={draft.files}
          parts={draft.metadata.parts}
          resources={workspace.data?.resources}
          disabled={draft.metadataOnly}
          edit={session.edit}
        />
        <AuthorCoverEditor
          draft={draft}
          inherited={!!published}
          onCover={setCover}
          onAdd={() => sources.choose(true)}
          onChange={session.edit}
        />
        <AuthorCardPreview draft={draft} published={published} />
      </fieldset>
      <p role="status">{notice || sources.progress}</p>
      <p className="muted">
        导出后，通过约定的收稿渠道发送 ZIP。草稿和导出无需服务器。
      </p>
      <div className="author-toolbar">
        <button
          className="button primary"
          disabled={busy}
          onClick={() =>
            void act(async () => {
              await session.flush();
              const next = await authorService.preflight(session.current().id);
              session.accept(next.draft);
              setPreviewPublished(
                published ? structuredClone(published) : null,
              );
              setExportedPath("");
              setPreview(next);
            }, "投稿预检完成")
          }
        >
          预览投稿与导出
        </button>
      </div>
      {sources.dialog}
      {library && (
        <Modal
          open
          wide
          title="从本地库选择资源"
          onClose={() => {
            if (!busy && !session.saving) setLibrary(false);
          }}
        >
          <div className="wizard-body">
            <HierarchicalSelection
              label="本地库资源选择"
              items={libraryItems}
              selected={new Set(chosen)}
              onSelect={(next) => setChosen([...next])}
              className="author-library-tree"
              renderPreview={(item) => (
                <ZoomableAssetImage
                  path={item.value.path}
                  label={item.value.sourceName}
                  className="author-library-thumbnail"
                />
              )}
            />
            <p>{notice}</p>
          </div>
          <footer className="wizard-footer">
            <button
              className="button primary"
              disabled={busy || !chosen.length}
              onClick={() =>
                void act(async () => {
                  await session.flush();
                  const selected = libraryItems
                    .filter((item) => chosen.includes(item.id))
                    .map((item) => ({
                      path: item.value.path,
                      canonical: item.value.canonical,
                    }));
                  session.accept(
                    await authorService.library(
                      draft.id,
                      selected.map((item) => item.path),
                      selected,
                    ),
                  );
                  setLibrary(false);
                }, "库资源已添加")
              }
            >
              添加所选资源
            </button>
          </footer>
        </Modal>
      )}
      {preview && (
        <Modal
          open
          wide
          title="确认投稿快照"
          onClose={() => {
            if (!busy && !session.saving) setPreview(null);
          }}
        >
          <div className="wizard-body">
            <AuthorCardPreview
              draft={preview.draft}
              published={previewPublished}
            />
            <h3>
              {preview.draft.metadata.title} · v{preview.draft.metadata.version}
            </h3>
            <p>
              {preview.draft.metadataOnly ? "仅更新资料" : "资料及内容更新"} ·{" "}
              {bytes(preview.bytes)}
            </p>
            <p>
              新增 {preview.added.length} · 修改 {preview.changed.length} · 删除{" "}
              {preview.removed.length}
            </p>
            {[
              ["新增", preview.added],
              ["修改", preview.changed],
              ["删除", preview.removed],
            ].map(([label, names]) => (
              <p key={String(label)}>
                {String(label)}：{(names as string[]).join("、") || "无"}
              </p>
            ))}
            {preview.draft.files.map((file) => (
              <div className="credit-row" key={file.id}>
                <span>{file.sourceName}</span>
                <small>
                  {file.canonical} · {bytes(file.bytes)}
                </small>
              </div>
            ))}
            <p>
              资料{preview.metadataChanged ? "有修改" : "未修改"}。投稿编号：
              {preview.id}
            </p>
            <p>
              此包包含作品资料与原始资源，不包含包密码或管理凭证。导出不代表已交稿。
            </p>
            <p role="status">
              {notice || (exportedPath && `投稿包已导出至 ${exportedPath}`)}
            </p>
          </div>
          <footer className="wizard-footer">
            <button
              className="button primary"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const name =
                    preview.draft.metadata.title
                      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
                      .slice(0, 100) || "投稿";
                  const dest = await api.saveFile(
                    `${name}-${preview.id.slice(0, 8)}.zip`,
                  );
                  if (!dest) return;
                  await authorService.export(preview.id, dest);
                  setExportedPath(dest);
                  await author.refetch();
                }, "")
              }
            >
              导出投稿包
            </button>
          </footer>
        </Modal>
      )}
    </>
  );
}
