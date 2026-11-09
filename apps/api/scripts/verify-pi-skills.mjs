// Smoke test: confirm the installed pi SDK discovers an oteam skill directory
// through a DefaultResourceLoader with additionalSkillPaths.
//
// Usage:
//   node scripts/verify-pi-skills.mjs <skill-dir> [agent-dir]
//
// The pi SDK is resolved from PI_SDK_PATH, then the standard package name, then
// the global node_modules of the running Node binary (the oteam pi adapter uses
// the same resolution order). Exits 0 with "SKIP" when the SDK is unavailable.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const skillDir = process.argv[2];
const explicitAgentDir = process.argv[3];
if (!skillDir) {
  console.error('usage: node scripts/verify-pi-skills.mjs <skill-dir> [agent-dir]');
  process.exit(2);
}
if (!existsSync(join(skillDir, 'SKILL.md'))) {
  console.error(`SKILL.md not found in ${skillDir}`);
  process.exit(2);
}

const PACKAGE_NAME = '@earendil-works/pi-coding-agent';

async function importFrom(candidate) {
  const entry = candidate.endsWith('.js')
    ? candidate
    : join(candidate, 'dist', 'index.js');
  if (!existsSync(entry)) throw new Error(`invalid pi SDK path: ${candidate}`);
  return import(pathToFileURL(entry).href);
}

async function loadSdk() {
  const errors = [];
  if (process.env.PI_SDK_PATH) {
    try {
      return await importFrom(process.env.PI_SDK_PATH);
    } catch (error) {
      errors.push(error);
    }
  }
  try {
    return await import(PACKAGE_NAME);
  } catch (error) {
    errors.push(error);
  }
  const globalRoot = join(dirname(dirname(process.execPath)), 'lib', 'node_modules');
  try {
    return await importFrom(join(globalRoot, PACKAGE_NAME));
  } catch (error) {
    errors.push(error);
  }
  console.warn(
    `SKIP pi SDK unavailable (${errors.map((error) => (error instanceof Error ? error.message : String(error))).join('; ')})`,
  );
  return null;
}

const sdk = await loadSdk();
if (sdk === null) {
  process.exit(0);
}

if (typeof sdk.DefaultResourceLoader !== 'function') {
  console.warn('SKIP pi SDK has no DefaultResourceLoader (too old)');
  process.exit(0);
}

const agentDir = explicitAgentDir ?? sdk.getAgentDir?.();
if (!agentDir) {
  console.warn('SKIP pi agent dir unavailable');
  process.exit(0);
}

const loader = new sdk.DefaultResourceLoader({
  cwd: dirname(skillDir),
  agentDir,
  additionalSkillPaths: [skillDir],
});
await loader.reload();

const result = loader.getSkills();
const skills = result.skills ?? [];
const ours = skills.find((skill) => skill.baseDir === skillDir || skill.filePath === join(skillDir, 'SKILL.md'));
if (!ours) {
  console.error(`FAIL skill not discovered. discovered: ${JSON.stringify(skills.map((skill) => ({ name: skill.name, baseDir: skill.baseDir })))}`);
  console.error(`diagnostics: ${JSON.stringify(result.diagnostics ?? [])}`);
  process.exit(1);
}
console.log(`PASS pi discovered skill name=${ours.name} description=${JSON.stringify(ours.description)}`);
console.log(`PASS skill path: ${ours.filePath}`);
