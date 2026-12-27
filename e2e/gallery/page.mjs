import { readFileSync } from "node:fs";
import { join } from "node:path";

const groups = [
  ["成品 App", "打好的安装包加真实后台，打开先前留下的对话。", [
    ["packaged-home", "打开后的首页", "以前的对话还在，Agent 能选"],
    ["packaged-chat", "以前的对话", "内容、文件改动和链接都在"],
    ["packaged-updates", "更新", "版本号对得上"],
  ]],
  ["主页面", "模拟数据，内容比平时多，方便看拥挤时的样子。", [
    ["home", "首页，按文件夹", ""],
    ["activity", "首页，按活动", ""],
    ["search", "搜索对话和消息内容", ""],
    ["usage", "用量", "真实插件，用量是编的"],
    ["plugins", "插件", ""],
    ["first-run", "刚加完第一个项目", "真实后台，还没有对话"],
  ]],
  ["对话", "平时难碰到的状态，用模拟数据摆出来。", [
    ["chat-done", "做完了，有代码和文件改动", ""],
    ["chat-running", "正在做，有计划", ""],
    ["chat-long", "很长的对话", ""],
    ["chat-approval", "等你批准读取文件", ""],
    ["chat-edit-approval", "等你批准修改文件", ""],
    ["chat-question", "等你回答问题", ""],
    ["chat-error", "额度用完", ""],
    ["chat-remote", "用其他电脑上的 Agent，插件出错", ""],
    ["offline", "对方电脑断线", ""],
  ]],
  ["Domo 和派活", "模拟数据。", [
    ["domo", "Domo 对话和任务面板", ""],
    ["domo-topics", "Domo 的话题列表", ""],
    ["delegation", "派给别的电脑的任务", ""],
  ]],
  ["右侧面板", "真实后台加真实插件。", [
    ["panel-files", "文件", ""],
    ["panel-git", "Git", ""],
    ["panel-terminal", "终端", ""],
  ]],
  ["设置", "模拟数据。", [
    ["settings-general", "通用", ""],
    ["settings-appearance", "外观", ""],
    ["settings-assistant", "Agent", ""],
    ["settings-partners", "搭档", ""],
    ["settings-computers", "电脑与连接", ""],
    ["settings-domo", "Domo 与交办", ""],
    ["settings-updates", "更新", ""],
    ["settings-logs", "日志", ""],
  ]],
  ["窄窗口和英文", "模拟数据。对话标题是测试内容，不翻译。", [
    ["narrow", "窗口缩到最窄", ""],
    ["english", "英文界面", ""],
  ]],
];

export function galleryPage(version, shots) {
  const nav = [], sections = [];
  let n = 0;
  for (const [i, [title, description, items]] of groups.entries()) {
    nav.push(`<a href="#g${i}">${title}<b>${items.length}</b></a>`);
    sections.push(`<section id="g${i}"><h2>${title}</h2><p class="d">${description}</p>`);
    for (const [key, name, note] of items) {
      sections.push(`<article id="${key}"><h3>${++n}. ${name}</h3>`);
      if (note) sections.push(`<p>${note}</p>`);
      sections.push(`<div class="pair${key === "narrow" ? " slim" : ""}">`);
      for (const [mode, label] of [["light", "浅色"], ["dark", "深色"]]) {
        const file = join(shots, `${key}-${mode}.webp`);
        const data = readFileSync(file, "base64");
        if (!data) throw new Error("截图为空：" + file);
        const alt = name + "，" + label;
        sections.push(`<button data-k="${key}" data-m="${mode}" aria-label="放大：${alt}"><img loading="lazy" src="data:image/webp;base64,${data}" alt="${alt}"></button>`);
      }
      sections.push("</div></article>");
    }
    sections.push("</section>");
  }
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Tenon ${version} 内测包界面截图</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#f5f5f4,#19191a);--fg:light-dark(#1c1c1e,#ececed);--sub:light-dark(#63636a,#a0a0a8);--line:light-dark(#dcdcda,#343437);--acc:light-dark(#0b62b8,#6cb2ff)}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:64px}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 -apple-system,"PingFang SC",sans-serif}
main,header,nav>div{max-width:1640px;margin:auto;padding:0 24px}header{padding-top:32px;padding-bottom:20px}
h1{font-size:26px;line-height:1.3;margin:0 0 8px}header p{margin:0;max-width:72ch;color:var(--sub)}
nav{position:sticky;top:0;background:var(--bg);border-block:1px solid var(--line);z-index:1}nav>div{display:flex;flex-wrap:wrap;gap:4px 20px;padding-block:10px}
nav a{color:var(--fg);text-decoration:none;white-space:nowrap}nav a:hover{color:var(--acc)}nav b{font-weight:400;color:var(--sub);margin-left:5px}
h2{font-size:20px;margin:44px 0 0}.d{margin:2px 0 0;color:var(--sub)}article{margin-top:24px}h3{font-size:15px;margin:0;display:inline}article>p{display:inline;margin:0 0 0 10px;color:var(--sub)}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:8px}.slim{max-width:960px}
button{padding:0;border:1px solid var(--line);border-radius:8px;overflow:hidden;background:none;cursor:zoom-in;display:block}button:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
img{display:block;width:100%;height:auto}footer{height:60px}
dialog{width:100vw;height:100vh;max-width:none;max-height:none;border:0;margin:0;padding:0;background:#000f;color:#fff}dialog[open]{display:flex;flex-direction:column}
dialog p{margin:0;padding:8px 16px;font-size:14px;text-align:center}dialog img{flex:1;min-height:0;object-fit:contain;cursor:zoom-out}
@media(max-width:720px){.pair{grid-template-columns:1fr}}
</style>
<header><h1>Tenon ${version} 内测包界面截图</h1><p>共 ${n} 个界面，浅色深色各一张。“成品 App”那组拍的是安装包本身，其余用同一批代码现场构建。点图放大，左右键换界面，上下键换深浅。</p></header>
<nav><div>${nav.join("")}</div></nav><main>${sections.join("")}</main><footer></footer>
<dialog aria-label="放大查看"><p></p><img alt=""></dialog>
<script>
const all=[...document.querySelectorAll("button[data-k]")],d=document.querySelector("dialog"),big=d.querySelector("img"),cap=d.querySelector("p");let at=0;
function show(i){at=(i+all.length)%all.length;const s=all[at].firstChild;big.src=s.src;big.alt=s.alt;cap.textContent=s.alt;if(!d.open)d.showModal()}
all.forEach((b,i)=>b.onclick=()=>show(i));d.onclick=()=>d.close();d.onclose=()=>{all[at].scrollIntoView({block:"center",behavior:"instant"});all[at].focus()};
d.onkeydown=e=>{const s={ArrowRight:2,ArrowLeft:-2,ArrowUp:at%2?-1:1,ArrowDown:at%2?-1:1}[e.key];if(s){e.preventDefault();show(at+s)}};
</script></html>`;
}
