# 发布到 npm（npx 安装）

发布产物支持两条等价命令：

```bash
npx -y oteam
npx -y @oteam-ai/oteam
```

- `oteam`：主包，包含 launcher、API `dist`、Web `.next` 与全部运行时依赖（`@oteam/shared` 以 bundled dependency 内嵌）。
- `@oteam-ai/oteam`：薄别名包，仅依赖 `oteam` 同版本并转发 bin。

## 一次性准备

1. npm 账号需要拥有包名 `oteam`，并已创建或加入 `@oteam-ai` 组织（scope）。
2. 生成 npm Access Token（Granular 或 Automation），对 `oteam` 与 `@oteam-ai/oteam` 具备读写/发布权限。
3. 在 GitHub 仓库添加 secret `NPM_TOKEN`（Settings → Secrets and variables → Actions）。
4. 仓库默认分支需包含 `.github/workflows/release.yml`。

## 发布流程

```bash
# 1. 更新根 package.json 的 version（必须与 tag 一致）
# 2. 提交版本变更
git add package.json
git commit -m "release: v0.2.0"

# 3. 打 tag 并推送，触发 GitHub Actions
git tag v0.2.0
git push origin main --tags
```

Workflow 会依次：

1. 校验 tag `vX.Y.Z` 与根 `package.json` 版本一致；
2. `pnpm install --no-frozen-lockfile`；
3. `node scripts/build-release.mjs --version X.Y.Z`
   - 默认执行 `pnpm update -r --include-workspace-root`，把全部依赖升级到**各自声明范围内**的最新版本（不跨大版本），再 `pnpm build`；
   - 需要跨大版本升级时可显式传入 `--latest`（可能因 Next/Prisma 等大版本变更导致构建失败，需先完成代码迁移）；
   - 组装 `.release/oteam` 与 `.release/alias`，依赖全部固定为安装后的精确版本；
   - 用 `npm pack --dry-run` 自检发布内容；
4. 依次 `npm publish` 主包与别名包。

> 升级到最新补丁/次版本通常兼容；如某次更新引入了需要构建脚本的新依赖，pnpm 会报 `ERR_PNPM_IGNORED_BUILDS`，请把对应包加入 `pnpm-workspace.yaml` 的 `allowBuilds` 后重试。发布脚本会改写工作区的 `pnpm-lock.yaml`（CI 中为临时目录，本地运行需自行决定是否保留）。

## 本地验证（不发布）

```bash
pnpm install --no-frozen-lockfile

# 使用当前锁定依赖构建并组装（推荐先跑通）
node scripts/build-release.mjs --skip-update

# 只组装、不重新构建
node scripts/build-release.mjs --skip-update --skip-build

# 打 tarball 并在临时项目中试运行
npm pack .release/oteam
TMP_PROJECT="$(mktemp -d)" && cd "$TMP_PROJECT" && npm init -y >/dev/null
npm install /path/to/oteam-0.1.0.tgz
OTEAM_HOME="$(mktemp -d)" ./node_modules/.bin/oteam --no-open
```

别名包依赖 registry 上已发布的 `oteam@<version>`，因此本地未发布时无法直接安装别名包；发布后用 `npx -y @oteam-ai/oteam@<version> --version` 验证。

## 产物结构

```
.release/oteam/
├── bin/                      # launcher（start / doctor / --port / --no-open）
├── apps/api/dist/            # NestJS 构建产物（含 dist/resources）
├── apps/api/prisma/          # schema 与 migrations（不含 dev.db）
├── apps/web/.next/           # Next 构建产物（不含 cache）
├── apps/web/public/
├── apps/web/next.config.mjs
├── node_modules/@oteam/shared/   # bundled dependency
├── LICENSE
└── package.json              # 依赖为精确版本
```

Prisma client 不随包发布：安装时 postinstall 会尽力生成，失败时 launcher 在首次启动时重新生成并初始化 `$OTEAM_HOME/oteam.db`。
