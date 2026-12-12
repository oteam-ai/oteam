#!/usr/bin/env node
// Assembles .release/oteam (main package) and .release/alias (@oteam-ai/oteam).
// By default dependencies are refreshed to the latest versions allowed by the
// declared semver ranges and the workspace is rebuilt before packaging. Pass
// --latest to upgrade across major versions (may require code migration).
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const API_DIR = join(ROOT, 'apps', 'api');
const WEB_DIR = join(ROOT, 'apps', 'web');
const SHARED_DIR = join(ROOT, 'packages', 'shared');
const PI_PACKAGE = '@earendil-works/pi-coding-agent';
const PI_VERSION_FALLBACK = '1.10.0';

function parseArgs(argv) {
  const args = {
    version: null,
    out: join(ROOT, '.release'),
    skipUpdate: false,
    skipBuild: false,
    latest: false,
  };
  const rest = [...argv];
  while (rest.length) {
    const arg = rest.shift();
    if (arg === '--version') args.version = rest.shift();
    else if (arg.startsWith('--version=')) args.version = arg.slice('--version='.length);
    else if (arg === '--out') args.out = resolve(rest.shift());
    else if (arg.startsWith('--out=')) args.out = resolve(arg.slice('--out='.length));
    else if (arg === '--skip-update' || arg === '--skip-latest') args.skipUpdate = true;
    else if (arg === '--skip-build') args.skipBuild = true;
    else if (arg === '--latest') args.latest = true;
    else throw new Error(`未知参数：${arg}`);
  }
  return args;
}

function fail(message) {
  throw new Error(message);
}

function run(command, args, options = {}) {
  console.log(`[release] $ ${[...command, ...args].join(' ')}`);
  const result = spawnSync(command[0], [...command.slice(1), ...args], {
    cwd: ROOT,
    stdio: 'inherit',
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    fail(`命令失败（exit ${result.status ?? result.signal}）：${[...command, ...args].join(' ')}`);
  }
}

function findOnPath(command) {
  const exts =
    process.platform === 'win32'
      ? ['', ...(process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';')].map((e) => e.toLowerCase())
      : [''];
  for (const dir of (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':').filter(Boolean)) {
    for (const ext of exts) {
      const candidate = join(dir, command + ext);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function findPnpm() {
  const candidates = [];
  if (process.env.OTEAM_PNPM) candidates.push(process.env.OTEAM_PNPM.trim().split(/\s+/));
  if (process.env.npm_execpath && /pnpm/i.test(process.env.npm_execpath)) {
    candidates.push([process.execPath, process.env.npm_execpath]);
  }
  candidates.push(['pnpm']);
  candidates.push(['corepack', 'pnpm']);
  candidates.push(['npx', '-y', 'pnpm@12.4.1']);
  for (const candidate of candidates) {
    const result = spawnSync(candidate[0], [...candidate.slice(1), '--version'], { stdio: 'ignore' });
    if (result.status === 0) {
      console.log(`[release] 使用 pnpm：${candidate.join(' ')}`);
      return candidate;
    }
  }
  fail('未找到 pnpm（可设置 OTEAM_PNPM 指定命令，例如 "npx -y pnpm@12.4.1"）');
}

function findNpm() {
  const npm = findOnPath(process.platform === 'win32' ? 'npm.cmd' : 'npm') ?? findOnPath('npm');
  if (!npm) fail('未找到 npm（用于版本查询与打包自检）');
  return npm;
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function resolveInstalledVersion(appDir, name) {
  const requireFromApp = createRequire(join(appDir, 'package.json'));
  try {
    return readJson(requireFromApp.resolve(`${name}/package.json`)).version ?? null;
  } catch {
    return null;
  }
}

function stripRange(spec) {
  return String(spec).replace(/^[\^~<>= ]+/, '').split(' ')[0];
}

function collectDependencies(pnpm) {
  const versions = {};
  const result = spawnSync(
    pnpm[0],
    [...pnpm.slice(1), 'list', '-r', '--prod', '--depth', '0', '--json'],
    { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  if (result.status === 0) {
    try {
      for (const project of JSON.parse(result.stdout)) {
        for (const [name, raw] of Object.entries(project.dependencies ?? {})) {
          if (name.startsWith('@oteam/')) continue;
          if (typeof raw !== 'string' || raw.startsWith('link:') || raw.startsWith('file:')) continue;
          versions[name] = raw.split('(')[0];
        }
      }
    } catch {
      console.warn('[release] 解析 pnpm list 输出失败，改用逐项解析');
    }
  }

  for (const appDir of [API_DIR, WEB_DIR]) {
    const pkg = readJson(join(appDir, 'package.json'));
    for (const [name, spec] of Object.entries(pkg.dependencies ?? {})) {
      if (name.startsWith('@oteam/') || versions[name]) continue;
      versions[name] = resolveInstalledVersion(appDir, name) ?? stripRange(spec);
    }
  }

  const prismaVersion =
    resolveInstalledVersion(API_DIR, 'prisma') ??
    resolveInstalledVersion(API_DIR, '@prisma/client');
  if (!prismaVersion) fail('无法确定 prisma 版本');
  versions.prisma = prismaVersion;
  versions['@prisma/client'] = resolveInstalledVersion(API_DIR, '@prisma/client') ?? prismaVersion;

  const npm = findNpm();
  const piResult = spawnSync(npm, ['view', PI_PACKAGE, 'version', '--json'], {
    encoding: 'utf8',
    timeout: 60000,
  });
  versions[PI_PACKAGE] =
    piResult.status === 0 ? JSON.parse(piResult.stdout.trim()) : PI_VERSION_FALLBACK;

  const sharedPkg = readJson(join(SHARED_DIR, 'package.json'));
  versions['@oteam/shared'] = sharedPkg.version;

  return Object.fromEntries(Object.entries(versions).sort(([a], [b]) => a.localeCompare(b)));
}

function copyTree(src, dest, skipRel) {
  if (!existsSync(src)) fail(`缺少构建产物：${src}`);
  cpSync(src, dest, {
    recursive: true,
    filter: (source) => {
      if (source === src) return true;
      const rel = relative(src, source).split(sep).join('/');
      return !skipRel(rel);
    },
  });
}

function writeJson(file, value) {
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function packCheck(npm, dir, { mustInclude = [], mustExclude = [] }) {
  const result = spawnSync(npm, ['pack', '--dry-run', '--json'], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, npm_config_loglevel: 'silent' },
  });
  if (result.status !== 0) {
    fail(`npm pack 自检失败（${dir}）：\n${result.stderr || result.stdout}`);
  }
  const parsed = JSON.parse(result.stdout);
  const entry = Array.isArray(parsed) ? parsed[0] : parsed;
  const files = entry.files.map((file) => file.path);
  for (const include of mustInclude) {
    if (!files.includes(include) && !files.some((file) => file.startsWith(include))) {
      fail(`发布包缺少文件：${include}（${dir}）`);
    }
  }
  for (const exclude of mustExclude) {
    if (files.some((file) => file === exclude || file.startsWith(exclude))) {
      fail(`发布包不应包含：${exclude}（${dir}）`);
    }
  }
  return entry;
}

function ensureBuilt(version) {
  const required = [
    join(API_DIR, 'dist', 'main.js'),
    join(API_DIR, 'generated', 'prisma', 'index.js'),
    join(WEB_DIR, '.next', 'BUILD_ID'),
    join(SHARED_DIR, 'dist', 'index.js'),
  ];
  const missing = required.filter((file) => !existsSync(file));
  if (missing.length) {
    fail(`缺少构建产物（版本 ${version}）：\n${missing.map((m) => `  - ${m}`).join('\n')}`);
  }
  const webBuildId = readFileSync(join(WEB_DIR, '.next', 'BUILD_ID'), 'utf8').trim();
  if (!webBuildId) fail('apps/web/.next/BUILD_ID 为空');
}

function assemble({ outDir, version, pnpm }) {
  rmSync(outDir, { recursive: true, force: true });
  const pkgDir = join(outDir, 'oteam');
  const aliasDir = join(outDir, 'alias');
  mkdirSync(pkgDir, { recursive: true });
  mkdirSync(aliasDir, { recursive: true });

  console.log('[release] 组装主包...');
  copyTree(join(ROOT, 'bin'), join(pkgDir, 'bin'), (rel) => rel === '.DS_Store');

  copyTree(join(API_DIR, 'dist'), join(pkgDir, 'apps', 'api', 'dist'), () => false);
  copyTree(join(API_DIR, 'prisma'), join(pkgDir, 'apps', 'api', 'prisma'), (rel) =>
    /\.db(-journal)?$/.test(rel) || rel.startsWith('dev.db'),
  );

  copyTree(join(WEB_DIR, '.next'), join(pkgDir, 'apps', 'web', '.next'), (rel) =>
    rel === 'cache' ||
    rel.startsWith('cache/') ||
    rel === 'types' ||
    rel.startsWith('types/') ||
    rel === 'dev' ||
    rel.startsWith('dev/'),
  );
  copyTree(join(WEB_DIR, 'public'), join(pkgDir, 'apps', 'web', 'public'), () => false);
  cpSync(join(WEB_DIR, 'next.config.mjs'), join(pkgDir, 'apps', 'web', 'next.config.mjs'));
  writeJson(join(pkgDir, 'apps', 'web', 'package.json'), {
    name: 'oteam-web',
    private: true,
    version,
  });

  cpSync(join(ROOT, 'LICENSE'), join(pkgDir, 'LICENSE'));
  cpSync(join(ROOT, 'README.md'), join(pkgDir, 'README.md'));
  if (existsSync(join(ROOT, 'README.en.md'))) {
    cpSync(join(ROOT, 'README.en.md'), join(pkgDir, 'README.en.md'));
  }

  const sharedPkgSource = readJson(join(SHARED_DIR, 'package.json'));
  const sharedTarget = join(pkgDir, 'node_modules', '@oteam', 'shared');
  mkdirSync(sharedTarget, { recursive: true });
  writeJson(join(sharedTarget, 'package.json'), {
    name: sharedPkgSource.name,
    version: sharedPkgSource.version,
    private: true,
    main: sharedPkgSource.main,
    types: sharedPkgSource.types,
    exports: sharedPkgSource.exports,
  });
  copyTree(join(SHARED_DIR, 'dist'), join(sharedTarget, 'dist'), () => false);

  const dependencies = collectDependencies(pnpm);
  const nextVersion = dependencies.next ?? resolveInstalledVersion(WEB_DIR, 'next');
  if (!nextVersion) fail('无法确定 next 版本');

  const common = {
    version,
    license: 'MIT',
    engines: { node: '>=20' },
    repository: { type: 'git', url: 'git+https://github.com/oteam-ai/oteam.git' },
    homepage: 'https://github.com/oteam-ai/oteam#readme',
    bugs: { url: 'https://github.com/oteam-ai/oteam/issues' },
    publishConfig: { access: 'public' },
  };

  writeJson(join(pkgDir, 'package.json'), {
    name: 'oteam',
    description:
      'Multi-user, multi-agent AI workspace (Next.js + NestJS + SQLite). Run with npx -y oteam.',
    keywords: ['oteam', 'ai', 'agents', 'workspace', 'nextjs', 'nestjs'],
    bin: { oteam: 'bin/oteam.mjs' },
    scripts: { postinstall: 'node bin/postinstall.mjs' },
    bundleDependencies: ['@oteam/shared'],
    dependencies,
    ...common,
  });

  writeJson(join(aliasDir, 'package.json'), {
    name: '@oteam-ai/oteam',
    description: 'Alias package for oteam. Run with npx -y @oteam-ai/oteam.',
    keywords: ['oteam', 'ai', 'agents', 'workspace'],
    bin: { oteam: 'bin/oteam.mjs' },
    dependencies: { oteam: version },
    ...common,
  });
  mkdirSync(join(aliasDir, 'bin'), { recursive: true });
  writeFileSync(
    join(aliasDir, 'bin', 'oteam.mjs'),
    `#!/usr/bin/env node
try {
  await import('oteam/bin/oteam.mjs');
} catch (err) {
  console.error(\`[oteam] 无法加载主包 oteam：\${err instanceof Error ? err.message : String(err)}\`);
  process.exit(1);
}
`,
  );
  cpSync(join(ROOT, 'LICENSE'), join(aliasDir, 'LICENSE'));
  writeFileSync(
    join(aliasDir, 'README.md'),
    `# @oteam-ai/oteam\n\nAlias of [oteam](https://www.npmjs.com/package/oteam).\n\n\`\`\`bash\nnpx -y @oteam-ai/oteam\n\`\`\`\n`,
  );

  console.log(`[release] next=${nextVersion}，依赖数量=${Object.keys(dependencies).length}`);
  return { pkgDir, aliasDir };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const rootVersion = readJson(join(ROOT, 'package.json')).version;
  const version = args.version ?? rootVersion;
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
    fail(`无效版本号：${version}`);
  }
  console.log(`[release] 版本：${version}，输出目录：${args.out}`);

  const pnpm = findPnpm();
  if (!args.skipUpdate) {
    console.log(
      args.latest
        ? '[release] 将所有依赖升级到最新版本（含大版本，构建可能失败）...'
        : '[release] 将依赖升级到各自声明范围内最新版本...',
    );
    run(
      pnpm,
      args.latest
        ? ['update', '-r', '--latest', '--include-workspace-root']
        : ['update', '-r', '--include-workspace-root'],
    );
  } else {
    console.log('[release] 跳过依赖升级（--skip-update）');
  }
  if (!args.skipBuild) {
    console.log('[release] 构建工作区...');
    run(pnpm, ['build']);
  } else {
    console.log('[release] 跳过构建（--skip-build）');
  }

  ensureBuilt(version);
  const { pkgDir, aliasDir } = assemble({ outDir: args.out, version, pnpm });

  const npm = findNpm();
  console.log('[release] 打包自检（npm pack --dry-run）...');
  const mainEntry = packCheck(npm, pkgDir, {
    mustInclude: [
      'bin/oteam.mjs',
      'apps/web/.next/BUILD_ID',
      'apps/web/.next/server',
      'apps/api/dist/main.js',
      'apps/api/prisma/schema.prisma',
      'node_modules/@oteam/shared/dist/index.js',
    ],
    mustExclude: [
      'apps/web/.next/cache',
      'apps/api/prisma/dev.db',
      'apps/api/generated',
    ],
  });
  const aliasEntry = packCheck(npm, aliasDir, {
    mustInclude: ['bin/oteam.mjs', 'package.json'],
  });

  const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  console.log(
    `[release] 主包 tarball：${mb(mainEntry.size)}（解压 ${mb(mainEntry.unpackedSize)}）；别名包 tarball：${mb(aliasEntry.size)}`,
  );
  console.log('[release] 完成。发布命令：');
  console.log(`  npm publish ${join(args.out, 'oteam')} --access public`);
  console.log(`  npm publish ${join(args.out, 'alias')} --access public`);
}

try {
  main();
} catch (err) {
  console.error(`[release] 失败：${err instanceof Error ? err.message : String(err)}`);
  if (process.env.OTEAM_DEBUG) console.error(err);
  process.exit(1);
}
