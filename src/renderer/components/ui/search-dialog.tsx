// 带搜索框的列表弹窗，命令面板和浏览记录共用。内容放在 Autocomplete.Root 里。
import { Autocomplete } from "@base-ui/react/autocomplete";
import { Dialog } from "@base-ui/react/dialog";
import { MagnifyingGlassIcon, PlugsIcon, type Icon as IconType } from "@/components/ui/icons.gen";
import type { ReactNode, Ref } from "react";
import { useShallow } from "zustand/react/shallow";
import { joinList, useT } from "@/i18n";
import { inputContent, inputRow } from "./field";
import { useApp } from "@/state/store";
import { Kbd } from "./kbd";
import { Spinner } from "./spinner";

export const searchList = "max-h-[min(420px,50vh)] scroll-py-1.5 overflow-y-auto p-1.5 empty:hidden";
export const searchItem =
  "flex h-9 cursor-default items-center gap-2.5 rounded-md px-2.5 text-fg-body outline-none data-highlighted:bg-hover data-highlighted:text-fg";

/** busy 时放大镜换成转圈，不占地方。 */
export function SearchField({ label, placeholder, busy, ref, children }: {
  label: string; placeholder: string; busy?: boolean; ref?: Ref<HTMLInputElement>; children?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2.5 p-2.5 pb-1">
      <div className={`${inputRow} h-[calc(var(--tn-size-button)+4px)] flex-1 gap-2.5 px-2.5`}>
        <span className="grid size-icon-toolbar shrink-0 place-items-center text-fg-muted">
          {busy ? <Spinner /> : <MagnifyingGlassIcon aria-hidden className="size-icon-toolbar" />}
        </span>
        <Autocomplete.Input
          ref={ref} autoFocus
          aria-label={label} placeholder={placeholder}
          className={`${inputContent} text-title font-normal`}
        />
      </div>
      {children}
    </div>
  );
}

/** hint 说明能搜什么，省略时只提示换个词。 */
export function SearchEmpty({ show, hint }: { show: boolean; hint?: string }) {
  const t = useT();
  return <Autocomplete.Empty className="px-4.5 py-7 text-center text-balance text-fg-subtle empty:hidden">{show && (hint ?? t("palette.empty"))}</Autocomplete.Empty>;
}

/** 列表下面的一行说明，没有内容时不显示。 */
export function SearchNote({ icon: Icon, children }: { icon: IconType; children: ReactNode }) {
  return (
    <p role="status" className="flex items-start gap-2 border-t border-line-subtle px-4.5 py-2 text-meta text-fg-muted empty:hidden">
      {children && <><Icon aria-hidden className="mt-0.5 size-icon shrink-0" />{children}</>}
    </p>
  );
}

/** 列表下面写明哪些电脑没搜全，hostIds 为空时不显示。连上后由调用方补搜。why 是没搜到的原因。 */
export function SearchMissing({ hostIds, why = "palette.missing" }: { hostIds: string[]; why?: "palette.missing" | "palette.outdated" | "palette.failed" }) {
  const t = useT();
  const names = useApp(useShallow((state) => hostIds.map((id) => state.hosts[id]?.name ?? "")));
  return <SearchNote icon={PlugsIcon}>{names.length > 0 && t(why, { names: joinList(names) })}</SearchNote>;
}

function Hint({ keys, children }: { keys: string[]; children: ReactNode }) {
  return <span className="flex items-center gap-1">{keys.map((key) => <Kbd key={key}>{key}</Kbd>)}<span className="ml-0.5">{children}</span></span>;
}

/** esc 是按 Esc 的效果，省略时是关闭。 */
export function SearchHints({ esc }: { esc?: string }) {
  const t = useT();
  return (
    <div className="flex h-9.5 items-center gap-3.5 border-t border-line-subtle px-4.5 text-meta text-fg-subtle">
      <Hint keys={["↑", "↓"]}>{t("palette.hintSelect")}</Hint>
      <Hint keys={["↵"]}>{t("palette.hintOpen")}</Hint>
      <Hint keys={["Esc"]}>{esc ?? t("palette.hintClose")}</Hint>
    </div>
  );
}

export function SearchDialog({ label, open, onOpenChange, children }: {
  label: string; open: boolean; onOpenChange(open: boolean): void; children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-backdrop transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Dialog.Popup
          aria-label={label}
          className="no-drag fixed top-[min(12vh,96px)] left-1/2 z-50 w-[min(600px,calc(100vw-40px))] -translate-x-1/2 overflow-hidden rounded-xl border border-line-strong bg-popover shadow-dialog outline-none transition-[opacity,transform] data-[ending-style]:-translate-y-1.5 data-[ending-style]:scale-98 data-[ending-style]:opacity-0 data-[starting-style]:-translate-y-1.5 data-[starting-style]:scale-98 data-[starting-style]:opacity-0"
        >
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
