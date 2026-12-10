// 插件市场统一详情入口与版本展示。修改日期：2026-11-28。
// Modified by OpenAI - 2026-12-10。发布状态与本地安装状态分别展示。
import { useState, type ReactNode } from "react";
import { Badge, Modal } from "../../shared/Ui";

/** 插件市场卡片统一展示元数据、安装状态与版本管理操作。 */
export function PluginMarketCard({
  title,
  icon,
  category,
  status,
  tone,
  description,
  details,
  version,
  availableVersion,
  unpublished = false,
  meta,
  actions,
  children,
}: {
  title: string;
  icon: ReactNode;
  category: string;
  status: string;
  tone?: string;
  description: string;
  details?: string;
  version?: string;
  availableVersion?: string;
  unpublished?: boolean;
  meta: ReactNode;
  actions: ReactNode;
  children?: ReactNode;
}) {
  const [showDetails, setShowDetails] = useState(false);
  return (
    <article className="plugin-market-card">
      <header>
        <small className="eyebrow">{category}</small>
        <div className="plugin-market-versions" aria-label="版本信息">
          {unpublished && <Badge tone="warning">敬请期待</Badge>}
          {version && <Badge tone="accent">已装 v{version}</Badge>}
          {availableVersion && <Badge>可用 v{availableVersion}</Badge>}
          {!unpublished && !version && !availableVersion && (
            <Badge>版本待检查</Badge>
          )}
        </div>
      </header>
      <div className="plugin-market-card-body">
        <div className="plugin-market-icon" aria-hidden="true">
          {icon}
        </div>
        <div className="plugin-market-card-copy">
          <div className="plugin-market-card-title">
            <h2>{title}</h2>
            <Badge tone={tone}>{status}</Badge>
          </div>
          <p>{description}</p>
        </div>
      </div>
      <footer>
        <div className="plugin-market-summary">
          <button
            className="button subtle"
            aria-label={title + "详情"}
            onClick={() => setShowDetails(true)}
          >
            详情
          </button>
          <div className="plugin-market-meta">{meta}</div>
        </div>
        <div className="plugin-market-actions">{actions}</div>
      </footer>
      {showDetails && (
        <Modal
          open
          title={title + "详情"}
          onClose={() => setShowDetails(false)}
        >
          <div className="wizard-body plugin-market-details">
            <p className="muted">{description}</p>
            <h3>补充介绍</h3>
            <p>{details?.trim() ? details : "暂无补充介绍"}</p>
          </div>
        </Modal>
      )}
      {children}
    </article>
  );
}
