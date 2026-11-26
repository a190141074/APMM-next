// 作者预览仅在当前页面维护草稿、图片引用与导出记录，不写入本地作者目录。
import {
  previewPublicationImage,
  rememberPreviewPublicationImage,
} from "./mockPublication";
import type { Provenance } from "./generated/Provenance";
import { IPC } from "./commands";
import type { AuthorDraft } from "./generated/AuthorDraft";
import type { AuthorFile } from "./generated/AuthorFile";
import type { AuthorState } from "./generated/AuthorState";
import type { AuthorPreview } from "./generated/AuthorPreview";
import type { PublicationPart } from "./generated/PublicationPart";
import type { WorkspaceSnapshot } from "./generated/WorkspaceSnapshot";

const states = new WeakMap<WorkspaceSnapshot, AuthorState>();
const previews = new WeakMap<WorkspaceSnapshot, Map<string, AuthorPreview>>();
const exported = new WeakMap<WorkspaceSnapshot, Set<string>>();

// 与公开资料契约一致，保存时就检查结构和归属；预检仍从已保存状态读取。
function validatePublication(
  draft: AuthorDraft,
  inheritedFiles: AuthorFile[] | { partId: string }[] = [],
) {
  const { metadata, files, images } = draft;
  const parts: PublicationPart[] = metadata.parts || [];
  const size = (text: string) => new TextEncoder().encode(text).length;
  if (size(metadata.readme || "") > 32768)
    throw Error("使用说明最多 32768 UTF-8 字节");
  if (size(JSON.stringify(metadata)) > 256 * 1024)
    throw Error("作品资料超过 256 KiB");
  if (images.length > 7) throw Error("最多一张封面和六张附图");
  if (parts.length > 32) throw Error("最多支持 32 个子包");
  const ids = new Set<string>();
  for (const part of parts) {
    if (
      !/^[A-Za-z0-9_-]{1,64}$/.test(part.id) ||
      ids.has(part.id) ||
      !part.title.trim() ||
      [...part.title].length > 120 ||
      size(part.description) > 2048
    )
      throw Error("子包编号、标题或说明无效，编号不能重复");
    ids.add(part.id);
  }
  for (const part of parts) {
    let cursor = part;
    const visited = new Set<string>();
    while (cursor.parentId) {
      if (visited.has(cursor.id)) throw Error("子包层级不能形成循环");
      visited.add(cursor.id);
      const parent = parts.find((p) => p.id === cursor.parentId);
      if (!parent) throw Error("子包的上级不存在");
      cursor = parent;
    }
  }
  if (
    [...files, ...inheritedFiles].some(
      (file) => file.partId && !ids.has(file.partId),
    )
  )
    throw Error("资源所归属的子包不存在，请先重新分配资源");
  if (images.some((image) => image.partId || image.canonical))
    throw Error("作品图片附件不能归属载荷槽位或子包");
  if (
    new Set([...files, ...images].map((file) => file.id)).size !==
    files.length + images.length
  )
    throw Error("草稿文件不能重复引用");
}

// 多个来源的非空资料必须一致；先检查临时草稿，再整体接纳，失败不留下半次修改。
function reusePublication(row: AuthorDraft, sources: Provenance[]) {
  const metadata = row.metadata;
  for (const key of [
    "author",
    "artist",
    "sourceUrl",
    "version",
    "authorUrls",
    "artistUrls",
  ] as const) {
    const values = sources
      .map((source) => source[key])
      .filter((value) => value?.length);
    if (new Set(values.map((value) => JSON.stringify(value))).size > 1)
      throw Error("所选资源的署名或版本资料冲突，请分开复用");
    if (!metadata[key].length && values.length)
      (metadata as any)[key] = structuredClone(values[0]);
  }
  const publications = sources
    .map((source) => source.publication)
    .filter((value) => value != null);
  if (new Set(publications.map((value) => JSON.stringify(value))).size > 1)
    throw Error("所选资源来自不同作品资料，请分开复用");
  const info = publications[0];
  if (!info) return;
  if (
    metadata.parts.length &&
    info.parts.length &&
    JSON.stringify(metadata.parts) !== JSON.stringify(info.parts)
  )
    throw Error("来源子包树与草稿不同，请使用空白草稿复用");
  for (const key of ["title", "description", "readme"] as const)
    if (!metadata[key].trim()) metadata[key] = info[key];
  if (!metadata.parts.length) metadata.parts = structuredClone(info.parts);
  if (!row.images.length)
    row.images = info.images.map((image) => {
      if (!previewPublicationImage(image.sha256))
        throw Error("来源作品图片暂不可用");
      return {
        id: crypto.randomUUID(),
        sourceName: image.name,
        sha256: image.sha256,
        bytes: image.bytes,
        canonical: "",
        partId: "",
      };
    });
}

/** 草稿修订与删除遵守桌面协议，避免演示流程掩盖迟到保存问题。 */
export function mockAuthor(
  command: string,
  args: Record<string, any>,
  workspace: WorkspaceSnapshot,
) {
  if (!command.startsWith("author_")) return { handled: false };
  let state = states.get(workspace);
  if (!state)
    states.set(workspace, (state = { drafts: [], works: [], receipts: [] }));
  if (!previews.has(workspace)) previews.set(workspace, new Map());
  if (!exported.has(workspace)) exported.set(workspace, new Set());
  const snapshots = previews.get(workspace)!;
  const draft = () => {
    const value = state!.drafts.find(
      (row) => row.id === (args.id || args.draft?.id),
    );
    if (!value) throw Error("草稿不存在");
    return value;
  };
  const touched = (value: AuthorDraft) => {
    value.revision += 1;
    value.updatedAt = Math.floor(Date.now() / 1000);
    return value;
  };
  const files = (
    paths: string[],
    previewImage = false,
    selection?: Array<{ path: string; canonical: string }>,
    rejectAmbiguity = false,
  ): AuthorFile[] =>
    paths.map((path, index) => {
      const canonical = selection?.[index]?.canonical;
      const matches = workspace.resources.filter(
        (resource) =>
          (!selection || resource.canonical === canonical) &&
          resource.files.some((file) => file.path === path),
      );
      if (
        rejectAmbiguity &&
        !selection &&
        new Set(matches.map((resource) => resource.canonical)).size > 1
      )
        throw Error("所选文件被多个槽位引用，请从资源树明确选择槽位");
      const resource = matches[0];
      const file = resource?.files.find((f) => f.path === path);
      if (!resource || !file)
        throw Error(
          selection ? "所选文件及槽位已不在资源库中" : "请从预览资源库选择图片",
        );
      rememberPreviewPublicationImage(file.hash, path);
      return {
        id: crypto.randomUUID(),
        sourceName: previewImage ? "preview.png" : file.sourceName,
        canonical:
          previewImage || !resource.applicationSlot ? "" : resource.canonical,
        sha256: file.hash,
        bytes: 0,
        partId: previewImage ? "" : file.info?.provenance.partId || "",
      };
    });
  const preflight = () => {
    const value = draft();
    const meta = value.metadata;
    validatePublication(
      value,
      value.metadataOnly
        ? state!.works.find((work) => work.id === value.workId)?.published
            ?.files || []
        : [],
    );
    if (!meta.title.trim() || !meta.description.trim() || !meta.version.trim())
      throw Error("请补全名称、简介、版本，并检查资料长度");
    if (
      [...meta.title].length > 120 ||
      [...meta.description].length > 10000 ||
      [...meta.author].length > 120 ||
      [...meta.artist].length > 120 ||
      [...meta.category].length > 64 ||
      new TextEncoder().encode(meta.version).length > 64 ||
      new TextEncoder().encode(meta.gameVersion).length > 256 ||
      new TextEncoder().encode(meta.changeNote).length > 16000
    )
      throw Error("请补全名称、简介、版本，并检查资料长度");
    if (meta.authorUrls.length > 8 || meta.artistUrls.length > 8)
      throw Error("作者和画师各最多填写 8 个链接");
    if (
      !value.metadataOnly &&
      (!value.files.length || value.files.length > 512)
    )
      throw Error("请选择 1 至 512 个资源");
    if (
      !value.metadataOnly &&
      value.files.some(
        (file) =>
          !file.canonical ||
          !workspace.resources.some(
            (resource) => resource.canonical === file.canonical,
          ),
      )
    )
      throw Error("请先为所有资源完成分类");
    if (
      value.metadataOnly &&
      !state!.works.find((work) => work.id === value.workId)?.published
    )
      throw Error("作品发布后才可仅更新资料");
    if (
      meta.tags.length > 16 ||
      meta.tags.some((tag) => !tag.trim() || [...tag].length > 24) ||
      new Set(meta.tags.map((tag) => tag.toLowerCase())).size !==
        meta.tags.length
    )
      throw Error("标签不能重复、为空或超出数量和长度限制");
    for (const link of [
      ...meta.authorUrls,
      ...meta.artistUrls,
      ...(meta.sourceUrl ? [meta.sourceUrl] : []),
    ]) {
      const url = new URL(link);
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        link !== link.trim() ||
        new TextEncoder().encode(link).length > 2048 ||
        /[\u0000-\u001f\u007f]/.test(link)
      )
        throw Error("链接须为不含登录凭据的 HTTPS 网址");
    }
    if (!value.workId) {
      value.workId = crypto.randomUUID();
      state!.works.push({
        id: value.workId,
        title: value.metadata.title,
        revision: 0,
        published: null,
      });
      touched(value);
    }
    const signature = JSON.stringify(value);
    const previous = [...snapshots.values()].find(
      (entry) => JSON.stringify(entry.draft) === signature,
    );
    if (previous) return previous;
    const preview: AuthorPreview = {
      id: crypto.randomUUID(),
      draft: structuredClone(value),
      bytes: 0,
      added: value.metadataOnly ? [] : value.files.map((f) => f.sourceName),
      changed: [],
      removed: [],
      metadataChanged: true,
    };
    snapshots.set(preview.id, preview);
    return preview;
  };
  let value: unknown;
  if (command === IPC.author_state || command === IPC.author_refresh)
    value = state;
  else if (command === IPC.author_service)
    value = {
      available: false,
      message: "浏览器预览：草稿与导出仅在当前页面模拟。",
    };
  else if (command === IPC.author_new) {
    const row: AuthorDraft = {
      id: crypto.randomUUID(),
      revision: 0,
      workId: args.workId || null,
      metadata: {
        title: "",
        author: "",
        artist: "",
        authorUrls: [],
        artistUrls: [],
        sourceUrl: "",
        description: "",
        readme: "",
        parts: [],
        category: "",
        tags: [],
        version: "",
        gameVersion: "",
        changeNote: "",
      },
      files: [],
      images: [],
      metadataOnly: false,
      updatedAt: Math.floor(Date.now() / 1000),
    };
    if (args.workId) {
      const work = state.works.find((work) => work.id === args.workId);
      if (!work) throw Error("请先导入该作品的投稿包");
      if (work.published) {
        const { published } = work;
        for (const key of Object.keys(row.metadata) as Array<
          keyof typeof row.metadata
        >) {
          if (key !== "tags" && key !== "changeNote")
            (row.metadata as any)[key] = structuredClone(
              published[key] ?? row.metadata[key],
            );
        }
        row.metadata.tags = published.tags.map((tag) => tag.name);
        row.metadataOnly = true;
      }
    }
    state.drafts.push(row);
    value = row;
  } else if (command === IPC.author_delete_draft) {
    draft();
    state.drafts = state.drafts.filter((row) => row.id !== args.id);
  } else if (command === IPC.author_save) {
    const row = draft();
    if (row.revision !== args.draft.revision)
      throw Error("草稿修订已改变，请重新加载");
    const input = args.draft as AuthorDraft;
    validatePublication(
      input,
      input.metadataOnly
        ? state.works.find((work) => work.id === input.workId)?.published
            ?.files || []
        : [],
    );
    for (const file of input.files) {
      if (!row.files.some((current) => current.id === file.id))
        throw Error("草稿文件不存在");
      if (
        file.canonical &&
        !workspace.resources.some(
          (resource) => resource.canonical === file.canonical,
        )
      )
        throw Error("资源分类无效");
    }
    if (input.images.length > 7) throw Error("最多一张封面和六张附图");
    const retainedImages = input.images.map((image) => {
      const current = row.images.find((current) => current.id === image.id);
      if (!current) throw Error("预览图不存在");
      return current;
    });
    if (
      new Set(retainedImages.map((image) => image.id)).size !==
      retainedImages.length
    )
      throw Error("预览图不能重复引用");
    row.metadata = structuredClone(input.metadata);
    row.metadataOnly = input.metadataOnly;
    row.files = row.files
      .filter((file) => input.files.some((next) => next.id === file.id))
      .map((file) => ({
        ...file,
        canonical: input.files.find((next) => next.id === file.id)!.canonical,
        partId: input.files.find((next) => next.id === file.id)!.partId || "",
      }));
    row.images = retainedImages;
    value = touched(row);
  } else if (
    command === IPC.author_add_library ||
    command === IPC.author_add_source
  ) {
    const row = draft();
    const count = args.selection?.length ?? args.paths?.length;
    if (command === IPC.author_add_library && (!count || count > 512))
      throw Error("请选择 1 至 512 个资源");
    const paths =
      command === IPC.author_add_source &&
      !args.preview &&
      args.path?.startsWith("preview://samples/")
        ? workspace.resources
            .flatMap((resource) => resource.files.map((file) => file.path))
            .slice(0, 6)
        : args.selection?.map((item: { path: string }) => item.path) ||
          args.paths || [args.path];
    const added = files(
      paths,
      !!args.preview,
      args.selection,
      command === IPC.author_add_library,
    );
    const next = structuredClone(row);
    if (!args.preview) {
      const sources: Provenance[] = paths.flatMap(
        (path: string, index: number) => {
          const canonical = args.selection?.[index]?.canonical;
          const file = workspace.resources
            .filter(
              (resource) => !args.selection || resource.canonical === canonical,
            )
            .flatMap((resource) => resource.files)
            .find((file) => file.path === path);
          return file?.info?.provenance ? [file.info.provenance] : [];
        },
      );
      reusePublication(next, sources);
    }
    const target = args.preview ? next.images : next.files;
    if (target.length + added.length > (args.preview ? 7 : 512))
      throw Error(
        args.preview ? "最多一张封面和六张附图" : "草稿资源数或大小超限",
      );
    target.push(...added);
    validatePublication(next);
    Object.assign(row, next);
    value = touched(row);
  } else if (command === IPC.author_set_cover) {
    const row = draft();
    if (row.revision !== args.revision)
      throw Error("草稿修订已改变，请重新加载");
    row.images = [...files([args.path], true), ...row.images.slice(1)];
    value = touched(row);
  } else if (command === IPC.author_image) {
    value = previewPublicationImage(args.sha256);
    if (!value) throw Error("预览图片不存在");
  } else if (command === IPC.author_preflight) value = preflight();
  else if (command === IPC.author_export) {
    const preview = snapshots.get(args.id);
    if (!preview) throw Error("投稿快照不存在，请重新预检");
    if (exported.get(workspace)!.has(args.destination))
      throw Error("目标已存在或无法创建");
    exported.get(workspace)!.add(args.destination);
    if (!state.receipts.some((receipt) => receipt.id === args.id))
      state.receipts.push({
        id: args.id,
        workId: preview.draft.workId!,
        draftId: preview.draft.id,
        snapshotHash: "preview-only",
        status: "exported",
        message: `预览模拟导出：${args.destination}，未生成实际文件。`,
        createdAt: Math.floor(Date.now() / 1000),
      });
  } else throw Error("此作者操作请在桌面应用中执行");
  return { handled: true, value: structuredClone(value) };
}
