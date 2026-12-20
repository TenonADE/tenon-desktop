// MCP 服务发起的表单和网址确认。表单按字段渲染并在本地先校验，网址只在用户点确认后打开，
// 推送、回放、重连都不会自动打开。密文表单的输入只留在组件状态里，提交后清空。
import { canRespondToItem, type McpForm, type McpFormField, type McpUrl, type QuestionAnswer, type QuestionItem } from "@tenonade/protocol";
import { Check, ExternalLink, FileInput } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { fieldError, formContent, type Draft } from "@/lib/mcp-form";
import { answerQuestion } from "@/state/actions";

const inputClass =
  "selectable h-6 min-w-0 flex-1 rounded-md border border-line bg-raised px-2 text-xs outline-none focus:border-line-strong placeholder:text-fg-subtle";


function Field({ name, field, value, secret, onChange }: {
  name: string; field: McpFormField; value: Draft[string]; secret: boolean; onChange(value: Draft[string]): void;
}) {
  const options = field.options ?? [];
  let control;
  switch (field.kind) {
    case "string":
    case "number":
    case "integer":
      control = (
        <input
          aria-label={field.label} name={name} autoComplete="off" className={inputClass}
          type={field.kind === "string" ? (secret ? "password" : "text") : "number"}
          step={field.kind === "integer" ? 1 : "any"}
          value={(value as string | undefined) ?? ""}
          onChange={(event) => onChange(event.target.value)}
        />
      );
      break;
    case "boolean":
      // 不预设取值，可选字段不选就省略。
      control = (
        <div role="radiogroup" aria-label={field.label} className="flex gap-1.5">
          {[true, false].map((option) => (
            <Button key={String(option)} size="sm" variant={value === option ? "primary" : "secondary"} aria-pressed={value === option}
              onClick={() => onChange(value === option && !field.required ? undefined : option)}>
              {option ? "是" : "否"}
            </Button>
          ))}
        </div>
      );
      break;
    case "select":
    case "multiSelect": {
      const selected = field.kind === "select" ? (value === undefined ? [] : [value as string]) : ((value as string[]) ?? []);
      const toggle = (id: string) => {
        if (field.kind === "select") return onChange(selected.includes(id) ? undefined : id);
        onChange(selected.includes(id) ? selected.filter((other) => other !== id) : [...selected, id]);
      };
      control = (
        <div role="group" aria-label={field.label} className="flex flex-wrap gap-1.5">
          {options.map((option) => (
            <Button key={option.id} size="sm" variant={selected.includes(option.id) ? "primary" : "secondary"}
              aria-pressed={selected.includes(option.id)} title={option.description} onClick={() => toggle(option.id)}>
              {selected.includes(option.id) && <Check />}
              {option.label}
            </Button>
          ))}
        </div>
      );
      break;
    }
  }
  return control;
}

function answerSummary(item: QuestionItem, form?: McpForm): string {
  const action = item.answer?.selected[0];
  if (item.status === "expired") return "已失效";
  if (!item.answer || item.secret) return "已回答";
  if (action !== "accept") return item.options.find((option) => option.id === action)?.label ?? "已回答";
  if (!form) return "已确认前往";
  const content = item.answer.mcpContent ?? {};
  const parts = Object.entries(content).map(([key, value]) => {
    const field = form.fields[key];
    const label = (id: string) => field?.options?.find((option) => option.id === id)?.label ?? id;
    const text = Array.isArray(value) ? value.map(label).join("、")
      : typeof value === "boolean" ? (value ? "是" : "否")
        : field?.kind === "select" ? label(String(value)) : String(value);
    return `${field?.label ?? key}：${text}`;
  });
  return `已提交${parts.length ? "：" + parts.join("；") : ""}`;
}

function Shell({ icon, item, children }: { icon: ReactNode; item: QuestionItem; children: ReactNode }) {
  return (
    <div className="py-1.5">
      <div className="rounded-lg border border-line p-3">
        <div className="flex items-center gap-1.5">
          {icon}
          <span className="selectable">{item.prompt}</span>
          <span className="ml-auto shrink-0 text-xs text-fg-subtle">来自 MCP 服务 {item.elicitation!.serverName}</span>
        </div>
        {children}
      </div>
    </div>
  );
}

/** 外层的拒绝、取消按钮：只带所选的选项 ID，不带表单内容。 */
function Dismiss({ item, onAnswer }: { item: QuestionItem; onAnswer(answer: QuestionAnswer): void }) {
  return item.options.filter((option) => option.id !== "accept").map((option) => (
    <Button key={option.id} size="sm" onClick={() => onAnswer({ selected: [option.id], text: "" })}>{option.label}</Button>
  ));
}

function FormCard({ item, form, sessionId }: { item: QuestionItem; form: McpForm; sessionId: string }) {
  const [draft, setDraft] = useState<Draft>({});
  const [touched, setTouched] = useState(false);
  if (item.status !== "pending") {
    return <Shell icon={<FileInput className="size-3.5 shrink-0 text-fg-muted" />} item={item}>
      <div className="selectable mt-1.5 text-xs text-fg-muted">{answerSummary(item, form)}</div>
    </Shell>;
  }
  const content = formContent(form, draft);
  const errors = Object.fromEntries(Object.entries(form.fields).map(([key, field]) => [key, fieldError(field, content[key])]));
  const accept: QuestionAnswer = { selected: ["accept"], text: "", mcpContent: content };
  const valid = Object.values(errors).every((error) => !error)
    && canRespondToItem(item, { type: "AnswerQuestion", sessionId, questionId: item.id, answer: accept });
  const send = (answer: QuestionAnswer) => {
    void answerQuestion(sessionId, item.id, answer);
    setDraft({});
  };
  const acceptLabel = item.options.find((option) => option.id === "accept")?.label ?? "提交";
  return (
    <Shell icon={<FileInput className="size-3.5 shrink-0 text-fg-muted" />} item={item}>
      <form
        className="mt-2 flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setTouched(true);
          if (valid) send(accept);
        }}
      >
        {Object.entries(form.fields).map(([key, field]) => (
          <div key={key} className="flex flex-col gap-1">
            <div className="flex items-start gap-2 text-xs">
              <span className="w-20 shrink-0 pt-1 text-fg-muted">
                {field.label}{field.required && <span className="text-status-error"> *</span>}
              </span>
              <Field name={key} field={field} value={draft[key]} secret={item.secret}
                onChange={(value) => setDraft({ ...draft, [key]: value })} />
            </div>
            {(field.description || (touched && errors[key])) && (
              <div className="ml-22 text-xs">
                {touched && errors[key] ? <span className="text-status-error">{errors[key]}</span>
                  : <span className="text-fg-subtle">{field.description}</span>}
              </div>
            )}
          </div>
        ))}
        <div className="flex justify-end gap-1.5">
          <Dismiss item={item} onAnswer={send} />
          {item.options.some((option) => option.id === "accept") && (
            <Button type="submit" size="sm" variant="primary">{acceptLabel}</Button>
          )}
        </div>
      </form>
    </Shell>
  );
}

/** 只接受解析通过、不带用户名密码的 HTTP(S) 网址。 */
function safeUrl(raw: string): URL | undefined {
  try {
    const url = new URL(raw);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url : undefined;
  } catch {
    return undefined;
  }
}

function UrlCard({ item, link, sessionId }: { item: QuestionItem; link: McpUrl; sessionId: string }) {
  const url = safeUrl(link.url);
  const icon = <ExternalLink className="size-3.5 shrink-0 text-fg-muted" />;
  if (item.status !== "pending") {
    return <Shell icon={icon} item={item}>
      <div className="selectable mt-1.5 text-xs text-fg-muted">{answerSummary(item)} · {url?.host ?? "无效网址"}</div>
    </Shell>;
  }
  const confirm = async () => {
    if (!url) return;
    // 先确认同意前往，回答成功后才打开。
    if (await answerQuestion(sessionId, item.id, { selected: ["accept"], text: "" })) window.open(url.href, "_blank");
  };
  return (
    <Shell icon={icon} item={item}>
      <div className="mt-2 text-xs">
        {url ? (
          <>
            <div>将打开 <span className="font-medium">{url.host}</span></div>
            <div className="selectable mt-0.5 font-mono break-all text-fg-muted">{url.href}</div>
          </>
        ) : (
          <div className="text-status-error">网址无法安全展示，已阻止打开。</div>
        )}
      </div>
      <div className="mt-2 flex justify-end gap-1.5">
        <Dismiss item={item} onAnswer={(answer) => void answerQuestion(sessionId, item.id, answer)} />
        {url && item.options.some((option) => option.id === "accept") && (
          <Button size="sm" variant="primary" onClick={() => void confirm()}>确认并打开</Button>
        )}
      </div>
    </Shell>
  );
}

export function ElicitationCard({ item, sessionId }: { item: QuestionItem; sessionId: string }) {
  const elicitation = item.elicitation!;
  return elicitation.type === "form"
    ? <FormCard item={item} form={elicitation} sessionId={sessionId} />
    : <UrlCard item={item} link={elicitation} sessionId={sessionId} />;
}
