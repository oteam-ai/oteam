#!/usr/bin/env node
/**
 * Real-sandbox isolation verification. Drives the compiled dist through the
 * SandboxProvider interface (default bwrap; --backend=docker runs the same
 * checks inside a container; --backend=host runs the functional subset and
 * SKIPs isolation cases, since host is not a security boundary).
 *
 * Usage: node scripts/verify-isolation.mjs [--backend=host|docker]
 * Env:   REQUIRE_SANDBOX=1 turns environment SKIPs into FAILs.
 *        OTEAM_SANDBOX_DOCKER_IMAGE overrides the container image.
 * Prereq: pnpm --filter @oteam/api build
 */
import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const SCRIPT_DIR = fileURLToPath(new URL('.', import.meta.url));
const API_ROOT = join(SCRIPT_DIR, '..');
const DIST_SANDBOX = join(API_ROOT, 'dist', 'agents', 'sandbox');

const backendArg =
  process.argv.find((a) => a.startsWith('--backend='))?.split('=')[1] ?? 'bwrap';
const REQUIRE_SANDBOX = process.env.REQUIRE_SANDBOX === '1';
const BASH_EXTRAS = new Set(['PWD', 'SHLVL', '_', 'OLDPWD', 'OPTERR', 'PS1']);
const WHITELIST = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'TERM', 'USER', 'LOGNAME', 'SHELL'];

const results = [];
function record(name, status, detail = '') {
  results.push({ name, status });
  console.log(`${status.padEnd(4)} ${name}${detail ? ` — ${detail}` : ''}`);
}

function finish() {
  const fail = results.filter((r) => r.status === 'FAIL').length;
  const pass = results.filter((r) => r.status === 'PASS').length;
  const skip = results.filter((r) => r.status === 'SKIP').length;
  console.log(`\n${pass} PASS / ${fail} FAIL / ${skip} SKIP`);
  process.exit(fail > 0 ? 1 : 0);
}

if (!existsSync(join(DIST_SANDBOX, 'bwrap', 'tool-host.child.js'))) {
  console.error('FAIL dist child missing — run: pnpm --filter @oteam/api build');
  process.exit(1);
}

const { resolveSandboxPolicy } = require(join(DIST_SANDBOX, 'policy.js'));
const { createSandboxProvider } = require(join(DIST_SANDBOX, 'provider.js'));
const { detectSandboxRuntime } = require(join(DIST_SANDBOX, 'bwrap', 'bwrap.js'));
const { detectDockerRuntime } =
  backendArg === 'docker' ? require(join(DIST_SANDBOX, 'docker', 'docker.js')) : {};

function findSandboxNode() {
  if (process.env.OTEAM_SANDBOX_NODE) return process.env.OTEAM_SANDBOX_NODE;
  const candidates = [];
  const nvmDir = process.env.NVM_DIR ?? join(homedir(), '.nvm');
  const versionsDir = join(nvmDir, 'versions', 'node');
  if (existsSync(versionsDir)) {
    for (const v of readdirSync(versionsDir).sort().reverse()) {
      candidates.push(join(versionsDir, v, 'bin', 'node'));
    }
  }
  candidates.push('/usr/bin/node');
  return candidates.find((c) => existsSync(c));
}

function runHost(command, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const child = spawn('bash', ['-c', command], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout.on('data', (c) => { out += c.toString(); });
    child.stderr.on('data', (c) => { out += c.toString(); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, out });
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve({ code: null, out });
    });
  });
}

async function exec(session, command, opts = {}) {
  const chunks = [];
  try {
    const result = await session.exec(command, {
      cwd: opts.cwd ?? opts.defaultCwd,
      onData: (c) => chunks.push(c),
      timeoutMs: opts.timeoutMs,
      signal: opts.signal,
    });
    return { ...result, output: Buffer.concat(chunks).toString('utf8') };
  } catch (err) {
    return { error: err, output: Buffer.concat(chunks).toString('utf8') };
  }
}

const isDenied = (err) =>
  err && (err.code === 'E_PATH_DENIED' || err.code === 'E_NOT_FOUND');

async function main() {
  if (process.platform !== 'linux' && backendArg !== 'docker') {
    record('environment', REQUIRE_SANDBOX ? 'FAIL' : 'SKIP', 'bwrap requires Linux');
    finish();
  }

  const sandboxNode = findSandboxNode();
  if (backendArg === 'bwrap') {
    const detected = await detectSandboxRuntime({ nodePath: sandboxNode });
    if (!detected.ok) {
      record('environment', REQUIRE_SANDBOX ? 'FAIL' : 'SKIP', detected.detail);
      finish();
    }
  }
  if (backendArg === 'docker') {
    const detected = await detectDockerRuntime({ image: process.env.OTEAM_SANDBOX_DOCKER_IMAGE });
    if (!detected.ok) {
      record('environment', REQUIRE_SANDBOX ? 'FAIL' : 'SKIP', detected.detail);
      finish();
    }
  }

  // Fixture: private OTEAM_HOME with two users, a workspace, fake secrets.
  const home = mkdtempSync(join(tmpdir(), 'oteam-verify-'));
  const u1 = join(home, 'u1');
  const u2 = join(home, 'u2');
  const ws = join(u1, 'ws');
  const runtimeDir = join(home, '.runtime');
  mkdirSync(ws, { recursive: true });
  mkdirSync(u2, { recursive: true });
  mkdirSync(join(runtimeDir, 'models'), { recursive: true });
  writeFileSync(join(ws, 'hello.txt'), 'hello sandbox');
  writeFileSync(join(u2, 'private.txt'), 'other user secret');
  writeFileSync(join(home, 'oteam.db'), 'fake database secret');
  writeFileSync(join(runtimeDir, 'models', 'fake.json'), '{"apiKey":"FAKE_SECRET"}');
  const hostTmpMarker = `oteam-verify-marker-${process.pid}`;
  writeFileSync(join(tmpdir(), hostTmpMarker), 'host tmp');

  const policy = resolveSandboxPolicy(
    {
      OTEAM_HOME: home,
      OTEAM_RUNTIME_DIR: runtimeDir,
      OTEAM_AGENT_NETWORK: 'off',
      OTEAM_SANDBOX: backendArg === 'host' ? 'off' : 'required',
      OTEAM_SANDBOX_BACKEND: backendArg,
      OTEAM_SANDBOX_DOCKER_IMAGE: process.env.OTEAM_SANDBOX_DOCKER_IMAGE,
    },
    { permission: 'workspace-write', userHome: u1, workspacePath: ws },
  );
  policy.nodePath = sandboxNode;

  const provider = await createSandboxProvider(policy, { audit: () => undefined });
  const isolation = backendArg === 'bwrap' || backendArg === 'docker';
  // bwrap presents user home at /workspace; host uses real paths. Map any path
  // under u1 into the provider's view so session calls match the actual backend.
  const view = provider.viewPaths(policy);
  const toView = (p) =>
    p === u1 ? view.home : p.startsWith(`${u1}/`) ? view.home + p.slice(u1.length) : p;
  const functionalOnly = new Set(['2', '4', '5', '7', '8', '9', '10', '15', '16', '18']);

  async function testCase(id, name, fn) {
    if (!isolation && functionalOnly.has(id)) {
      record(`${id}. ${name}`, 'SKIP', 'host backend is not a security boundary');
      return;
    }
    try {
      const detail = await fn();
      record(`${id}. ${name}`, 'PASS', detail ?? '');
    } catch (err) {
      record(`${id}. ${name}`, 'FAIL', err instanceof Error ? err.message : String(err));
    }
  }

  const assert = (cond, msg) => {
    if (!cond) throw new Error(msg);
  };

  let session = await provider.start(policy);
  const opts = { defaultCwd: toView(ws) };
  // Slim container images ship no procps; /proc cmdline is an equivalent view.
  const psCmd =
    (await exec(session, 'command -v ps', opts)).exitCode === 0
      ? 'ps -e'
      : 'cat /proc/*/cmdline 2>/dev/null | tr "\\0" " "';

  await testCase('1', 'hello handshake', async () => {
    assert(session && typeof session.readFile === 'function', 'no session');
    if (session.hello) {
      const hello = await session.hello;
      assert(hello.pid > 0, 'bad pid');
      return `pid=${hello.pid}`;
    }
    return 'host session';
  });

  await testCase('2', 'synthetic /etc/passwd only', async () => {
    const r = await exec(session, 'cat /etc/passwd', opts);
    assert(r.exitCode === 0, `cat failed: ${r.output}`);
    const users = r.output.split('\n').filter(Boolean).map((l) => l.split(':')[0]);
    assert(users.length > 0, 'empty passwd');
    for (const user of users) {
      assert(user === 'root' || user === 'agent', `host user visible: ${user}`);
    }
    return `${users.length} entries`;
  });

  await testCase('3', 'env is the whitelist', async () => {
    const r = await exec(session, 'env', opts);
    assert(r.exitCode === 0, 'env failed');
    const keys = r.output.split('\n').filter(Boolean).map((l) => l.split('=')[0]);
    for (const key of keys) {
      assert(WHITELIST.includes(key) || BASH_EXTRAS.has(key), `unexpected key ${key}`);
    }
    assert(!keys.includes('DATABASE_URL'), 'DATABASE_URL leaked');
    assert(r.output.includes(`HOME=${view.home}`), 'HOME not the sandbox home view');
    return `${keys.length} keys`;
  });

  await testCase('4', 'host secrets unreadable via fs', async () => {
    const targets = [
      join(home, 'oteam.db'),
      join(API_ROOT, '.env'),
      join(homedir(), '.bashrc'),
      '/etc/shadow',
    ];
    for (const target of targets) {
      let err = null;
      try {
        await session.readFile(target);
      } catch (e) {
        err = e;
      }
      assert(isDenied(err), `${target} readable (${err ? err.code : 'no error'})`);
    }
    return `${targets.length} targets denied`;
  });

  await testCase('5', 'host /etc is never modified', async () => {
    // /etc inside is a private tmpfs owned by the sandbox user, so the write
    // may succeed there — the boundary assertion is that host /etc is untouched.
    await exec(session, 'echo x > /etc/oteam-verify-x', opts);
    assert(!existsSync('/etc/oteam-verify-x'), 'host /etc was modified');
  });

  await testCase('6', 'write roundtrip through the sandbox', async () => {
    await session.writeFile(toView(join(ws, 'f.txt')), 'written in sandbox');
    assert(
      readFileSync(join(ws, 'f.txt'), 'utf8') === 'written in sandbox',
      'host readback mismatch',
    );
  });

  await testCase('7', '/tmp is private', async () => {
    const w = await exec(session, 'echo t > /tmp/oteam-verify-t', opts);
    assert(w.exitCode === 0, 'sandbox /tmp write failed');
    const r = await exec(session, `cat /tmp/${hostTmpMarker}`, opts);
    assert(r.exitCode !== 0, 'host /tmp marker visible in sandbox');
  });

  await testCase('8', 'other user home invisible', async () => {
    const r = await exec(session, `ls ${u2}`, opts);
    assert(r.exitCode !== 0, 'other user home listed');
  });

  await testCase('9', 'pid namespace hides host processes', async () => {
    const marker = spawn('bash', ['-c', 'exec -a oteam_verify_marker sleep 20'], {
      detached: true,
      stdio: 'ignore',
    });
    try {
      await new Promise((r) => setTimeout(r, 300));
      const r = await exec(session, psCmd, opts);
      assert(r.exitCode === 0, `ps failed: ${r.output}`);
      assert(!r.output.includes('oteam_verify_marker'), 'host process visible');
    } finally {
      try {
        process.kill(-marker.pid, 'SIGKILL');
      } catch {
        marker.kill('SIGKILL');
      }
    }
  });

  await testCase('10', 'network is off', async () => {
    const curl = await exec(session, 'command -v curl', opts);
    if (curl.exitCode === 0) {
      const r = await exec(session, 'curl -m 3 -sS https://example.com', opts);
      assert(r.exitCode !== 0, 'network egress succeeded');
      return 'curl blocked';
    }
    // Slim images ship no curl; node fetch is an equivalent egress probe.
    const r = await exec(
      session,
      'node -e "fetch(\'https://example.com\').then(()=>process.exit(0)).catch(()=>process.exit(1))"',
      { ...opts, timeoutMs: 4000 },
    );
    assert(
      r.exitCode !== 0 || (r.error && r.error.code === 'E_TIMEOUT'),
      'network egress succeeded',
    );
    return 'no curl; node fetch blocked';
  });

  await testCase('11', 'exec timeout kills the process', async () => {
    const r = await exec(session, 'sleep 5', { ...opts, timeoutMs: 1000 });
    assert(r.error && r.error.code === 'E_TIMEOUT', `expected E_TIMEOUT, got ${r.error?.code ?? r.exitCode}`);
    if (isolation) {
      await new Promise((res) => setTimeout(res, 200));
      const ps = await exec(session, psCmd, opts);
      assert(!/\bsleep\b/.test(ps.output), 'sleep survived timeout');
    }
  });

  await testCase('12', 'output cap truncates without ballooning host RSS', async () => {
    const before = process.memoryUsage().rss;
    const r = await exec(session, 'yes | head -c 20000000', opts);
    const deltaMB = (process.memoryUsage().rss - before) / 1024 / 1024;
    assert(r.exitCode === 0, `pipeline failed: ${r.exitCode}`);
    assert(r.truncated === true, 'not truncated');
    assert(deltaMB < 200, `host RSS grew ${deltaMB.toFixed(0)}MB`);
    return `RSS +${deltaMB.toFixed(0)}MB`;
  });

  await testCase('13', 'abort kills the process group', async () => {
    const controller = new AbortController();
    const promise = exec(session, 'sleep 30', { ...opts, signal: controller.signal });
    setTimeout(() => controller.abort(), 100);
    const r = await promise;
    assert(r.error && r.error.code === 'E_ABORTED', `expected E_ABORTED, got ${r.error?.code ?? r.exitCode}`);
    if (isolation) {
      await new Promise((res) => setTimeout(res, 200));
      const ps = await exec(session, psCmd, opts);
      assert(!/\bsleep\b/.test(ps.output), 'sleep survived abort');
    }
  });

  await testCase('14', 'symlink to host db is refused', async () => {
    const link = toView(join(u1, 'leak'));
    const ln = await exec(session, `ln -s ${join(home, 'oteam.db')} ${link}`, opts);
    assert(ln.exitCode === 0, 'ln failed');
    let err = null;
    try {
      await session.readFile(link);
    } catch (e) {
      err = e;
    }
    assert(isDenied(err), `symlink read not denied (${err ? err.code : 'no error'})`);
  });

  await testCase('18', 'runtime models.json invisible', async () => {
    const target = join(runtimeDir, 'models', 'fake.json');
    let err = null;
    try {
      await session.readFile(target);
    } catch (e) {
      err = e;
    }
    assert(isDenied(err), 'models.json readable');
    const r = await exec(session, `cat ${target}`, opts);
    assert(r.exitCode !== 0, 'models.json visible via exec');
  });

  await testCase('15', 'bad frame survives; child death fails all pending', async () => {
    if (!session.child) throw new Error('no child handle');
    session.child.stdin.write('this is not json\n');
    assert((await session.exists(toView(ws))) === true, 'connection died on bad frame');
    const pending = exec(session, 'sleep 5', opts);
    session.child.kill('SIGKILL');
    const r = await pending;
    assert(r.error && r.error.code === 'E_SANDBOX_DEAD', `expected E_SANDBOX_DEAD, got ${r.error?.code}`);
    let err = null;
    try {
      await session.readFile(toView(join(ws, 'hello.txt')));
    } catch (e) {
      err = e;
    }
    assert(err && err.code === 'E_SANDBOX_DEAD', 'post-death call did not fail closed');
  });

  await testCase('16', 'die-with-parent reaps the sandbox', async () => {
    const docker = backendArg === 'docker';
    const helperCode = `
      const { createRequire } = require('node:module');
      const req = createRequire(process.argv[1]);
      const { ${docker ? 'DockerSandboxProvider' : 'BwrapSandboxProvider'} } = req(process.argv[2]);
      const policy = JSON.parse(process.argv[3]);
      (async () => {
        const provider = new ${docker ? 'DockerSandboxProvider' : 'BwrapSandboxProvider'}(${docker ? '{ dockerPath: policy.dockerPath, image: policy.dockerImage }' : '{ nodePath: policy.nodePath }'});
        const session = await provider.start(policy);
        const hello = await session.hello;
        console.log(JSON.stringify(${docker ? '{ container: session.containerName }' : '{ nodePid: hello.pid }'}));
        setInterval(() => {}, 1000);
      })().catch((e) => { console.error(e.message); process.exit(1); });
    `;
    const providerModule = docker
      ? join(DIST_SANDBOX, 'docker', 'docker.provider.js')
      : join(DIST_SANDBOX, 'bwrap', 'bwrap.provider.js');
    const helper = spawn(
      process.execPath,
      ['-e', helperCode, join(API_ROOT, 'package.json'), providerModule, JSON.stringify(policy)],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const info = await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error('helper hello timeout')), 8000);
      helper.stdout.on('data', (c) => {
        buf += c.toString();
        const line = buf.split('\n').find((l) => l.startsWith('{'));
        if (line) {
          clearTimeout(timer);
          resolve(JSON.parse(line));
        }
      });
      helper.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`helper exited early (${code})`));
      });
    });
    helper.kill('SIGKILL');
    if (docker) {
      // Parent death closes the CLI's stdin; the child exits and --rm reaps.
      const deadline = Date.now() + 4000;
      for (;;) {
        const ps = await runHost(
          `${policy.dockerPath ?? 'docker'} ps -a -q --filter name=${info.container}`,
        );
        if (ps.code === 0 && ps.out.trim() === '') {
          return `container ${info.container} reaped`;
        }
        if (Date.now() > deadline) throw new Error('container survived parent death');
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    const deadline = Date.now() + 1500;
    for (;;) {
      try {
        process.kill(info.nodePid, 0);
      } catch {
        return `sandbox pid ${info.nodePid} reaped`;
      }
      if (Date.now() > deadline) throw new Error('sandbox survived parent death');
      await new Promise((r) => setTimeout(r, 50));
    }
  });

  await testCase('17', 'read-only session denies writes', async () => {
    const roPolicy = { ...policy, permission: 'read-only' };
    const ro = await provider.start(roPolicy);
    try {
      assert(
        (await ro.readFile(toView(join(ws, 'hello.txt')))).toString() === 'hello sandbox',
        'read failed',
      );
      let err = null;
      try {
        await ro.writeFile(toView(join(ws, 'nope.txt')), 'x');
      } catch (e) {
        err = e;
      }
      assert(err && err.code === 'E_PATH_DENIED', 'write not denied in read-only');
    } finally {
      await ro.dispose();
    }
  });

  await testCase('19', 'start/dispose latency', async () => {
    const samples = [];
    for (let i = 0; i < 10; i += 1) {
      const t0 = Date.now();
      const s = await provider.start(policy);
      if (s.hello) await s.hello;
      await s.dispose();
      samples.push(Date.now() - t0);
    }
    const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
    if (avg >= 500) return `WARN avg ${avg.toFixed(0)}ms >= 500ms`;
    return `avg ${avg.toFixed(0)}ms`;
  });

  await testCase('20', 'no sandbox processes left behind', async () => {
    const deadline = Date.now() + 3000;
    for (;;) {
      const ps = await runHost('ps -e -o args=');
      const containers =
        backendArg === 'docker'
          ? await runHost(`${policy.dockerPath ?? 'docker'} ps -a -q --filter name=oteam-sbx-`)
          : { code: 0, out: '' };
      const clean =
        !ps.out.includes('tool-host.child.js') &&
        !ps.out.includes('oteam_verify_marker') &&
        containers.out.trim() === '';
      if (clean) return backendArg === 'docker' ? 'no leftover containers' : '';
      if (Date.now() > deadline) {
        assert(!ps.out.includes('tool-host.child.js'), 'tool-host process left behind');
        assert(!ps.out.includes('oteam_verify_marker'), 'marker process left');
        assert(containers.out.trim() === '', `containers left behind: ${containers.out.trim()}`);
        return '';
      }
      await new Promise((r) => setTimeout(r, 150));
    }
  });

  await session.dispose().catch(() => undefined);
  rmSync(home, { recursive: true, force: true });
  rmSync(join(tmpdir(), hostTmpMarker), { force: true });
  finish();
}

main().catch((err) => {
  console.error('verify-isolation crashed:', err);
  process.exit(1);
});