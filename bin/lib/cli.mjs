import { DEFAULT_WEB_PORT, pkgVersion } from './constants.mjs';
import { startCommand } from './start.mjs';
import { doctorCommand } from './doctor.mjs';
import { initCommand } from './init.mjs';
import { daemonCommand } from './daemon.mjs';
import { stopCommand } from './stop.mjs';
import { statusCommand } from './status.mjs';
import { updateCommand } from './update.mjs';

const HELP = `oteam - 多智能体 AI 工作台 / multi-agent AI workspace

用法 / Usage:
  oteam [start] [--port <端口/port>] [--no-open]
  oteam daemon [--port <端口/port>]
  oteam stop
  oteam status
  oteam init
  oteam update
  oteam doctor
  oteam --version

命令 / Commands:
  start     前台启动（默认命令）/ start in the foreground (default)
  daemon    后台常驻运行，关闭终端仍继续 / run in the background, detached from the terminal
  stop      停止前台或后台实例 / stop the foreground or background instance
  status    查看运行状态、URL、PID、数据目录与沙箱配置 / show status, URLs, PIDs, data dir, sandbox config
  init      初始化数据目录、配置与数据库后退出 / initialize data, config and database, then exit
  update    升级到 npm 最新版并刷新 oteam 命令 / upgrade to the latest npm version and refresh the command
  doctor    检查运行环境 / check the runtime environment

参数 / Options:
  -p, --port <n>   Web 端口，默认 ${DEFAULT_WEB_PORT}（API 固定 5081）
                   Web port (default ${DEFAULT_WEB_PORT}; API stays on 5081)
  --no-open        启动后不自动打开浏览器（start）/ do not open the browser (start)
  -h, --help       显示帮助 / show help
  -v, --version    显示版本 / show version

配置 / Config: $OTEAM_HOME/oteam.env（默认 ~/.oteam/oteam.env）
数据 / Data:   $OTEAM_HOME（默认 ~/.oteam；后台日志 logs/oteam.log）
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

  switch (opts.command) {
    case 'start':
      await startCommand(opts);
      return;
    case 'init':
      await initCommand();
      return;
    case 'daemon':
      await daemonCommand({ port: opts.port });
      return;
    case 'stop':
      await stopCommand();
      return;
    case 'status':
      await statusCommand();
      return;
    case 'update':
      await updateCommand();
      return;
    case 'doctor':
      await doctorCommand();
      return;
    default:
      throw new Error(`未知命令：${opts.command}（--help 查看用法）`);
  }
}
