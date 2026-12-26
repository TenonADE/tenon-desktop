// 首次部署（可重复运行）：建桶、部署 Worker、设置两个密钥、写本机配置。
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const here = import.meta.dirname;
const name = "tenon-design";
const configPath = join(homedir(), ".config/tenon-design/config.json");

function fail(message) {
  console.error(message);
  process.exit(1);
}

const missing = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"].filter((key) => !process.env[key]);
if (missing.length) fail(`缺少环境变量：${missing.join("、")}`);

/** 运行 wrangler 并回显输出；input 经 stdin 传入。 */
function wrangler(args, { input, allowFailure } = {}) {
  const result = spawnSync("npx", ["-y", "wrangler@4", ...args], {
    cwd: here,
    input: input ?? "",
    encoding: "utf8",
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  process.stdout.write(output);
  if (result.status !== 0 && !allowFailure) fail(`wrangler ${args.join(" ")} 失败`);
  return { ok: result.status === 0, output };
}

const config = existsSync(configPath) ? JSON.parse(readFileSync(configPath, "utf8")) : {};
config.appKey ||= randomBytes(32).toString("base64url");
config.adminKey ||= randomBytes(32).toString("base64url");

function save() {
  mkdirSync(dirname(configPath), { recursive: true, mode: 0o700 });
  chmodSync(dirname(configPath), 0o700);
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  chmodSync(configPath, 0o600);
}
// 先存密钥，中途失败后重跑仍用同一对
save();

if (!wrangler(["r2", "bucket", "create", name], { allowFailure: true }).ok) {
  wrangler(["r2", "bucket", "info", name]);
}
if (!wrangler(["r2", "bucket", "dev-url", "get", name]).output.includes("r2.dev URL is disabled")) {
  fail(`桶 ${name} 的 r2.dev 公开访问没有确认关闭，先执行 wrangler r2 bucket dev-url disable ${name}`);
}
if (!wrangler(["r2", "bucket", "domain", "list", name]).output.includes("no custom domains")) {
  fail(`桶 ${name} 可能绑定了自定义域名，先在控制台移除`);
}

const deployed = wrangler(["deploy"]).output;
config.url = deployed.match(/https:\/\/tenon-design\.[a-z0-9-]+\.workers\.dev/)?.[0] ?? config.url;
if (!config.url) fail("部署输出里没有 workers.dev 地址");

wrangler(["secret", "put", "APP_KEY"], { input: config.appKey });
wrangler(["secret", "put", "ADMIN_KEY"], { input: config.adminKey });

save();
rmSync(join(here, ".wrangler"), { recursive: true, force: true });
console.log(`完成：${config.url}，配置写在 ${configPath}`);
