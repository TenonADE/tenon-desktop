import { Popover } from "@base-ui/react/popover";
import { Folder, FolderOpen } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { firstEmoji } from "@/lib/text";
import { setIcon, useShell } from "@/state/shell";

const PRESETS = ["📊", "📝", "📚", "💰", "🛒", "📷", "🎨", "🎮", "🎵", "🌐", "📱", "🤖", "🧪", "🔧", "🚀", "🏠", "🔒", "🌱"];

/** 项目图标，点开可以换成一个表情，只存在本机。 */
export function ProjectIcon({ storeKey, name, open }: { storeKey: string; name: string; open: boolean }) {
  const t = useT();
  const icon = useShell((state) => state.icons[storeKey]);
  const [picking, setPicking] = useState(false);
  const [text, setText] = useState("");
  const typed = firstEmoji(text);
  const pick = (next?: string) => {
    setIcon(storeKey, next);
    setPicking(false);
    setText("");
  };
  const DefaultIcon = open ? FolderOpen : Folder;
  return (
    <Popover.Root open={picking} onOpenChange={setPicking}>
      <Popover.Trigger
        aria-label={t("sidebar.icon", { name })}
        className="flex size-6 shrink-0 items-center justify-center rounded-sm text-sm leading-none text-accent outline-none hover:bg-selected focus-visible:ring-2 focus-visible:ring-focus data-popup-open:bg-selected"
      >
        {icon ?? <DefaultIcon aria-hidden className="size-4 fill-accent/20" />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="start" sideOffset={4} className="z-50">
          <Popover.Popup className="no-drag w-60 origin-(--transform-origin) rounded-xl bg-popover p-2 text-[13px] shadow-popover outline-none transition-[opacity,transform] duration-150 data-[ending-style]:scale-95 data-[ending-style]:opacity-0 data-[starting-style]:scale-95 data-[starting-style]:opacity-0">
            <Popover.Title className="px-1 pb-1.5 text-[11px] font-medium text-fg-subtle">{t("sidebar.iconTitle")}</Popover.Title>
            <div className="grid grid-cols-6 gap-0.5">
              {PRESETS.map((emoji) => (
                <button
                  key={emoji} type="button" onClick={() => pick(emoji)} aria-pressed={icon === emoji}
                  className="flex h-8 items-center justify-center rounded-md text-base outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus aria-pressed:bg-selected"
                >
                  {emoji}
                </button>
              ))}
            </div>
            <form className="mt-2 flex gap-1.5" onSubmit={(event) => { event.preventDefault(); if (typed) pick(typed); }}>
              <input
                value={text} onChange={(event) => setText(event.target.value)}
                aria-label={t("sidebar.iconInput")} placeholder={t("sidebar.iconInput")}
                className="h-7 min-w-0 flex-1 rounded-md border border-line bg-sunken px-2 outline-none placeholder:text-fg-subtle focus:border-focus"
              />
              <Button type="submit" disabled={!typed}>{t("sidebar.iconUse")}</Button>
            </form>
            {icon && (
              <Button variant="ghost" className="mt-1 w-full justify-start px-1.5" onClick={() => pick()}><Folder />{t("sidebar.iconReset")}</Button>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
