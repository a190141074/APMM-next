// 更新记录直接读取仓库 CHANGELOG，关闭后卸载列表以恢复最近三版。修改日期：2026-11-28。
import { useId, useState } from "react";
import changelog from "../../CHANGELOG.md?raw";
import { parseChangelog } from "../core/domain/changelog";
import { Modal } from "../shared/Ui";
import "./changelog.css";

const releases = parseChangelog(changelog);
const recentCount = 3;
const categoryLabels = { added: "新增", changed: "修改", fixed: "修复" };

function ChangelogEntries({ onClose }: { onClose: () => void }) {
  const [showOlder, setShowOlder] = useState(false);
  const listId = useId();
  const visible = showOlder ? releases : releases.slice(0, recentCount);
  const olderCount = Math.max(0, releases.length - recentCount);

  return (
    <>
      <div className="changelog-list" id={listId} aria-label="应用版本更新记录">
        {releases.length ? (
          visible.map((release, index) => (
            <section className="changelog-release" key={release.version}>
              <header>
                <div>
                  <h3>v{release.version}</h3>
                  <time>{release.date}</time>
                </div>
                {index === 0 && <span className="changelog-current">最新</span>}
              </header>
              <ul>
                {release.notes.map((note, noteIndex) => (
                  <li key={release.version + "-" + noteIndex}>
                    <span
                      className={`changelog-category changelog-category-${note.category}`}
                    >
                      {categoryLabels[note.category]}
                    </span>
                    <span>{note.text}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))
        ) : (
          <p className="muted">暂无更新记录。</p>
        )}
      </div>
      <footer className="changelog-actions">
        {olderCount > 0 && (
          <button
            type="button"
            className="changelog-more"
            aria-expanded={showOlder}
            aria-controls={listId}
            onClick={() => setShowOlder((value) => !value)}
          >
            {showOlder ? "收起更早的版本" : `还有 ${olderCount} 个更早的版本`}
          </button>
        )}
        <button type="button" className="button primary" onClick={onClose}>
          关闭
        </button>
      </footer>
    </>
  );
}

export function ChangelogDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="更新日志"
      className="changelog-dialog"
    >
      {open && <ChangelogEntries onClose={onClose} />}
    </Modal>
  );
}
