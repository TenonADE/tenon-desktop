/** 新出现的一件确认在这段时间内不接按键，刚发出一句话后也不接，避免连按落到它上面。 */
export const KEY_DELAY_MS = 300;

let sentAt = -Infinity;

/** 从回复里的卡片发送时调用。卡片随即收起，焦点回到页面上，紧接着的回车不能当成批准。 */
export function markSent(now = performance.now()) {
  sentAt = now;
}

type Key = Pick<KeyboardEvent, "key" | "keyCode" | "isComposing" | "repeat" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

/**
 * 这次按键能不能用来处理确认。place 是按键时的位置：button 是确认区的按钮，request 是确认区的其他地方，
 * draft 是输入框里有字，idle 是没有焦点或输入框为空。
 */
export function takesKey(event: Key, place: "button" | "request" | "draft" | "idle" | "other", now = performance.now()): boolean {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return false;
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
  if (place === "draft") {
    if (event.key === "Enter") markSent(now);
    return false;
  }
  // 刚发出一句话，紧接着的按键多半是连按。
  if (now - sentAt < KEY_DELAY_MS) return false;
  // 焦点在按钮上时回车交给按钮自己处理。
  return place === "request" || place === "idle" || (place === "button" && event.key !== "Enter");
}
