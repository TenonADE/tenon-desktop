import { useEffect, useMemo, useState } from "react";
import type { ProjectImageBackground } from "@tenonade/protocol";
import { CropArea, ZoomSlider } from "@/components/crop";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { drawCrop, imageTransparency, projectCrop, type CropView } from "@/lib/avatar-image";
import { previewFill } from "@/lib/project-avatar";

export interface ProjectPhoto {
  image: ImageBitmap;
  view: CropView;
  transparent: boolean;
}

export function preparePhoto(image: ImageBitmap, saved = false): ProjectPhoto {
  const transparent = imageTransparency(image);
  return { image, transparent, view: projectCrop(image, transparent, saved) };
}

/** 已保存的是完成裁剪的方图。只改衬底时不重新编码。 */
export function useSavedPhoto(url?: string) {
  const [photo, setPhoto] = useState<ProjectPhoto & { url: string }>();
  useEffect(() => {
    if (!url) return;
    let current = true;
    let bitmap: ImageBitmap | undefined;
    const image = new Image();
    image.src = url;
    void image.decode().then(() => createImageBitmap(image)).then(result => {
      if (!current) return result.close();
      bitmap = result;
      setPhoto({ ...preparePhoto(result, true), url });
    }).catch(() => {
      // 旧图无法解码时仍允许换图或恢复默认头像。
    });
    return () => { current = false; bitmap?.close(); };
  }, [url]);
  return photo && photo.url === url ? photo : undefined;
}

/** 拖动期间只画小预览，保存时再把最终构图压到协议上限。 */
export function usePhotoPreview(photo?: ProjectPhoto) {
  return useMemo(() => {
    if (!photo) return;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    drawCrop(canvas.getContext("2d")!, photo.image, photo.view, canvas.width);
    return canvas.toDataURL();
  }, [photo]);
}

export function ProjectCrop({ photo, background, onView, onPick, onRemove }: {
  photo: ProjectPhoto; background?: ProjectImageBackground | null; onView(view: CropView): void;
  onPick(): void; onRemove(): void;
}) {
  const t = useT();
  return (
    <div className="flex items-center gap-5">
      <CropArea {...photo} width={172} height={114} background={photo.transparent ? previewFill(background) : undefined} onChange={onView} />
      <div className="min-w-0 flex-1">
        <div className="mb-2 flex items-center gap-3 text-fg-muted">
          <span className="shrink-0">{t("avatar.zoom")}</span>
          <ZoomSlider {...photo} className="w-0 min-w-0 flex-1" onChange={onView} />
        </div>
        <p className="mb-2 text-meta text-fg-subtle">{t("project.cropHint")}</p>
        <div className="flex flex-wrap gap-1">
          <Button size="sm" onClick={onPick}>{t("project.changeImage")}</Button>
          <Button size="sm" variant="ghost" className="text-link" onClick={onRemove}>{t("common.remove")}</Button>
        </div>
      </div>
    </div>
  );
}
