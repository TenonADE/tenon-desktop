// MCP 表单的本地校验和提交内容。规则与 protocol 的 isValidQuestionAnswer 一致，另给出逐字段的中文提示。
import type { McpForm, McpFormField, McpFormValue } from "@tenonade/protocol";

/** 表单里各字段的编辑值：文本框保留原始字符串，提交时再按类型转换。 */
export type Draft = Record<string, string | boolean | string[] | undefined>;

function fieldValue(field: McpFormField, raw: Draft[string]): McpFormValue | undefined {
  if (raw === undefined) return undefined;
  if (field.kind === "number" || field.kind === "integer") {
    if (typeof raw !== "string" || raw.trim() === "") return undefined;
    return Number(raw);
  }
  if (field.kind === "string") return raw === "" && !field.required ? undefined : (raw as string);
  if (field.kind === "multiSelect") return (raw as string[]).length || field.required ? raw : undefined;
  return raw;
}

const count = (text: string) => [...text].length;

/** 单个字段的错误提示，空串表示通过。 */
export function fieldError(field: McpFormField, value: McpFormValue | undefined): string {
  if (value === undefined || value === "") return field.required ? "必填" : "";
  switch (field.kind) {
    case "string": {
      const length = count(value as string);
      if (field.minLength !== undefined && length < field.minLength) return `至少 ${field.minLength} 个字`;
      if (field.maxLength !== undefined && length > field.maxLength) return `最多 ${field.maxLength} 个字`;
      return "";
    }
    case "integer":
    case "number": {
      const n = value as number;
      if (!Number.isFinite(n)) return "请输入数字";
      if (field.kind === "integer" && !Number.isSafeInteger(n)) return "请输入整数";
      if (field.minimum !== undefined && n < field.minimum) return `不能小于 ${field.minimum}`;
      if (field.maximum !== undefined && n > field.maximum) return `不能大于 ${field.maximum}`;
      return "";
    }
    case "multiSelect": {
      const length = (value as string[]).length;
      if (field.minItems !== undefined && length < field.minItems) return `至少选 ${field.minItems} 项`;
      if (field.maxItems !== undefined && length > field.maxItems) return `最多选 ${field.maxItems} 项`;
      return "";
    }
    default:
      return "";
  }
}

/** 按表单字段生成 mcpContent，省略未填的可选字段。 */
export function formContent(form: McpForm, draft: Draft): Record<string, McpFormValue> {
  const content: Record<string, McpFormValue> = {};
  for (const [key, field] of Object.entries(form.fields)) {
    const value = fieldValue(field, draft[key]);
    if (value !== undefined) content[key] = value;
  }
  return content;
}
