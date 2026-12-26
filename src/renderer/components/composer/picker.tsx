import { CaretDownIcon } from "@phosphor-icons/react";
import { Fragment } from "react";
import { Button } from "@/components/ui/button";
import { Menu, MenuLabel, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@/components/ui/menu";
import { LocalMark } from "@/components/ui/place-icons";

interface Option {
  id: string;
  name: string;
  detail?: string;
  /** 不可选的原因。 */
  disabled?: string;
  /** 其他电脑上的选项在哪台电脑。 */
  peerId?: string;
}

export function Picker({
  label,
  title,
  value,
  options,
  more,
  onChange,
  onOpen,
}: {
  label: string;
  title: string;
  value: string | undefined;
  options: Option[];
  /** 同一组单选里另起标题的几段，例如其他电脑上的 Runtime。空的不显示。 */
  more?: { title: string; options: Option[] }[];
  onChange: (id: string) => void;
  onOpen?: () => void;
}) {
  const item = (option: Option) => (
    <MenuRadioItem
      key={option.id} value={option.id} title={option.disabled ?? option.detail} disabled={!!option.disabled} closeOnClick
      className="data-[disabled]:opacity-50"
    >
      <LocalMark peerId={option.peerId} />
      {option.name}
      {(option.disabled ?? option.detail) && (
        <span className="max-w-60 truncate text-fg-muted">{option.disabled ?? option.detail}</span>
      )}
    </MenuRadioItem>
  );
  return (
    <Menu onOpenChange={(open) => open && onOpen?.()}>
      <MenuTrigger render={<Button variant="ghost" size="sm" />}>
        <span className="max-w-44 truncate">{label}</span>
        <CaretDownIcon />
      </MenuTrigger>
      <MenuPopup>
        <MenuLabel>{title}</MenuLabel>
        <MenuRadioGroup value={value} onValueChange={(next) => onChange(next as string)}>
          {options.map(item)}
          {more?.map((section) => section.options.length > 0 && (
            <Fragment key={section.title}><MenuLabel>{section.title}</MenuLabel>{section.options.map(item)}</Fragment>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
