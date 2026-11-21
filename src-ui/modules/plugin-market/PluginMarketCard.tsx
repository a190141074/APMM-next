import type { ReactNode } from "react";
import { Badge } from "../../shared/Ui";

/** 插件市场卡片统一展示元数据、安装状态与版本管理操作。 */
export function PluginMarketCard({
  title,
  icon,
  category,
  status,
  tone,
  description,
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
  meta: ReactNode;
  actions: ReactNode;
  children?: ReactNode;
}) {
  return (
    <article className="plugin-market-card">
      <div className="plugin-market-card-body">
        <div className="plugin-market-icon" aria-hidden="true">
          {icon}
        </div>
        <div className="plugin-market-card-copy">
          <small className="eyebrow">{category}</small>
          <div className="plugin-market-card-title">
            <h2>{title}</h2>
            <Badge tone={tone}>{status}</Badge>
          </div>
          <p>{description}</p>
        </div>
      </div>
      <footer>
        <div className="plugin-market-meta">{meta}</div>
        <div className="plugin-market-actions">{actions}</div>
      </footer>
      {children}
    </article>
  );
}
