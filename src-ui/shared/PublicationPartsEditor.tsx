// 子包标识独立于标题；层级与资源引用解除后才允许删除，避免静默丢失映射。
import { useState } from "react";
import type { PublicationPart } from "../core/ipc/generated/PublicationPart";
import { ThemedSelect } from "./ThemedSelect";
import "./publication.css";

export function PublicationPartsEditor({
  parts,
  onChange,
  disabled = false,
  inUseIds = [],
}: {
  parts: PublicationPart[];
  onChange: (parts: PublicationPart[]) => void;
  disabled?: boolean;
  inUseIds?: Iterable<string>;
}) {
  const [error, setError] = useState("");
  const used = new Set(inUseIds);
  const descendants = (id: string) => {
    const found = new Set([id]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const part of parts)
        if (part.parentId && found.has(part.parentId) && !found.has(part.id)) {
          found.add(part.id);
          changed = true;
        }
    }
    return found;
  };
  const update = (id: string, patch: Partial<PublicationPart>) => {
    if (disabled) return;
    if (patch.title !== undefined && [...patch.title].length > 120) {
      setError("子包标题最多 120 字。");
      return;
    }
    if (
      patch.description !== undefined &&
      new TextEncoder().encode(patch.description).length > 2048
    ) {
      setError("子包说明最多 2048 UTF-8 字节，本次输入未写入。");
      return;
    }
    if (
      patch.parentId &&
      (!parts.some((p) => p.id === patch.parentId) ||
        descendants(id).has(patch.parentId))
    ) {
      setError("父级不能是自己、后代或不存在的子包。");
      return;
    }
    setError("");
    onChange(
      parts.map((part) =>
        part.id === id ? { ...part, ...patch, id: part.id } : part,
      ),
    );
  };
  return (
    <section className="publication-parts-editor" aria-label="子包层级编辑">
      <h3>子包层级</h3>
      <p className="muted">
        未指定子包的资源归属主包。删除前请先移动子项，并为已归属资源重新选择子包。
      </p>
      {parts.map((part) => {
        const blocked = parts.some((child) => child.parentId === part.id)
          ? "请先移动或删除子项"
          : used.has(part.id)
            ? "请先重新分配已归属资源"
            : "";
        const excluded = descendants(part.id);
        return (
          <fieldset
            key={part.id}
            disabled={disabled}
            className="publication-part-fields"
          >
            <legend>{part.title || "未命名子包"}</legend>
            <label className="field">
              子包标题
              <input
                aria-label={`子包 ${part.id} 标题`}
                value={part.title}
                onChange={(e) => update(part.id, { title: e.target.value })}
              />
              <small>{[...part.title].length} / 120 字</small>
            </label>
            <label className="field">
              子包说明
              <textarea
                aria-label={`子包 ${part.id} 说明`}
                value={part.description}
                onChange={(e) =>
                  update(part.id, { description: e.target.value })
                }
              />
              <small>
                {new TextEncoder().encode(part.description).length} / 2048 UTF-8
                字节
              </small>
            </label>
            <ThemedSelect
              label={`子包 ${part.id} 父级`}
              value={part.parentId || ""}
              disabled={disabled}
              onValueChange={(parentId) => update(part.id, { parentId })}
              options={[
                { value: "", label: "主包（顶层）" },
                ...parts
                  .filter((p) => !excluded.has(p.id))
                  .map((p) => ({ value: p.id, label: p.title || p.id })),
              ]}
            />
            <small className="muted">固定标识：{part.id}</small>
            <button
              type="button"
              className="text-button"
              disabled={disabled || !!blocked}
              aria-label={`删除子包 ${part.title || part.id}`}
              title={blocked || "删除子包"}
              onClick={() => {
                if (disabled || blocked) return;
                setError("");
                onChange(parts.filter((p) => p.id !== part.id));
              }}
            >
              删除子包
            </button>
            {blocked && <small role="note">{blocked}</small>}
          </fieldset>
        );
      })}
      <button
        type="button"
        className="button"
        disabled={disabled || parts.length >= 32}
        onClick={() => {
          if (disabled || parts.length >= 32) return;
          setError("");
          onChange([
            ...parts,
            {
              id: crypto.randomUUID(),
              title: "新子包",
              description: "",
              parentId: "",
            },
          ]);
        }}
      >
        添加子包（{parts.length} / 32）
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
