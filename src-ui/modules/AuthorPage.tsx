// Modified by OpenAI - 2026-12-01
// 作者工作区以离线交稿为主；导出记录不代表维护者已接收或发布。
import { useState } from "react";
import { SegmentedTabs } from "../shared/SegmentedTabs";
import { useQuery } from "@tanstack/react-query";
import { authorService } from "../core/services/author";
import { useActions } from "../hooks/useApp";
import { deleteAuthorDraft as deleteAuthorDraftSession } from "../hooks/useAuthorDraft";
import { AuthorEditor } from "./author/AuthorEditor";
import { Empty, Loading, Badge, Modal } from "../shared/Ui";
import type { AuthorDraft } from "../core/ipc/generated/AuthorDraft";
const statuses: Record<string, string> = {
  exported: "已导出",
  pending: "待审核",
  approved: "已批准待发布",
  publishing: "发布中",
  published: "已发布",
  rejected: "已拒绝",
  cancelled: "已取消",
  withdrawn: "已撤回",
};
export function AuthorPage() {
  const q = useQuery({
    queryKey: ["author-state"],
    queryFn: authorService.state,
  });
  const [tab, setTab] = useState("drafts");
  const [draft, setDraft] = useState<AuthorDraft | null>(null);
  const [deleteDraft, setDeleteDraft] = useState<AuthorDraft | null>(null);
  const { act, busy, notice, setNotice } = useActions();
  return (
    <div className="author-page">
      <div className="page-heading">
        <div>
          <h1>投稿</h1>
          <p>本地编辑并导出投稿包，通过约定渠道交给维护者审核。</p>
        </div>
      </div>
      {draft ? (
        <AuthorEditor
          key={draft.id}
          initial={draft}
          onBack={() => {
            setDraft(null);
            void q.refetch();
          }}
        />
      ) : (
        <>
          <SegmentedTabs
            label="投稿分类"
            variant="underline"
            value={tab}
            options={[
              { value: "works", label: "我的作品" },
              { value: "drafts", label: "草稿" },
              { value: "receipts", label: "导出与投稿记录" },
            ]}
            onChange={setTab}
          />
          <div className="author-toolbar">
            <button
              className="button primary"
              disabled={busy}
              onClick={() =>
                void act(
                  async () => setDraft(await authorService.create()),
                  "",
                  { refresh: false },
                )
              }
            >
              新建作品
            </button>
            <button className="button" onClick={() => void q.refetch()}>
              刷新本地记录
            </button>
          </div>
          {q.isPending ? (
            <Loading />
          ) : q.error ? (
            <Empty title="作者记录读取失败" detail={String(q.error)} />
          ) : tab === "drafts" ? (
            <div>
              {q.data?.drafts.length ? (
                q.data.drafts.map((d) => (
                  <div className="credit-row" key={d.id}>
                    <div>
                      <strong>{d.metadata.title || "未命名草稿"}</strong>
                      <small>{d.files.length} 个资源</small>
                    </div>
                    <button
                      className="button"
                      disabled={busy}
                      onClick={() => setDraft(d)}
                    >
                      编辑
                    </button>
                    <button
                      className="button danger"
                      disabled={busy}
                      onClick={() => {
                        setNotice("");
                        setDeleteDraft(d);
                      }}
                    >
                      删除
                    </button>
                  </div>
                ))
              ) : (
                <Empty
                  title="暂无草稿"
                  detail="新建作品后可添加本地资源，或导入以前导出的投稿 ZIP。"
                />
              )}
            </div>
          ) : tab === "works" ? (
            <div>
              {q.data?.works.length ? (
                q.data.works.map((w) => (
                  <div className="credit-row" key={w.id}>
                    <div>
                      <strong>{w.title}</strong>
                      <small>
                        {w.published
                          ? `已发布 ${w.published.version}`
                          : "尚未同步到公开版本"}{" "}
                        · {w.id}
                      </small>
                    </div>
                    <button
                      className="button"
                      disabled={busy}
                      onClick={() =>
                        void act(
                          async () => {
                            await authorService.syncPublished(w.id);
                            await q.refetch();
                          },
                          "已从签名目录同步公开版本",
                          { refresh: false },
                        )
                      }
                    >
                      同步公开版本
                    </button>
                    <button
                      className="button"
                      disabled={busy || !w.published}
                      onClick={() =>
                        void act(
                          async () =>
                            setDraft(await authorService.create(w.id)),
                          "",
                          { refresh: false },
                        )
                      }
                    >
                      新建更新草稿
                    </button>
                  </div>
                ))
              ) : (
                <Empty
                  title="还没有作品记录"
                  detail="首次预检会分配作品编号，无需注册或连接投稿服务器。"
                />
              )}
            </div>
          ) : (
            <div>
              {q.data?.receipts.length ? (
                q.data.receipts.map((r) => (
                  <div className="credit-row" key={r.id}>
                    <div>
                      <strong>{r.id}</strong>
                      <small>SHA-256：{r.snapshotHash}</small>
                      <small>{r.message}</small>
                    </div>
                    <Badge>{statuses[r.status] || r.status}</Badge>
                  </div>
                ))
              ) : (
                <Empty title="暂无导出或投稿记录" />
              )}
              <p className="muted">
                离线包请自行交给维护者；收稿、审核结果和撤回申请通过原收稿渠道沟通。
              </p>
            </div>
          )}
          {notice && <p role="status">{notice}</p>}
        </>
      )}
      {deleteDraft && (
        <Modal
          open
          closeDisabled={busy}
          title="确认删除草稿"
          onClose={() => setDeleteDraft(null)}
        >
          <div className="wizard-body">
            <p>
              确定删除“{deleteDraft.metadata.title || "未命名草稿"}
              ”吗？此操作无法撤销。
            </p>
            <p className="muted">历史投稿回执和本地资源文件会保留。</p>
            {notice && <p role="status">{notice}</p>}
          </div>
          <footer className="wizard-footer">
            <button
              className="button"
              disabled={busy}
              onClick={() => setDeleteDraft(null)}
            >
              取消
            </button>
            <button
              className="button danger"
              disabled={busy}
              onClick={() =>
                void act(
                  async () => {
                    await deleteAuthorDraftSession(deleteDraft.id);
                    setDeleteDraft(null);
                    await q.refetch();
                  },
                  "草稿已删除",
                  { refresh: false },
                )
              }
            >
              删除草稿
            </button>
          </footer>
        </Modal>
      )}
    </div>
  );
}
