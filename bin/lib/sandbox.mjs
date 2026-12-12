import { accessSync, constants, existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';

export function findOnPath(command) {
  const exts =
    process.platform === 'win32'
      ? ['', ...(process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';')].map((ext) =>
          ext.toLowerCase(),
        )
      : [''];
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const candidate = join(dir, command + ext);
      if (!existsSync(candidate)) continue;
      try {
        accessSync(candidate, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
        return candidate;
      } catch {
        // not executable
      }
    }
  }
  return null;
}

export function sandboxNotice(env) {
  const backend = env.OTEAM_SANDBOX_BACKEND || 'bwrap';
  const mode = env.OTEAM_SANDBOX || 'auto';

  if (process.platform !== 'linux') {
    return '非 Linux 平台：沙箱模式被忽略，agent 工具直接在宿主机运行（仅建议单用户使用）。';
  }
  if (backend === 'host' || mode === 'off') {
    return '沙箱已关闭（backend=host 或 OTEAM_SANDBOX=off）：agent 工具直接在宿主机运行，仅建议开发环境使用。';
  }
  if (backend === 'docker') {
    if (!findOnPath('docker')) {
      return mode === 'required'
        ? '警告：选择了 docker 沙箱但未找到 docker 命令，agent 工具调用将被拒绝（OTEAM_SANDBOX=required）。'
        : '警告：选择了 docker 沙箱但未找到 docker 命令，agent 工具将回退到 host 后端（不是安全边界）。';
    }
    return 'docker 沙箱已启用：请确认本地已拉取镜像 oteamai/oteamos（docker pull oteamai/oteamos）。';
  }
  if (!findOnPath('bwrap')) {
    return mode === 'required'
      ? '警告：未找到 bubblewrap（bwrap），OTEAM_SANDBOX=required 时 agent 工具调用将被拒绝。可安装 bubblewrap，或改用 OTEAM_SANDBOX=auto/off。'
      : '警告：未找到 bubblewrap（bwrap），agent 工具将回退到 host 后端运行（不是安全边界）。建议安装 bubblewrap 或配置 docker 沙箱后端。';
  }
  return 'bubblewrap 沙箱可用。';
}
