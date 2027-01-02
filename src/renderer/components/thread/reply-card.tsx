import type { Element, ElementContent } from "hast";
import type { ComponentType, ReactNode } from "react";
import { ArrowUpIcon } from "@/components/ui/icons.gen";
import { intlLocale, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { markdownTree } from "@/lib/markdown-blocks";
import type { ReplyData, ReplyTable } from "@/lib/reply-card";
import { AskBlank, AskCard, AskView, type AskPlace } from "./reply-ask";
import { ReplyChart } from "./reply-chart";
import { CopyButton } from "./sections";

function Stats({ rows }: ReplyData) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-px bg-line">
      {rows.map(([name, value, change], index) => (
        <div key={index} className="bg-raised px-3 py-2">
          <div className="text-meta text-fg-muted">{name}</div>
          <div className="text-page font-semibold text-fg">{value}</div>
          {change && <div className="flex items-center gap-0.5 text-meta text-fg-muted">
            {/^[+-]/.test(change) && <ArrowUpIcon aria-hidden className={cn("size-icon-sm shrink-0", change.startsWith("-") && "rotate-180")} />}
            {change}
          </div>}
        </div>
      ))}
    </div>
  );
}

function Usage({ rows, values, unit }: ReplyData) {
  const t = useT();
  const format = new Intl.NumberFormat(intlLocale(), { maximumSignificantDigits: 12 });
  const amount = (n: number) => format.format(n) + (unit ? " " + unit : "");
  return (
    <div className="divide-y divide-line">
      {rows.map(([name, usedText, totalText], index) => {
        const used = values[index]![0]!;
        const total = values[index]![1]!;
        const percent = used / total * 100;
        return (
          <div key={index} className="space-y-1.5 px-3 py-2">
            <div className="flex justify-between gap-2 font-medium text-fg"><span>{name}</span>{+percent.toFixed(1)}%</div>
            <div className="h-1.5 overflow-hidden rounded-full bg-selected">
              <div className="h-full rounded-full bg-accent" style={{ width: Math.max(0, Math.min(100, percent)) + "%" }} />
            </div>
            <div className="flex flex-wrap justify-between gap-x-2 text-meta text-fg-muted">
              <span>{usedText} / {totalText}{unit && " " + unit}</span>
              <span>{t("reply.left", { value: amount(total - used) })}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

type CellLink = ComponentType<{ node: Element; href: string; children: ReactNode; inline: boolean }>;

// 只开放加粗、代码和链接，链接沿用所在回复或笔记的打开规则。
function inline(text: string, Link: CellLink): ReactNode {
  if (!/[*_\x60[<]/.test(text)) return text;
  const first = markdownTree(text).children[0];
  if (first?.type !== "element" || first.tagName !== "p") return text;
  function render(node: ElementContent, index: number): ReactNode {
    if (node.type === "text") return node.value;
    if (node.type !== "element") return null;
    const children = node.children.map(render);
    if (node.tagName === "strong") return <strong key={index}>{children}</strong>;
    if (node.tagName === "code") return <code key={index}>{children}</code>;
    if (node.tagName === "a") return <Link key={index} node={node} href={String(node.properties.href ?? "")} inline>{children}</Link>;
    return children;
  }
  return first.children.map(render);
}

function Compare({ header, rows, recommended, Link }: ReplyData & { Link: CellLink }) {
  const t = useT();
  return (
    <div className="tn-table-scroll overflow-x-auto">
      <table className="tn-compare">
        <thead><tr>{header.map((name, i) => (
          <th key={i} scope="col" className={i === recommended ? "bg-tint" : undefined}>
            {inline(name, Link)}
            {i === recommended && <span className="ml-1.5 font-medium text-link">{t("reply.recommended")}</span>}
          </th>
        ))}</tr></thead>
        <tbody>{rows.map((row, index) => (
          <tr key={index}>{row.map((cell, i) => i === 0
            ? <th key={i} scope="row">{inline(cell, Link)}</th>
            : <td key={i} className={i === recommended ? "bg-tint" : undefined}>{inline(cell, Link)}</td>)}</tr>
        ))}</tbody>
      </table>
    </div>
  );
}

/** 认不出卡片的表格，和正文里的表格一样显示。 */
export function PlainTable({ data: { notes, header, rows }, Link }: { data: ReplyTable; Link: CellLink }) {
  return <>
    {notes.map((note, index) => <p key={index}>{inline(note, Link)}</p>)}
    <div className="tn-table-scroll overflow-x-auto">
      <table>
        <thead><tr>{header.map((name, i) => <th key={i}>{inline(name, Link)}</th>)}</tr></thead>
        <tbody>{rows.map((row, index) => <tr key={index}>{row.map((cell, i) => <td key={i}>{inline(cell, Link)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  </>;
}

const Blank = ({ className }: { className?: string }) => <div className={cn("h-3 rounded-sm bg-selected", className)} />;

/** 内容还没写出来时占位，高度接近写完的样子。图表有两行数据才画。 */
function Body({ data, Link }: { data: ReplyData; Link: CellLink }) {
  const { kind, rows, writing } = data;
  if (kind === "choice" || kind === "form") return writing ? <AskBlank data={data} /> : <AskView data={data} />;
  if (kind === "chart" && !(writing && rows.length < 2)) return <ReplyChart {...data} />;
  if (kind === "chart") return <div className="h-60 p-3"><div className="size-full rounded-sm bg-selected" /></div>;
  if (!rows.length) return <div className="space-y-3 px-3 py-4"><Blank className="w-3/5" /><Blank className="w-2/5" /></div>;
  if (kind === "stats") return <Stats {...data} />;
  return kind === "usage" ? <Usage {...data} /> : <Compare {...data} Link={Link} />;
}

/** ask 是这张卡在回复里的位置，没有时只供查看。 */
export function ReplyCard({ data, Link, ask }: { data: ReplyData; Link: CellLink; ask?: AskPlace | undefined }) {
  const t = useT();
  const frame = (body: ReactNode, name = data.title) => (
    <section aria-busy={data.writing} className="overflow-hidden rounded-md border border-line bg-raised text-ui wrap-anywhere tabular-nums">
      <div className="flex min-h-button items-center justify-between gap-2 border-b border-line bg-code-surface py-1 pr-2 pl-3">
        {data.writing && !name ? <Blank className="w-28" /> : <span className="font-medium text-fg">{name || t(`reply.${data.kind}`)}</span>}
        {!data.writing && <CopyButton text={data.source} label={t("reply.copy")} />}
      </div>
      {body}
    </section>
  );
  return ask ? <AskCard {...ask} frame={frame} /> : frame(<Body data={data} Link={Link} />);
}
