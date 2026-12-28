// 输入框、待发队列和历史消息共用的附件显示。
import { FileCodeIcon, FileIcon as GenericFileIcon, FileImageIcon, FileTextIcon, FileXlsIcon, FileZipIcon } from "@/components/ui/icons.gen";
import { t } from "@/i18n";
import type { InputAttachment } from "@/state/attachments";

/** 界面能直接显示的图片。HEIC、TIFF 等按普通文件处理。 */
export const isImage = ({ mimeType }: InputAttachment) => /^image\/(png|jpeg|gif|webp|avif|bmp|svg\+xml)$/.test(mimeType);

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb < 1000 ? `${Math.round(kb)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

/** 没有文字时代替消息内容的一句话。 */
export function attachmentLabel(attachments: readonly InputAttachment[] = []): string {
  const [first] = attachments;
  if (!first) return "";
  return attachments.length === 1 ? first.name : t("attach.several", { name: first.name, count: attachments.length });
}

export function FileIcon({ file, className }: { file: InputAttachment; className?: string }) {
  const extension = file.name.split(".").at(-1)!.toLowerCase();
  const Icon = file.mimeType.startsWith("image/") ? FileImageIcon
    : /^(zip|gz|tgz|tar|7z|rar)$/.test(extension) ? FileZipIcon
    : /^(csv|tsv|xlsx?|numbers)$/.test(extension) ? FileXlsIcon
    : /^(jsx?|tsx?|json|py|go|rs|java|c|h|cpp|swift|kt|rb|sh|css|html|xml|ya?ml|toml|sql)$/.test(extension) ? FileCodeIcon
    : /^(txt|md|pdf|docx?|pages|rtf|log)$/.test(extension) ? FileTextIcon : GenericFileIcon;
  return <Icon aria-hidden className={className} />;
}
