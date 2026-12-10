// 浏览器导入复用桌面会话 DTO 和审查流程；记录与图片引用仅驻留当前页内存。
import { IPC } from "./commands";
import { mockPackages, previewCandidates } from "./mockPackages";
import { classifyImageRow } from "../domain/importClassification";
import type { ImportSession } from "./generated/ImportSession";
import type { ImportDecision } from "./generated/ImportDecision";
import type { ResourceRecord } from "./generated/ResourceRecord";
import type { WorkspaceSnapshot } from "./generated/WorkspaceSnapshot";

type Row = Record<string, any>;
const stores = new WeakMap<WorkspaceSnapshot, Map<string, ImportSession>>();
function store(workspace: WorkspaceSnapshot) {
  let rows = stores.get(workspace);
  if (!rows) stores.set(workspace, (rows = new Map()));
  return rows;
}
function load(workspace: WorkspaceSnapshot, id: string) {
  const row = store(workspace).get(id);
  if (!row) throw Error("导入会话不存在或已随页面刷新清空");
  return structuredClone(row);
}
function active(session: ImportSession) {
  return !["completed", "cancelled"].includes(session.state);
}
function resourceFor(row: Row, workspace: WorkspaceSnapshot) {
  return workspace.resources.find(
    (resource) =>
      resource.entityId === row.meta?.entityId &&
      resource.section === row.meta?.sectionKey &&
      resource.canonical === row.meta?.canonical,
  );
}
function binding(session: ImportSession, workspace: WorkspaceSnapshot) {
  if (session.gameRoot !== (workspace.gameDir || ""))
    throw Error("游戏目录或目录身份已变化，请重新创建导入会话");
}
/** 对未完成条目重新计算重复和冲突；图片来源已不在只读预览库时阻止继续。 */
function refresh(session: ImportSession, workspace: WorkspaceSnapshot) {
  let changed = false;
  const candidates = previewCandidates(workspace);
  for (const item of session.items) {
    if (item.phase === "completed") continue;
    const row = item.row;
    if (
      row.path &&
      !candidates.some(
        (file) => file.previewUrl === row.path && file.hash === row.hash,
      )
    )
      throw Error("来源文件已变化，请重新分析后确认");
    if (row.status === "error") continue;
    const resource = resourceFor(row, workspace);
    const duplicate = !!resource?.files.some((file) => file.hash === row.hash);
    const conflict = !duplicate && !!resource?.activeHash && !resource.disabled;
    const status = duplicate ? "duplicate" : conflict ? "conflict" : "new";
    if (row.status !== status || row.conflict !== conflict) changed = true;
    row.status = status;
    row.conflict = conflict;
  }
  if (changed) session.acceptedRevision = null;
  return changed;
}
function targetResource(target: Row, workspace: WorkspaceSnapshot) {
  const resource = workspace.resources.find(
    (row) =>
      row.entityId === target.heroId &&
      row.section === target.sectionKey &&
      row.canonical === target.canonical,
  );
  if (!resource) throw Error("资源分类无效，请选择当前资源库中的槽位");
  return resource;
}
function classify(row: Row, target: Row | null, workspace: WorkspaceSnapshot) {
  if (!target) {
    const meta = structuredClone(row.originalMeta || row.meta);
    return {
      ...row,
      meta: { ...meta, entityId: meta.entityId ?? meta.heroId },
      target: null,
    };
  }
  if (target.temporary === true) return classifyImageRow(row, null);
  return classifyImageRow(row, targetResource(target, workspace));
}
function create(input: Row, workspace: WorkspaceSnapshot) {
  const paths: string[] = input.paths || [];
  if (paths.length > 10000) throw Error("单会话最多处理 10000 张图片");
  let rows: Row[] = [];
  if (input.queueId) {
    const preview = mockPackages(
      IPC.package_import_queue_preview,
      { args: { queueId: input.queueId } },
      workspace,
    ).value as { files: Row[] };
    rows.push(...preview.files);
  }
  const images = mockPackages(IPC.images_inspect, { paths }, workspace)
    .value as Row[];
  rows.push(
    ...images.map((image) =>
      classify(
        {
          ...image,
          meta: image.meta || structuredClone(image),
          previewUrl: image.previewUrl || image.path,
        },
        input.target || null,
        workspace,
      ),
    ),
  );
  // 旧包模拟使用 heroId；桌面会话 DTO 的分析行使用 entityId，在此边界归一。
  rows = rows.map((row) => ({
    ...row,
    meta: { ...row.meta, entityId: row.meta?.entityId ?? row.meta?.heroId },
  }));
  if (!rows.length || rows.length > 10000) throw Error("导入会话数量无效");
  if (new Set(rows.map((row) => row.id)).size !== rows.length)
    throw Error("导入来源包含重复条目");
  const session: ImportSession = {
    schema: 1,
    catalogRevision: null,
    id: crypto.randomUUID(),
    queueId: input.queueId || null,
    revision: 1,
    acceptedRevision: null,
    state: "review",
    createdAt: Math.floor(Date.now() / 1000),
    gameRoot: workspace.gameDir || "",
    gameIdentity: "browser-preview",
    apply: false,
    dropMode: !!input.dropMode,
    items: rows.map((row) => ({
      id: row.id,
      row: structuredClone(row),
      selected:
        row.status !== "duplicate" &&
        row.status !== "error" &&
        row.meta?.sectionKey !== "temporary",
      phase: "review",
      result: null,
    })),
  };
  refresh(session, workspace);
  store(workspace).set(session.id, structuredClone(session));
  return session;
}
function review(input: Row, workspace: WorkspaceSnapshot) {
  const session = load(workspace, input.id);
  binding(session, workspace);
  if (
    session.revision !== input.revision ||
    !["review", "interrupted"].includes(session.state)
  )
    throw Error("审查已过期或正在提交，请重新打开当前会话");
  const decisions = input.decisions as ImportDecision[];
  if (!Array.isArray(decisions) || decisions.length !== session.items.length)
    throw Error("审查项数量不完整");
  const choices = new Map(decisions.map((choice) => [choice.id, choice]));
  if (choices.size !== session.items.length) throw Error("审查包含重复条目");
  for (const item of session.items) {
    const choice = choices.get(item.id);
    if (!choice) throw Error("审查项身份不匹配");
    const oldTarget = item.row.target || null;
    const changedTarget =
      JSON.stringify(oldTarget) !== JSON.stringify(choice.target);
    if (
      item.phase === "completed" &&
      (changedTarget || item.selected !== choice.selected)
    )
      throw Error("已完成条目不能被重新归属或再次导入");
    if (choice.selected && item.row.status === "error")
      throw Error("存在无法校验的所选文件，请先重新识别");
    if (changedTarget) {
      if (!item.row.path) throw Error("加密包槽位不能通过图片归属改写");
      item.row = classify(item.row, choice.target, workspace);
      item.row.target = choice.target;
    }
    item.selected = choice.selected;
  }
  session.revision++;
  session.apply = !!input.apply;
  session.state = "review";
  session.acceptedRevision = input.accept ? session.revision : null;
  refresh(session, workspace);
  store(workspace).set(session.id, structuredClone(session));
  return session;
}
/** 与桌面相同的命令名、版本和逐项身份边界；包队列关闭后仍可读取会话的图片快照。 */
export function mockImportSessions(
  command: string,
  args: Row,
  workspace: WorkspaceSnapshot,
) {
  const input = args.args || args;
  let value: unknown;
  if (command === IPC.package_import_queue_preview_image) {
    const session = [...store(workspace).values()].find(
      (row) => active(row) && row.queueId === input.queueId,
    );
    if (!session) return { handled: false };
    const item = session.items.find((item) => item.id === input.itemId);
    if (!item) throw Error("候选不存在");
    value = item.row.previewUrl || item.row.meta?.previewUrl;
  } else if (command === IPC.import_sessions_list) {
    value = {
      sessions: [...store(workspace).values()]
        .filter(active)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((row) => ({
          id: row.id,
          state: row.state,
          createdAt: row.createdAt,
          total: row.items.length,
          completed: row.items.filter((item) => item.phase === "completed")
            .length,
        })),
      errors: [],
    };
  } else if (command === IPC.import_session_create)
    value = create(input, workspace);
  else if (command === IPC.import_session_review)
    value = review(input, workspace);
  else if (command === IPC.import_session_resume) {
    const session = load(workspace, input.id);
    if (!active(session)) throw Error("会话已经结束");
    binding(session, workspace);
    refresh(session, workspace);
    session.revision++;
    session.acceptedRevision = null;
    store(workspace).set(session.id, structuredClone(session));
    value = session;
  } else if (command === IPC.import_session_discard) {
    const session = load(workspace, input.id);
    session.state = "cancelled";
    session.acceptedRevision = null;
    store(workspace).set(session.id, session);
  } else return { handled: false };
  return { handled: true, value: structuredClone(value) };
}

/** 队列先检查取消再同步调用此入口；提交没有异步间隙，不会让已取消任务落入内存库。 */
export function executeMockImportSessionTask(
  kind: string,
  args: Row,
  workspace: WorkspaceSnapshot,
) {
  if (kind !== "import-session") throw Error("不支持的导入模拟任务");
  const session = load(workspace, args.id);
  binding(session, workspace);
  if (refresh(session, workspace)) {
    session.revision++;
    store(workspace).set(session.id, structuredClone(session));
    throw Error("来源或资源库状态已变化，请重新打开会话审查");
  }
  if (
    session.state !== "review" ||
    session.revision !== args.revision ||
    session.acceptedRevision !== args.revision
  )
    throw Error("导入建议尚未确认或已变化，请重新审查");
  if (
    !session.items.some((item) => item.selected && item.phase !== "completed")
  )
    throw Error("没有待提交的所选条目");
  session.state = "committing";
  // 先在独立副本演练全部选择，任一条目无效都不发布半份模拟资源库。
  const staged = structuredClone(workspace);
  const appliedSlots = new Set<string>();
  for (const item of session.items) {
    if (!item.selected || item.phase === "completed") continue;
    const row = item.row;
    if (
      !row.hash ||
      !row.meta?.sourceName ||
      !row.meta?.canonical ||
      !row.meta?.sectionKey ||
      !(row.previewUrl || row.path || row.meta.previewUrl)
    )
      throw Error("导入条目身份或图片来源无效，请重新分析");
    let resource = resourceFor(row, staged);
    const duplicate = !!resource?.files.some((file) => file.hash === row.hash);
    if (!duplicate) {
      if (!resource) {
        if (row.meta.sectionKey !== "temporary")
          throw Error("目标槽位已变化，请重新分析");
        resource = {
          ...staged.resources[0],
          key: row.meta.sectionKey + "/" + row.meta.canonical,
          entityId: row.meta.entityId,
          section: row.meta.sectionKey,
          canonical: row.meta.canonical,
          category: "temporary",
          entityName: "临时资源",
          sectionLabel: "未归属",
          resourceLabel: row.meta.sourceName,
          groupKey: "temporary",
          applicationSlot: "",
          originalUrl: null,
          originalStatus: "missing",
          files: [],
          activeHash: null,
          disabled: false,
        } as ResourceRecord;
        staged.resources.push(resource);
      }
      const first = resource.files.length === 0;
      resource.files.push({
        hash: row.hash,
        sourceName: row.meta.sourceName,
        path: row.previewUrl || row.path || row.meta.previewUrl,
      });
      // 同槽多候选均可入库；包应用与原生 apply_keys 一致，只采用首个新候选。
      const applyPackage =
        session.apply && !row.path && !appliedSlots.has(resource.key);
      if (
        applyPackage ||
        (session.dropMode && first && resource.section !== "temporary")
      ) {
        resource.activeHash = row.hash;
        resource.disabled = false;
        if (applyPackage) appliedSlots.add(resource.key);
      }
    }
    item.phase = "completed";
    item.result = { ok: true, duplicate, file: row.meta.sourceName };
  }
  session.state = "completed";
  session.acceptedRevision = null;
  workspace.resources = staged.resources;
  store(workspace).set(session.id, structuredClone(session));
  return structuredClone(session);
}
