import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { DomoAvatar } from "./domo-avatar";

const html = (props: Partial<Parameters<typeof DomoAvatar>[0]>) => renderToStaticMarkup(<DomoAvatar id="a" mood="idle" size="30px" {...props} />);
/** 显示出来的图层。 */
const layers = (markup: string) => [...markup.matchAll(/<img [^>]*src="[^"]*\/([\w-]+)\.webp[^"]*"[^>]*class="([^"]*)"/g)]
  .flatMap(([, layer, classes]) => classes!.includes("invisible") ? [] : [layer]);

it("各状态叠放的图层", () => {
  expect(layers(html({}))).toEqual(["body", "idle"]);
  expect(layers(html({ mood: "working" }))).toEqual(["body", "working-eyes", "working-pupils"]);
  expect(layers(html({ mood: "needs" }))).toEqual(["body", "needs"]);
  expect(layers(html({ mood: "error" }))).toEqual(["body", "error"]);
});

it("没设、不认识和图片没读到时显示默认形象", () => {
  for (const avatar of [undefined, { type: "builtin", name: "没有这个" }, { type: "image", id: "x" }] as const) {
    expect(html({ avatar })).toContain('data-avatar="peak"');
  }
  expect(html({ avatar: { type: "builtin", name: "mushroom" } })).toContain('data-avatar="mushroom"');
});

it("大小由参数决定", () => {
  expect(html({ size: "72px" })).toContain("width:72px;height:72px;border-radius:26%");
});

it("上传的图片不叠图层，闲置时没有状态点", () => {
  const image = "data:image/png;base64,AAAA";
  const avatar = { type: "image", id: "x" } as const;
  const idle = html({ avatar, image });
  expect(idle).toContain(`src="${image}"`);
  expect(idle).toContain("border-radius:26%");
  expect(idle).not.toContain("rounded-full");
  for (const [mood, dot] of [["working", "bg-status-running"], ["needs", "bg-status-waiting-dot"], ["error", "bg-status-error"]] as const) {
    expect(html({ avatar, image, mood })).toContain(dot);
  }
});
