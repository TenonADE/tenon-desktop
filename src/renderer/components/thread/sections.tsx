// 步骤展开后的内容：命令、输出和改动分段显示，各自可以复制。
import { ImagePreview } from "./image-preview";
import type { DiffContent } from "@tenonade/protocol";
import { CheckIcon, CopyIcon } from "@phosphor-icons/react";
import { useEffect, useState, type ReactNode } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { toastError } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { diffLines, diffText, type ToolSection } from "@/lib/tool-output";
import { useT } from "@/i18n";

export function CopyButton({ text, label, className }: { text: string; label?: string; className?: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const name = copied ? t("steps.copied") : (label ?? t("steps.copy"));
  return (
    <Tooltip content={name}>
      <button
        type="button"
        aria-label={name}
        onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true), () => toastError(t("common.copyFailed")))}
        className={cn(
          "grid size-6 shrink-0 place-items-center rounded-md text-fg-muted transition-colors hover:bg-hover hover:text-fg [&_svg]:size-icon",
          className,
        )}
      >
        {copied ? <CheckIcon className="text-status-success" /> : <CopyIcon />}
      </button>
    </Tooltip>
  );
}

export function Section({ label, copy, children }: { label: ReactNode; copy?: string; children: ReactNode }) {
  return (
    <section>
      <div className="flex h-button-sm items-center text-meta text-fg-subtle">
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {copy && <CopyButton text={copy} />}
      </div>
      {children}
    </section>
  );
}

export const preClass =
  "selectable max-h-[220px] overflow-auto font-mono text-code break-words whitespace-pre-wrap text-fg-body";

const LINE_CLASS = {
  "+": "bg-status-success-surface",
  "-": "bg-status-error-surface",
  "@": "text-fg-subtle",
};

/** 按增删着色的改动，超过 220px 在内部滚动。 */
export function DiffView({ diff }: { diff: DiffContent }) {
  const t = useT();
  return (
    <div className="selectable max-h-[220px] overflow-auto rounded-md in-[.tn-sub]:rounded-sm bg-code-surface py-2 font-mono text-code text-fg-body">
      <div className="w-max min-w-full">
        {diffLines(diff).map((line, at) => (
          <div key={at} className={cn("flex px-3 whitespace-pre", LINE_CLASS[line.mark])}>
            <span aria-hidden className="w-[5ch] shrink-0 text-fg-subtle select-none">{line.number}</span>
            {line.mark !== "@" && <span className="w-[2ch] shrink-0 text-fg-subtle">{line.mark}</span>}
            <span>{line.text}</span>
          </div>
        ))}
        {diff.truncated && <div className="px-3 text-fg-subtle">{t("steps.truncated")}</div>}
      </div>
    </div>
  );
}

/** 增删行数，为零的不显示。 */
export function DiffCount({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span className="shrink-0 tabular-nums empty:hidden">
      {additions > 0 && <span className="text-status-success">+{additions}</span>}
      {additions > 0 && deletions > 0 && " "}
      {deletions > 0 && <span className="text-status-error">−{deletions}</span>}
    </span>
  );
}

export function ToolSections({ sections, path }: { sections: ToolSection[]; path(path: string): ReactNode }) {
  const t = useT();
  return sections.map((section, at) => {
    switch (section.type) {
      case "memory":
        return (
          <Section key={at} copy={section.text} label={section.id}>
            <div className="selectable max-h-[220px] overflow-auto text-body break-words whitespace-pre-wrap text-fg-body">{section.text}</div>
            {section.projectId && <div className="selectable mt-1 text-meta break-all text-fg-subtle">{section.projectId}</div>}
          </Section>
        );
      case "command":
        return (
          <Section key={at} copy={section.text} label={section.cwd ? `${t("steps.command")} · ${section.cwd}` : t("steps.command")}>
            <pre className={preClass}>{section.text}</pre>
          </Section>
        );
      case "output":
        return (
          <Section
            key={at} copy={section.text}
            label={section.exitCode === undefined ? t("steps.output") : `${t("steps.output")} · ${t("tool.exitCode", { code: section.exitCode })}`}
          >
            {section.text && <pre className={preClass}>{section.text}</pre>}
          </Section>
        );
      case "diff":
        return (
          <Section
            key={at} copy={diffText(section.diff)}
            label={<>{path(section.diff.path)} <DiffCount additions={section.diff.additions} deletions={section.diff.deletions} /></>}
          >
            <div className="-mx-3"><DiffView diff={section.diff} /></div>
          </Section>
        );
      case "image":
        return <ImagePreview key={at} name={section.name} itemId={section.itemId} contentIndex={section.contentIndex} />;
      case "link":
        return (
          <div key={at} className="selectable py-1 text-meta break-all">{t("tool.link", { title: section.link.title, uri: section.link.uri })}</div>
        );
    }
  });
}
