// 由 tokens/*.json（DTCG）生成 tokens.gen.css，以及主题文件可以覆盖的 token 清单 theme-tokens.gen.ts。
// --check 只在内存中生成并比较，不写文件。
import { readFile, writeFile } from "node:fs/promises";
import StyleDictionary from "style-dictionary";

const NOTE = "由 pnpm gen 根据 tokens/*.json 生成，请勿手改。";

async function build(theme, selector, onlySemantic) {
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
  const { allTokens } = await sd.getPlatformTokens("css");
  return { css: String(file.output), tokens: allTokens };
}

const light = await build("light", ":root", false);
const dark = await build("dark", ["@media (prefers-color-scheme: dark)", ":root"], true);

// 主题文件能改语义颜色、圆角和字体；调色板和动画时长不开放。
const themeTokens = Object.fromEntries(light.tokens
  .filter((token) => token.filePath.includes("semantic") || ["radius", "font"].includes(token.path[0]))
  .map((token) => [token.path.join("."), {
    type: token.$type,
    light: token.$value,
    dark: dark.tokens.find((other) => other.name === token.name).$value,
  }]));

const outputs = {
  "src/renderer/styles/tokens.gen.css": [`/* ${NOTE} */`, light.css, dark.css].join("\n"),
  "src/shared/theme-tokens.gen.ts": `// ${NOTE}\nexport const themeTokens = ${JSON.stringify(themeTokens, null, 2)} as const;\n`,
};

for (const [path, content] of Object.entries(outputs)) {
  if (!process.argv.includes("--check")) {
    await writeFile(path, content);
    console.log(`已生成 ${path}`);
  } else if ((await readFile(path, "utf8").catch(() => "")) === content) {
    console.log(`${path} 已是最新`);
  } else {
    console.error(`${path} 与 tokens/ 不一致，请运行 pnpm gen`);
    process.exitCode = 1;
  }
}
