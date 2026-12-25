// 带搜索框的列表弹窗，命令面板和浏览记录共用。内容放在 Autocomplete.Root 里。
import { Autocomplete } from "@base-ui/react/autocomplete";
import { Dialog } from "@base-ui/react/dialog";
import { MagnifyingGlassIcon, PlugsIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { joinList, useT } from "@/i18n";
import { useApp } from "@/state/store";
import { Kbd } from "./kbd";

export const searchList = "max-h-[min(420px,50vh)] scroll-py-1.5 overflow-y-auto p-1.5 empty:hidden";
export const searchItem =
  "flex h-9 cursor-default items-center gap-2.5 rounded-md px-2.5 text-fg-body outline-none data-highlighted:bg-hover data-highlighted:text-fg";

export function SearchField({ label, placeholder }: { label: string; placeholder: string }) {
  return (
    <div className="flex h-12 items-center gap-2.5 border-b border-line-subtle px-4.5">
      <MagnifyingGlassIcon aria-hidden className="size-icon-toolbar shrink-0 text-fg-muted" />
      <Autocomplete.Input
        aria-label={label} placeholder={placeholder}
        className="min-w-0 flex-1 bg-transparent text-title font-normal text-fg outline-none placeholder:text-fg-subtle"
      />
    </div>
  );
}

/** hint 说明能搜什么，省略时只提示换个词。 */
export function SearchEmpty({ show, hint }: { show: boolean; hint?: string }) {
  const t = useT();
  return <Autocomplete.Empty className="px-4.5 py-7 text-center text-fg-subtle empty:hidden">{show && (hint ?? t("palette.empty"))}</Autocomplete.Empty>;
}

/** 列表下面写明哪些电脑没搜全，hostIds 为空时不显示。连上后由调用方补搜。 */
export function SearchMissing({ hostIds }: { hostIds: string[] }) {
  const t = useT();
  const names = useApp(useShallow((state) => hostIds.map((id) => state.hosts[id]?.name ?? "")));
  return (
    <p role="status" className="flex items-start gap-2 border-t border-line-subtle px-4.5 py-2 text-meta text-fg-muted empty:hidden">
      {names.length > 0 && <><PlugsIcon aria-hidden className="mt-0.5 size-icon shrink-0" />{t("palette.missing", { names: joinList(names) })}</>}
    </p>
  );
}

function Hint({ keys, children }: { keys: string[]; children: ReactNode }) {
  return <span className="flex items-center gap-1">{keys.map((key) => <Kbd key={key}>{key}</Kbd>)}<span className="ml-0.5">{children}</span></span>;
}

export function SearchHints() {
  const t = useT();
  return (
    <div className="flex h-9.5 items-center gap-3.5 border-t border-line-subtle px-4.5 text-meta text-fg-subtle">
      <Hint keys={["↑", "↓"]}>{t("palette.hintSelect")}</Hint>
      <Hint keys={["↵"]}>{t("palette.hintOpen")}</Hint>
      <Hint keys={["Esc"]}>{t("palette.hintClose")}</Hint>
    </div>
  );
}

export function SearchDialog({ label, open, onOpenChange, children }: {
  label: string; open: boolean; onOpenChange(open: boolean): void; children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-overlay transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Dialog.Popup
          aria-label={label}
          className="no-drag fixed top-[min(12vh,96px)] left-1/2 z-50 w-[min(600px,calc(100vw-40px))] -translate-x-1/2 overflow-hidden rounded-xl bg-raised shadow-2 outline-none transition-[opacity,transform] data-[ending-style]:-translate-y-1.5 data-[ending-style]:scale-98 data-[ending-style]:opacity-0 data-[starting-style]:-translate-y-1.5 data-[starting-style]:scale-98 data-[starting-style]:opacity-0"
        >
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
