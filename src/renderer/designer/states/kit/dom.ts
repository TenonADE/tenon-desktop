// 按可访问名称找元素并操作。locate、pressOn 和 typeIn 会转成文字送进面板网页里运行，不能引用外面的东西。

export type Name = string | RegExp;

/** 看得见的、角色和名称都对上的元素。名称是字符串时要完全相等。 */
export function locate(root: ParentNode, role: string, name: Name | undefined): HTMLElement[] {
  const native: Record<string, string> = {
    button: "button, summary", link: "a[href]", textbox: "textarea, input:not([type]), input[type=text], input[type=search], input[type=password], input[type=url], input[type=number]",
    searchbox: "input[type=search]", checkbox: "input[type=checkbox]", radio: "input[type=radio]", heading: "h1, h2, h3, h4, h5, h6",
    listitem: "li", list: "ul, ol", navigation: "nav", main: "main", img: "img", region: "section", group: "fieldset, details", complementary: "aside",
  };
  const clean = (text: string) => text.replace(/\s+/g, " ").trim();
  const textOf = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue!;
    if (!(node instanceof Element) || node.getAttribute("aria-hidden") === "true") return "";
    return node.getAttribute("aria-label") ?? node.getAttribute("alt") ?? [...node.childNodes].map(textOf).join(" ");
  };
  const nameOf = (node: HTMLElement): string => {
    const ids = node.getAttribute("aria-labelledby")?.split(/\s+/) ?? [];
    const labelled = clean(ids.map((id) => textOf(document.getElementById(id) ?? new Text())).join(" "));
    const labels = "labels" in node ? [...(node as HTMLInputElement).labels ?? []].map(textOf).join(" ") : "";
    return labelled || clean(node.getAttribute("aria-label") ?? "") || clean(labels) || clean(textOf(node))
      || node.getAttribute("title") || node.getAttribute("placeholder") || "";
  };
  return [...root.querySelectorAll<HTMLElement>(`[role="${role}"]${native[role] ? ", " + native[role] : ""}`)].filter((node) => {
    // 带候选列表的输入框角色是 combobox，也按 textbox 找。
    const typed = role === "textbox" && node.matches("input, textarea");
    if ((!typed && (node.getAttribute("role") ?? role) !== role) || !node.checkVisibility({ visibilityProperty: true })) return false;
    // 弹窗打开时，后面的内容不算。浮条也不算。
    if (node.closest('[aria-hidden="true"], [inert], [data-closed], [data-design-bar]')) return false;
    if (name === undefined) return true;
    // 名称由几段拼成时，段与段之间有没有空格都算对。
    const found = nameOf(node);
    const tight = found.replace(/ /g, "");
    return typeof name === "string" ? tight === name.replace(/\s/g, "") : name.test(found) || name.test(tight);
  });
}

/** 和真的点一下一样，依次发出按下、松开和点击。不发移入，免得留下悬停卡片，要悬停用 hover。 */
export function pressOn(node: HTMLElement, button: 0 | 2): void {
  const { x, y, width, height } = node.getBoundingClientRect();
  const at = { bubbles: true, cancelable: true, composed: true, clientX: x + width / 2, clientY: y + height / 2, button, detail: 1 };
  const pointer = (type: string, buttons: number) => node.dispatchEvent(new PointerEvent(type, { ...at, buttons, pointerId: 1, pointerType: "mouse", isPrimary: true }));
  const mouse = (type: string, buttons: number) => node.dispatchEvent(new MouseEvent(type, { ...at, buttons }));
  const held = button === 2 ? 2 : 1;
  pointer("pointerdown", held);
  // 真的点击不会露出焦点框。
  if (mouse("mousedown", held)) node.closest<HTMLElement>("button, a, input, textarea, [tabindex]")?.focus({ focusVisible: false } as FocusOptions);
  if (button === 2) mouse("contextmenu", held);
  pointer("pointerup", 0);
  mouse("mouseup", 0);
  if (button === 0) mouse("click", 0);
}

/** 换掉输入框里的内容。 */
export function typeIn(node: HTMLElement, text: string): void {
  node.focus();
  if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) node.select();
  document.execCommand(text ? "insertText" : "delete", false, text);
}

export const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

const TIMEOUT = 8000;

/** 反复取值，直到拿到真值。等不到时抛错，what 说明在等什么。 */
export async function until<T>(read: () => T | Promise<T>, what: string): Promise<Exclude<T, false | 0 | "" | null | undefined>> {
  for (const end = performance.now() + TIMEOUT; ;) {
    const value = await read();
    if (value) return value as Exclude<T, false | 0 | "" | null | undefined>;
    if (performance.now() > end) throw new Error("等不到：" + what);
    await sleep(50);
  }
}

/** 界面停下来了：一会儿没有变化，也没有放到一半的动画。一直在动的画面最多等 2.5 秒。 */
export async function settled(): Promise<void> {
  let changed = performance.now();
  const observer = new MutationObserver(() => { changed = performance.now(); });
  observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
  const moving = () => document.getAnimations().some(({ playState, effect }) => playState === "running" && effect!.getComputedTiming().endTime !== Infinity);
  for (const end = performance.now() + 2500; performance.now() < end; await sleep(50)) {
    if (performance.now() - changed > 200 && !moving()) break;
  }
  observer.disconnect();
}
