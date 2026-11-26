// 作品资料可分享，当前候选归属与子包树一起保存；本机备注仍由原信息编辑器管理。
import { useState } from "react";
import type { CandidateInfo } from "../core/ipc/generated/CandidateInfo";
import type { PublicationInfo } from "../core/ipc/generated/PublicationInfo";
import { publicationService } from "../core/services/publication";
import { appService } from "../core/services/app";
import { errorText } from "../core/domain/resources";
import { ThemedSelect } from "../shared/ThemedSelect";
import { PublicationDetails } from "../shared/PublicationDetails";
import { PublicationPartsEditor } from "../shared/PublicationPartsEditor";
import "../candidate-publication.css";

const emptyPublication = (): PublicationInfo => ({ title: "", description: "", readme: "", parts: [], images: [] });

export function CandidatePublicationEditor({ info, onChange, disabled, onBusyChange }: {
  info: CandidateInfo; onChange: (info: CandidateInfo) => void; disabled: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const publication = info.provenance.publication;
  const set = (value: PublicationInfo, partId = info.provenance.partId) =>
    onChange({ ...info, provenance: { ...info.provenance, publication: value, partId } });
  async function addImage() {
    if (disabled || adding || !publication) return;
    setAdding(true); onBusyChange?.(true); setError("");
    try {
      const picked = await appService.chooseFiles("images");
      const paths = typeof picked === "string" ? [picked] : picked || [];
      if (!paths.length) return;
      if (publication.images.length + paths.length > 7) throw Error("最多一张封面和六张附图");
      const images = [];
      for (const path of paths) images.push(await publicationService.addImage(path));
      set({ ...publication, images: [...publication.images, ...images] });
    } catch (error) { setError(errorText(error)); }
    finally { setAdding(false); onBusyChange?.(false); }
  }
  if (!publication) return <section className="candidate-publication-editor">
    <button className="button" disabled={disabled} onClick={() => set(emptyPublication(), "")}>添加作品说明、附图与子包</button>
  </section>;
  const locked = disabled || adding;
  return <section className="candidate-publication-editor" aria-label="可分享作品资料">
    <PublicationDetails info={publication} partId={info.provenance.partId} />
    <details>
      <summary>编辑作品资料</summary>
      <p>这些资料随 Mod 包分享，并可从资源库复用到作者模式。修改保存在当前候选；同一作品的其他候选保留各自资料。</p>
      <label className="field">作品标题<input value={publication.title} maxLength={120} disabled={locked} onChange={e => set({ ...publication, title: e.target.value })} /></label>
      <label className="field">作品简介<textarea value={publication.description} maxLength={10000} disabled={locked} onChange={e => set({ ...publication, description: e.target.value })} /></label>
      <label className="field">详细说明 / README<textarea value={publication.readme} disabled={locked} onChange={e => set({ ...publication, readme: e.target.value })} /><small>{new TextEncoder().encode(publication.readme).length} / 32768 字节；按纯文本显示。</small></label>
      <PublicationPartsEditor parts={publication.parts} onChange={parts => set({ ...publication, parts })} disabled={locked} inUseIds={[info.provenance.partId].filter(Boolean)} />
      <label className="field">当前 Mod 所属子包<ThemedSelect label="当前 Mod 所属子包" value={info.provenance.partId} onValueChange={partId => set(publication, partId)} disabled={locked} options={[{value:"", label:"主包"}, ...publication.parts.map(part => ({value:part.id, label:part.title}))]} /></label>
      <div className="publication-image-editor" aria-label="作品图片顺序">
        {publication.images.map((image, index) => <div className="publication-image-order" key={image.sha256 + ":" + index}>
          <span>{index === 0 ? "封面" : "附图 " + index} · {image.name}</span>
          {index > 0 && <button type="button" className="text-button" disabled={locked} onClick={() => set({...publication, images:[image, ...publication.images.filter((_,i)=>i!==index)]})}>设为封面</button>}
          <button type="button" className="text-button" disabled={locked} onClick={() => set({...publication, images:publication.images.filter((_,i)=>i!==index)})}>移除图片 {index + 1}</button>
        </div>)}
        <button type="button" className="button" disabled={locked || publication.images.length >= 7} onClick={() => void addImage()}>{adding ? "正在添加图片…" : "添加作品图片"}</button>
      </div>
      {error && <p role="alert">{error}</p>}
    </details>
  </section>;
}
