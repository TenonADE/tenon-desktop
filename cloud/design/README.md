# tenon-design 接口

设计版 App 的反馈和更新文件，存在私有 R2 桶 `tenon-design`，经同名 Worker 读写。

| 密钥 | 放在哪 | 能做什么 |
| --- | --- | --- |
| `APP_KEY` | 打进设计版 App | `PUT /feedback/{id}/{file}`、`GET /latest.json`、`GET /app/{序号}.zip` |
| `ADMIN_KEY` | 只在开发电脑 | `GET /feedback`、`GET /feedback/{id}/{file}` |

`GET /app/` 另外接受 `?key=`。反馈列表只含已有 `feedback.json` 的条目，所以上传方要最后传 `feedback.json`。
`latest.json` 和 `app/*.zip` 不经接口写入，用 `wrangler r2 object put tenon-design/<键> --file <文件> --remote` 上传。

## 准备

1. Cloudflare 账号开通 R2，并在控制台 Workers & Pages 里注册过 workers.dev 子域名。
2. 建 API 令牌，只授权这一个账号，权限两项：
   - Account / Workers Scripts / Edit
   - Account / Workers R2 Storage / Edit
3. 凭据放环境变量，不写进文件：

```sh
export CLOUDFLARE_API_TOKEN=...
export CLOUDFLARE_ACCOUNT_ID=...
```

## 首次部署

一条命令（在仓库根目录）：

```sh
node cloud/design/setup.mjs
```

配置已存在时沿用里面的密钥重新部署。等价的手动步骤如下，在 `cloud/design/` 下执行：

```sh
# 1. 建桶
npx -y wrangler@4 r2 bucket create tenon-design

# 2. 确认没有公开访问：应显示 r2.dev 已 disabled、没有自定义域名
npx -y wrangler@4 r2 bucket dev-url get tenon-design
npx -y wrangler@4 r2 bucket domain list tenon-design

# 3. 部署，记下输出的 workers.dev 地址
npx -y wrangler@4 deploy

# 4. 生成两个密钥并写本机配置（把 url 换成上一步的地址）
mkdir -p -m 700 ~/.config/tenon-design
(umask 077; node -e '
  const key = () => require("crypto").randomBytes(32).toString("base64url");
  console.log(JSON.stringify({ url: process.argv[1], appKey: key(), adminKey: key() }, null, 2));
' https://tenon-design.<子域名>.workers.dev > ~/.config/tenon-design/config.json)

# 5. 设置密钥，经管道传入
node -p 'require(require("os").homedir()+"/.config/tenon-design/config.json").appKey' | npx -y wrangler@4 secret put APP_KEY
node -p 'require(require("os").homedir()+"/.config/tenon-design/config.json").adminKey' | npx -y wrangler@4 secret put ADMIN_KEY
```

## 换密钥

删掉 `~/.config/tenon-design/config.json` 里要换的 `appKey` 或 `adminKey` 字段，重跑 `node cloud/design/setup.mjs`。
旧密钥立即失效。换 `appKey` 后，已发出的设计版无法再传反馈和更新，需要用新密钥重新打包并手动发给设计师。

## 读反馈

```sh
node scripts/design-feedback.mjs pull   # 下载新反馈到 ~/Developer/tenon-design-feedback/ 并打印摘要
node scripts/design-feedback.mjs list   # 列出本机已有的
```

## 测试

```sh
node --test cloud/design/worker.test.mjs
```
