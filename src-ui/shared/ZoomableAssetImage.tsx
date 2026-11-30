// 文件选择器缩略图只读显示原资源，放大预览使用独立的平移缩放视图。
import { useState } from "react";
import { useImage } from "../hooks/useApp";
import { AssetImage, Modal } from "./Ui";
import { PanZoomImage } from "./PanZoomImage";

export function ZoomableAssetImage({
  path,
  label,
  className = "",
}: {
  path?: string | null;
  label: string;
  className?: string;
}) {
  const image = useImage();
  const source = image(path);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={`zoomable-asset-thumb ${className}`}
        disabled={!source}
        aria-label={`放大${label}`}
        title={source ? `预览${label}` : `${label}预览不可用`}
        onClick={() => setOpen(true)}
      >
        <AssetImage path={path} label={label} />
      </button>
      {open && (
        <Modal
          open
          wide
          className="image-preview-dialog"
          title={label}
          onClose={() => setOpen(false)}
        >
          <PanZoomImage path={path} label={label} />
        </Modal>
      )}
    </>
  );
}
