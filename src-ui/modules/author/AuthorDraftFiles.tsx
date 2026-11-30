// Modified by OpenAI - 2026-12-01
// 资源行共用槽位索引，只为用户正在编辑的文件展示可搜索的槽位列表。
import { memo, useId, useMemo, useState } from "react";
import type { AuthorDraft } from "../../core/ipc/generated/AuthorDraft";
import type { AuthorFile } from "../../core/ipc/generated/AuthorFile";
import type { ResourceRecord } from "../../core/ipc/generated/ResourceRecord";
import { bytes } from "../../core/domain/resources";
import { Modal } from "../../shared/Ui";
import { SearchInput } from "../../shared/SearchInput";
import { ThemedSelect } from "../../shared/ThemedSelect";

const pageSize = 50;
export const AuthorDraftFiles = memo(function AuthorDraftFiles({
  files,
  parts,
  resources,
  disabled,
  edit,
}: {
  files: AuthorFile[];
  parts: AuthorDraft["metadata"]["parts"];
  resources?: ResourceRecord[];
  disabled: boolean;
  edit: (update: (draft: AuthorDraft) => AuthorDraft) => void;
}) {
  const searchId = useId();
  const [editing, setEditing] = useState<AuthorFile | null>(null);
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const slots = useMemo(() => {
    const options = new Map<string, string>();
    for (const row of resources || []) {
      if (row.applicationSlot)
        options.set(
          row.canonical,
          `${row.entityName} · ${row.resourceLabel || row.canonical}`,
        );
    }
    return options;
  }, [resources]);
  const query = search.trim().toLowerCase();
  const matches = editing
    ? [...slots].filter(
        ([id, label]) =>
          !query ||
          id.toLowerCase().includes(query) ||
          label.toLowerCase().includes(query),
      )
    : [];
  function selectSlot(canonical: string) {
    if (!editing) return;
    edit((draft) => ({
      ...draft,
      files: draft.files.map((file) =>
        file.id === editing.id ? { ...file, canonical } : file,
      ),
    }));
    setEditing(null);
  }
  return (
    <>
      <div className="author-files">
        {files.map((file) => (
          <div className="author-file" key={file.id}>
            <div>
              <strong>{file.sourceName}</strong>
              <small>
                {bytes(file.bytes)} · {file.sha256.slice(0, 12)}
              </small>
            </div>
            <button
              type="button"
              className="button"
              disabled={disabled}
              aria-label={`${file.sourceName} 应用槽位`}
              aria-haspopup="dialog"
              onClick={() => {
                setEditing(file);
                setSearch("");
                setLimit(pageSize);
              }}
            >
              {slots.get(file.canonical) || file.canonical || "请选择分类"}
            </button>
            <ThemedSelect
              className="publication-file-part"
              label={`${file.sourceName} 所属子包`}
              value={file.partId || ""}
              disabled={disabled}
              onValueChange={(partId) =>
                edit((d) => ({
                  ...d,
                  files: d.files.map((f) =>
                    f.id === file.id ? { ...f, partId } : f,
                  ),
                }))
              }
              options={[
                { value: "", label: "主包" },
                ...(parts || []).map((part) => ({
                  value: part.id,
                  label: part.title || part.id,
                })),
                ...(file.partId &&
                !(parts || []).some((part) => part.id === file.partId)
                  ? [
                      {
                        value: file.partId,
                        label: "未匹配子包：" + file.partId,
                      },
                    ]
                  : []),
              ]}
            />
            <button
              className="text-button"
              disabled={disabled}
              onClick={() =>
                edit((d) => ({
                  ...d,
                  files: d.files.filter((f) => f.id !== file.id),
                }))
              }
            >
              移除
            </button>
          </div>
        ))}
      </div>
      {editing && (
        <Modal
          open
          title={`${editing.sourceName} 应用槽位`}
          initialFocus={() => document.getElementById(searchId)}
          onClose={() => setEditing(null)}
        >
          <div className="wizard-body author-slot-options">
            <SearchInput
              id={searchId}
              aria-label="搜索应用槽位"
              placeholder="搜索名称或槽位编号"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setLimit(pageSize);
              }}
            />
            {editing.canonical && (
              <button className="text-button" onClick={() => selectSlot("")}>
                清除分类
              </button>
            )}
            {!matches.length && <p>没有符合条件的槽位。</p>}
            {matches.slice(0, limit).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className="button"
                onClick={() => selectSlot(id)}
                aria-pressed={editing.canonical === id}
              >
                {label}
                {!label.includes(id) && ` · ${id}`}
              </button>
            ))}
            {matches.length > limit && (
              <button
                className="text-button"
                onClick={() => setLimit(limit + pageSize)}
              >
                显示更多（已显示 {limit} / {matches.length}）
              </button>
            )}
          </div>
        </Modal>
      )}
    </>
  );
});
