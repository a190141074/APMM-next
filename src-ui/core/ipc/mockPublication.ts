// 仅在浏览器预览内保存副本；不调用桌面 IPC 或访问真实资源库目录。
import { IPC } from "./commands";
import type { PublicationImage } from "./generated/PublicationImage";
import type { WorkspaceSnapshot } from "./generated/WorkspaceSnapshot";
const images = new Map<string, string>();
export const previewPublicationImage = (hash: string) => images.get(hash.toLowerCase());
export const rememberPreviewPublicationImage = (hash: string, url: string) => { images.set(hash.toLowerCase(), url); };
export async function mockPublication(command: string, args: Record<string, any>, workspace: WorkspaceSnapshot) {
  if (command === IPC.publication_image) {
    const value = previewPublicationImage(args.sha256);
    if (!value) throw Error("预览图片不存在，请在当前页面重新添加");
    return { handled: true, value };
  }
  if (command !== IPC.publication_add_image) return { handled: false };
  if (!workspace.resources.some(row => row.files.some(file => file.path === args.path))) throw Error("请从预览资源库选择图片");
  const response = await fetch(args.path);
  if (!response.ok) throw Error("预览图片读取失败");
  const source = await response.blob();
  if (source.size > 32 * 1024 * 1024) throw Error("预览源图过大");
  const bitmap = await createImageBitmap(source);
  let blob: Blob;
  try {
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw Error("预览图片处理不可用");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(Error("预览生成失败")), "image/png"));
  } finally { bitmap.close(); }
  if (blob.size > 2 * 1024 * 1024) throw Error("预览副本超过 2 MiB");
  const buffer = await blob.arrayBuffer();
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", buffer))].map(byte => byte.toString(16).padStart(2, "0")).join("");
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(Error("图片编码失败")); reader.readAsDataURL(blob);
  });
  rememberPreviewPublicationImage(hash, url);
  const value: PublicationImage = { name: "preview.png", sha256: hash, bytes: buffer.byteLength };
  return { handled: true, value };
}
