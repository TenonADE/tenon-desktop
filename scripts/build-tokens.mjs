// 由 tokens/*.json（DTCG）生成 src/renderer/styles/tokens.gen.css。
// --check 只在内存中生成并比较，不写文件。
import { readFile, writeFile } from "node:fs/promises";
import StyleDictionary from "style-dictionary";

const OUT = "src/renderer/styles/tokens.gen.css";

async function render(theme, selector, onlySemantic) {
  const sd = new StyleDictionary({
    source: ["tokens/primitive.json", `tokens/semantic.${theme}.json`],
    usesDtcg: true,
    log: { verbosity: "silent" },
    platforms: {
      css: {
        prefix: "tn",
        transforms: ["name/kebab", "fontFamily/css"],
        files: [
          {
            destination: "tokens.css",
            format: "css/variables",
            filter: onlySemantic ? (token) => token.filePath.includes("semantic") : undefined,
            options: { selector, outputReferences: true, showFileHeader: false },
          },
        ],
      },
    },
  });
  const [file] = await sd.formatPlatform("css");
  return String(file.output);
}

const css = [
  "/* 由 pnpm gen 根据 tokens/*.json 生成，请勿手改。 */",
  await render("light", ":root", false),
  await render("dark", ["@media (prefers-color-scheme: dark)", ":root"], true),
].join("\n");

if (process.argv.includes("--check")) {
  const current = await readFile(OUT, "utf8").catch(() => "");
  if (current !== css) {
    console.error(`${OUT} 与 tokens/ 不一致，请运行 pnpm gen`);
    process.exit(1);
  }
  console.log(`${OUT} 已是最新`);
} else {
  await writeFile(OUT, css);
  console.log(`已生成 ${OUT}`);
}
