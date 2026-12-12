import { DEFAULT_WEB_PORT, pkgVersion } from './constants.mjs';
import { startCommand } from './start.mjs';
import { doctorCommand } from './doctor.mjs';

const HELP = `oteam - 多智能体 AI 工作台 / multi-agent AI workspace

用法 / Usage:
  oteam [start] [--port <端口/port>] [--no-open]
  oteam doctor
  oteam --version

命令 / Commands:
  start     启动 oteam（默认命令；首次运行会生成 Prisma client 并初始化数据库）
            Start oteam (default), initializing the database on first run
  doctor    检查运行环境 / check the runtime environment

参数 / Options:
  -p, --port <n>   Web 端口，默认 ${DEFAULT_WEB_PORT}（API 固定 5081）
                   Web port (default ${DEFAULT_WEB_PORT}; API stays on 5081)
  --no-open        启动后不自动打开浏览器 / do not open the browser
  -h, --help       显示帮助 / show help
  -v, --version    显示版本 / show version

配置 / Config: $OTEAM_HOME/oteam.env（默认 ~/.oteam/oteam.env）
数据 / Data:   $OTEAM_HOME（默认 ~/.oteam）
`;

function parseArgs(argv) {
  const opts = {
    command: 'start',
    port: DEFAULT_WEB_PORT,
    open: true,
    help: false,
    version: false,
  };
  let commandSet = false;
  const rest = [...argv];

  while (rest.length) {
    const arg = rest.shift();
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
      continue;
    }
    if (arg === '-v' || arg === '--version') {
      opts.version = true;
      continue;
    }
    if (arg === '--no-open') {
      opts.open = false;
      continue;
    }
    if (arg === '-p' || arg === '--port' || arg.startsWith('--port=')) {
      const raw = arg.startsWith('--port=') ? arg.slice('--port='.length) : rest.shift();
      const port = Number(raw);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`无效端口：${raw ?? '(缺失)'}`);
      }
      opts.port = port;
      continue;
    }
    if (arg.startsWith('-')) {
      throw new Error(`未知参数：${arg}（--help 查看用法）`);
    }
    if (!commandSet) {
      opts.command = arg;
      commandSet = true;
      continue;
    }
    throw new Error(`未知命令：${arg}（--help 查看用法）`);
  }

  return opts;
}

export async function main(argv) {
  const opts = parseArgs(argv);
  if (opts.help) {
    process.stdout.write(HELP);
    return;
  }
  if (opts.version) {
    process.stdout.write(`${pkgVersion()}\n`);
    return;
  }

  const major = Number(process.versions.node.split('.')[0]);
  if (major < 20) {
    throw new Error(`需要 Node.js 20 或更高版本，当前 ${process.version}`);
  }

  if (opts.command === 'start') {
    await startCommand(opts);
    return;
  }
  if (opts.command === 'doctor') {
    await doctorCommand();
    return;
  }
  throw new Error(`未知命令：${opts.command}（--help 查看用法）`);
}
