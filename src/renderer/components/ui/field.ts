/** 文本框和下拉框共用尺寸与焦点样式。只有可编辑的文本用输入底色。 */
const controlClass =
  "min-w-0 rounded-md px-2.5 text-ui text-fg outline-none placeholder:text-fg-subtle focus:inset-ring-2 focus:inset-ring-focus disabled:opacity-45";
export const fieldClass = `${controlClass} bg-input`;
export const inputClass = `${fieldClass} selectable h-button`;
export const selectClass = `${controlClass} bg-field h-button`;

/** 图标、标签和输入内容共用一块底色。 */
export const inputRow = "flex min-w-0 items-center rounded-md bg-input focus-within:inset-ring-2 focus-within:inset-ring-focus";
export const inputContent = "selectable h-full min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-fg-subtle";
