// 在局部预设编辑器中保留逐级选择，确认具体部位后才写入草稿。
import { useState } from "react";
import type { ResourceRecord } from "../core/ipc/generated/ResourceRecord";
import { ResourceSlotSelect } from "../shared/ResourceSlotSelect";

export function PresetSlotAdder({
  resources,
  contains,
  onAdd,
}: {
  resources: ResourceRecord[];
  contains: (row: ResourceRecord) => boolean;
  onAdd: (row: ResourceRecord) => void;
}) {
  const [key, setKey] = useState("");
  const row = resources.find((candidate) => candidate.key === key);
  const included = row && contains(row);
  return (
    <div>
      <h3>添加部位</h3>
      <ResourceSlotSelect
        resources={resources}
        value={key}
        onChange={(next) => setKey(next?.key || "")}
      />
      <button
        className="button"
        disabled={!row || included}
        onClick={() => row && onAdd(row)}
      >
        {included ? "已在预设中" : "添加此部位"}
      </button>
    </div>
  );
}
