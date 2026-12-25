import { CaretDownIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/components/ui/menu";
import { HostIcon, LocalMark, localNote } from "@/components/ui/place-icons";
import { useT } from "@/i18n";
import { useApp } from "@/state/store";

/** 整页自己选看哪台电脑，放在顶栏右侧。只有一台时不显示。 */
export function HostPicker({ ids, value, onChange }: { ids: string[]; value: string; onChange(id: string): void }) {
  const t = useT();
  const hosts = useApp((state) => state.hosts);
  const current = hosts[value];
  if (ids.every((id) => id === value)) return null;
  const name = current?.name ?? t("panels.otherComputer");
  return (
    <Menu>
      <MenuTrigger render={<Button variant="ghost" size="sm" className="no-drag ml-auto shrink-0" />} aria-label={t("input.computer", { name })} aria-description={localNote(value)}>
        <HostIcon hostId={value} /><span className="max-w-48 truncate">{name}</span><LocalMark hostId={value} /><CaretDownIcon className="size-icon-sm!" />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuRadioGroup value={value} onValueChange={onChange}>
          {ids.map((id) => {
            const host = hosts[id]!;
            return (
              <MenuRadioItem key={id} value={id} closeOnClick>
                <HostIcon hostId={id} className="text-fg-muted" />
                <span className="max-w-56 min-w-0 truncate">{host.name}</span>
                <LocalMark hostId={id} />
                {host.connection.status !== "open" && <span className="ml-auto text-meta text-fg-subtle">{t("peer.state.offline")}</span>}
              </MenuRadioItem>
            );
          })}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
