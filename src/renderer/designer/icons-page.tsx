// 设置页的“图标”分类：给设计师换图标用的清单，内容由构建时的扫描生成。文字只有中文。
import { createElement, useState, type ReactNode } from "react";
import { HarnessMark } from "@/components/harness-mark";
import { SettingsGroup } from "@/components/settings/group";
import { fieldClass } from "@/components/ui/field";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { themeTokens } from "../../shared/theme-tokens.gen";
import { copy } from "./designer-settings";
import { ICON_GROUPS } from "./icon-purposes";
import { brands, icons, pluginIcons } from "./icon-usage";

interface Entry {
  name: string;
  purpose: string;
  uses: string[];
  /** 画出图形，fill 为填充态。 */
  draw(fill: boolean): ReactNode;
  /** 有填充态时说明用在哪。 */
  fill?: string;
  note?: string;
}

const fileNames = (uses: string[]) => [...new Set(uses.map((use) => use.split(":")[0]!.split("/").at(-1)))].join("、");

/** 放在函数里，正式构建才能把这一页整个去掉。 */
function inventory() {
  const purposes = Object.assign({}, ...ICON_GROUPS.map(([, group]) => group)) as Record<string, string>;
  const purpose = (name: string, uses: string[]) => purposes[name] ?? `用在 ${fileNames(uses)}`;
  const entries: Entry[] = [
    ...icons.map(({ name, uses, selected, fixed, Icon }) => ({
      name, uses,
      purpose: purpose(name, uses),
      draw: (fill: boolean) => <Icon aria-hidden weight={fill ? "fill" : "regular"} className="size-6" />,
      fill: selected && fixed ? "选中时填充，也有固定填充" : selected ? "选中时填充" : fixed ? "固定填充" : undefined,
    })),
    ...pluginIcons.map(({ name, plugin, library, size, stroke, nodes, uses }) => ({
      name, uses,
      purpose: purpose(name, uses),
      draw: () => (
        <svg aria-hidden viewBox={`0 0 ${size} ${size}`} fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" className="size-6">
          {nodes.map(([tag, attributes], index) => createElement(tag, { ...attributes, key: index }))}
        </svg>
      ),
      note: `${plugin} 插件 · ${library}`,
    })),
  ];
  const groups: [string, Entry[]][] = [
    ...ICON_GROUPS.map(([title, group]): [string, Entry[]] => [title, Object.keys(group).flatMap((name) => entries.filter((entry) => entry.name === name))]),
    // 没分到组的是合并进来的新图标。
    ["新增、还没写用途", entries.filter((entry) => !(entry.name in purposes))],
  ];
  return { entries, groups };
}

/** 固定用某一套深浅色，不跟当前主题走。 */
function Swatch({ mode, children }: { mode: "light" | "dark"; children: ReactNode }) {
  return (
    <span
      className="flex h-11 flex-1 items-center justify-center gap-3 rounded-sm"
      style={{ colorScheme: mode, background: themeTokens["surface.raised"][mode], color: themeTokens["text.primary"][mode], boxShadow: `inset 0 0 0 1px ${themeTokens["border.default"][mode]}` }}
    >
      {children}
    </span>
  );
}

const cardClass = "flex min-w-0 flex-col gap-1 rounded-lg bg-raised p-2 text-left";
const gridClass = "grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-2";

function Card({ entry: { name, purpose, uses, draw, fill, note } }: { entry: Entry }) {
  return (
    <Tooltip content={<span className="block break-all">{uses.map((use) => <span key={use} className="block">{use}</span>)}</span>}>
      <button type="button" onClick={() => copy(name)} className={cn(cardClass, "outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-focus")}>
        <span className="flex gap-1">
          {(["light", "dark"] as const).map((mode) => <Swatch key={mode} mode={mode}>{draw(false)}{fill && draw(true)}</Swatch>)}
        </span>
        <span className="text-ui break-all text-fg">{name}</span>
        <span className="text-meta text-fg-muted">{purpose}</span>
        <span className="text-meta text-fg-subtle">{[note, `${uses.length} 处`, fill].filter(Boolean).join(" · ")}</span>
      </button>
    </Tooltip>
  );
}

export function IconsPage() {
  const [{ entries, groups }] = useState(inventory);
  const [query, setQuery] = useState("");
  const word = query.trim().toLowerCase();
  const found = (entry: Entry) => `${entry.name} ${entry.purpose}`.toLowerCase().includes(word);
  const shown = groups.map(([title, list]): [string, Entry[]] => [title, list.filter(found)]).filter(([, list]) => list.length);
  const marks = brands.filter((name) => `${name} 品牌标志`.includes(word));
  return (
    <>
      <SettingsGroup title="交付说明">
        <ul className="list-disc py-2 pl-4 text-meta text-fg-muted">
          <li>SVG，24×24 画板，描边或填充都用单色 currentColor。</li>
          <li>文件名用本页的名称，填充态加 -fill，例如 gear-six.svg、gear-six-fill.svg。</li>
          <li>实际显示尺寸（标准和小字号）：小 12px、常规 14px、工具栏 16px、图标栏 18px；大字号各加 2px。</li>
          <li>个别地方更大或更小：图标选择弹窗 20px，空状态和拖放提示 24px，头像编辑角标 10px。</li>
          <li>点图标复制名称，悬停看代码里的使用位置。</li>
        </ul>
      </SettingsGroup>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <input type="search" aria-label="搜索图标" placeholder="搜名称或用途" value={query} onChange={(event) => setQuery(event.target.value)} className={cn(fieldClass, "h-button min-w-48 flex-1")} />
        <span role="status" className="text-meta text-fg-muted">共 {entries.length} 个：桌面端 {icons.length}，插件 {pluginIcons.length}；另有品牌标志 {brands.length} 个</span>
      </div>
      {shown.map(([title, list]) => (
        <SettingsGroup key={title} title={`${title}（${list.length}）`} bodyClassName="bg-transparent !p-0">
          <div className={gridClass}>{list.map((entry) => <Card key={entry.name} entry={entry} />)}</div>
        </SettingsGroup>
      ))}
      {marks.length > 0 && (
        <SettingsGroup title="Agent 品牌标志" note="品牌标志，不用换。" bodyClassName="bg-transparent !p-0">
          <div className={gridClass}>
            {marks.map((name) => (
              <div key={name} className={cardClass}>
                <span className="flex gap-1">
                  {(["light", "dark"] as const).map((mode) => <Swatch key={mode} mode={mode}><HarnessMark name={name} className="size-6" /></Swatch>)}
                </span>
                <span className="text-ui text-fg">{name}</span>
              </div>
            ))}
          </div>
        </SettingsGroup>
      )}
      {!shown.length && !marks.length && <p className="text-ui text-fg-muted">没有匹配的图标</p>}
    </>
  );
}
