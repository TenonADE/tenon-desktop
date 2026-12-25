/** 单行、多行输入框和下拉框共用的底。高度由各处按需要加。 */
export const fieldClass =
  "min-w-0 rounded-md bg-field px-2.5 text-ui text-fg outline-none placeholder:text-fg-subtle focus:inset-ring-2 focus:inset-ring-focus disabled:opacity-45";
export const inputClass = `${fieldClass} selectable h-button`;
/** 提问卡里的输入框：深色下和卡片底色太接近，加一圈细边框。 */
export const cardFieldClass = "dark:not-focus:inset-ring dark:not-focus:inset-ring-line-strong";
export const selectClass = `${fieldClass} h-button`;
