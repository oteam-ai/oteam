import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const apiRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const resourceRoot = join(apiRoot, 'resources', 'pageindex');
const runtimeRoot = join(resourceRoot, 'runtime');
const isWindows = process.platform === 'win32';
const runtimePython = join(runtimeRoot, isWindows ? 'Scripts/python.exe' : 'bin/python');
const buildPython = process.env.OTEAM_PAGEINDEX_BUILD_PYTHON || (isWindows ? 'python' : 'python3');

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: apiRoot,
    encoding: 'utf8',
    stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    env: { ...process.env, PIP_DISABLE_PIP_VERSION_CHECK: '1' },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const details = options.capture ? `${result.stdout ?? ''}\n${result.stderr ?? ''}` : '';
    throw new Error(`${command} exited with ${result.status}\n${details}`.trim());
  }
  return result;
}

function build() {
  rmSync(runtimeRoot, { recursive: true, force: true });
  mkdirSync(resourceRoot, { recursive: true });
  run(buildPython, ['-m', 'venv', runtimeRoot]);
  run(runtimePython, ['-m', 'pip', 'install', '-r', join(resourceRoot, 'requirements.txt')]);
  const frozen = run(runtimePython, ['-m', 'pip', 'freeze'], { capture: true });
  writeFileSync(join(resourceRoot, 'requirements.lock'), frozen.stdout, { mode: 0o644 });
  console.log(`PageIndex runtime ready: ${runtimePython}`);
}

function check() {
  if (!existsSync(runtimePython)) {
    throw new Error('PageIndex runtime is missing. Run pnpm --filter @oteam/api knowledge:runtime:build');
  }
  if (!existsSync(join(resourceRoot, 'fonts', 'WenQuanYiMicroHei.ttc'))) {
    throw new Error('PageIndex document font is missing. Restore resources/pageindex/fonts.');
  }
  const version = run(runtimePython, ['--version'], { capture: true }).stdout.trim();
  const sdk = run(
    runtimePython,
    ['-c', 'from importlib.metadata import version; print(version("pageindex"))'],
    { capture: true },
  ).stdout.trim();
  const converter = run(
    runtimePython,
    ['-c', 'import olefile, reportlab, defusedxml, pypdfium2; print("ready")'],
    { capture: true },
  ).stdout.trim();
  console.log(`PageIndex runtime ${version}, SDK ${sdk}, document converter ${converter}`);
}

const command = process.argv[2] || 'check';
try {
  if (command === 'build') build();
  else if (command === 'check') check();
  else throw new Error(`Unknown command: ${command}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
