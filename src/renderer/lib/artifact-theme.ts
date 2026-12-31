import defaults from "../styles/artifact.gen.css?raw";

export const chartTokens = ["accent-link", "status-tool", "status-background", "status-waiting-dot", "status-error"];

const tokens = {
  bg: "surface-app", card: "surface-raised", text: "text-body", muted: "text-secondary", border: "border-strong",
  accent: "accent-default", "on-accent": "accent-text", link: "accent-link",
  success: "status-success", warning: "status-waiting", error: "status-error",
  ...Object.fromEntries(chartTokens.map((token, index) => [`chart-${index + 1}`, token])),
  radius: "radius-md", font: "font-sans", mono: "font-mono",
};

export function pageTheme() {
  const style = getComputedStyle(document.documentElement);
  const vars = Object.entries(tokens).map(([name, token]) => "--tenon-" + name + ":" + style.getPropertyValue("--tn-" + token) + ";");
  const mode = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  return "@layer tenon { :root {color-scheme:" + mode + ";" + vars.join("") + "} }\n" + defaults;
}

/** 保留文档模式和 head 属性。只改沙箱响应，不改按版本共用的文件。 */
export function themedHtml(body: Uint8Array, css: string) {
  const html = new TextDecoder().decode(body);
  const prefix = /^(?:\s|<!--[\s\S]*?-->|<!doctype\s[^>]*>|<(?:html|head)\b(?:[^"'>]|"[^"]*"|'[^']*')*>)*/i.exec(html)![0];
  return new TextEncoder().encode(prefix + "<style>" + css + "</style>" + html.slice(prefix.length));
}
