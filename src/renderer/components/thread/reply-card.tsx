import type { Element, ElementContent } from "hast";
import type { ComponentType, ReactNode } from "react";
import { ArrowUpIcon } from "@/components/ui/icons.gen";
import { intlLocale, useT } from "@/i18n";
import { cn } from "@/lib/cn";
import { markdownTree } from "@/lib/markdown-blocks";
import type { ReplyData } from "@/lib/reply-card";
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

export function ReplyCard({ data, Link }: { data: ReplyData; Link: CellLink }) {
  const t = useT();
  return (
    <section className="overflow-hidden rounded-md border border-line bg-raised text-ui wrap-anywhere tabular-nums">
      <div className="flex min-h-button items-center justify-between gap-2 border-b border-line bg-code-surface py-1 pr-2 pl-3">
        <span className="font-medium text-fg">{data.title || t(`reply.${data.kind}`)}</span>
        <CopyButton text={data.source} label={t("reply.copy")} />
      </div>
      {data.kind === "stats" && <Stats {...data} />}
      {data.kind === "usage" && <Usage {...data} />}
      {data.kind === "compare" && <Compare {...data} Link={Link} />}
      {data.kind === "chart" && <ReplyChart key={data.source} {...data} />}
    </section>
  );
}
