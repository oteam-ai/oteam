# 发布到 npm（npx 安装）

发布产物为单个 scoped 包 `@oteam-ai/oteam`，用户执行：

```bash
npx -y @oteam-ai/oteam
```

安装后的命令仍为 `oteam`。无 scope 的 `oteam` 名称被 npm 的相似度策略拒绝（403），因此不提供。

## 一次性准备

1. npm 账号拥有或加入 `@oteam-ai` 组织（https://www.npmjs.com/org/create），并具备发布权限。
2. 生成 npm Access Token：
   - **Classic → Automation**（可绕过 2FA），或
   - **Granular Access Token**：权限 Read and write，Packages 选 All packages（或选中 `@oteam-ai/oteam`），并勾选 **Bypass two-factor authentication**（账号需已开启 2FA）。
3. 在 GitHub 仓库添加 secret `NPM_TOKEN`（Settings → Secrets and variables → Actions）。
4. 仓库默认分支包含 `.github/workflows/release.yml`。

## 发布流程

```bash
# 1. 更新根 package.json 的 version（必须与 tag 一致）
# 2. 提交版本变更
git add package.json
git commit -m "release: v0.2.0"

# 3. 打 tag 并推送，触发 GitHub Actions
git tag v0.2.0
git push github main --tags
```

Workflow 会依次：

1. 校验 tag `vX.Y.Z` 与根 `package.json` 版本一致；
2. `pnpm install --no-frozen-lockfile`；
3. `node scripts/build-release.mjs --version X.Y.Z`
   - 默认执行 `pnpm update -r --include-workspace-root`，把全部依赖升级到**各自声明范围内**的最新版本（不跨大版本），再 `pnpm build`；
   - 需要跨大版本升级时可显式传入 `--latest`（可能因 Next/Prisma 等大版本变更导致构建失败，需先完成代码迁移）；
   - 组装 `.release/oteam`，依赖全部固定为安装后的精确版本；
   - 用 `npm pack --dry-run` 自检发布内容；
4. `npm stage publish .release/oteam --access public` 把版本提交到 npm 暂存队列（staged publishing，无需 2FA）。

### 批准上线（staged publishing）

CI 只能把版本提交到暂存队列，要让用户可安装还需维护者用 2FA 批准：

```bash
npm login                    # 本地登录有发布权限的账号
npx -y npm@latest stage list @oteam-ai/oteam
npx -y npm@latest stage approve <stage-id>   # 按提示输入 2FA 验证码
```

要求 npm CLI >= 11.15、Node >= 22.14（`npx npm@latest` 即可）。批准后 `latest` 标签指向该版本，`npx -y @oteam-ai/oteam` 即可使用。

> 首次 staged publish 会在注册表生成公开占位版本 `0.0.0-stage`，这是正常现象；它会留在 `versions` 列表中但不影响安装。
> 若需强制所有发布都走暂存审批（推荐），可在 npm 包设置中开启 “Require staged publishing”。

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
npm install /path/to/oteam-ai-oteam-0.1.0.tgz
OTEAM_HOME="$(mktemp -d)" ./node_modules/.bin/oteam --no-open
```

发布后可用 `npx -y @oteam-ai/oteam@<version> --version` 验证线上包（需先批准 staged 版本）。

## 产物结构

```
.release/oteam/                     # package name: @oteam-ai/oteam
├── bin/                            # launcher（start / doctor / --port / --no-open）
├── apps/api/dist/                  # NestJS 构建产物（含 dist/resources）
├── apps/api/prisma/                # schema 与 migrations（不含 dev.db）
├── apps/web/.next/                 # Next 构建产物（不含 cache）
├── apps/web/public/
├── apps/web/next.config.mjs
├── node_modules/@oteam/shared/     # bundled dependency
├── LICENSE
└── package.json                    # 依赖为精确版本
```

Prisma client 不随包发布：安装时 postinstall 会尽力生成，失败时 launcher 在首次启动时重新生成并初始化 `$OTEAM_HOME/oteam.db`。
