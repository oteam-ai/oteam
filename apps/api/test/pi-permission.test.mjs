// Unit tests for the pi adapter's one-time approval gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { needsApproval } from '../src/agents/adapters/pi/permission.ts';

const CWD = '/home/tester/project';
const bash = (command) => ({ command });

test('read-only inspection pipeline with quoted sed script needs no approval', () => {
  const command = 'cd /workspace/work && env | grep -iE "api|key|token|openai|gemini|fal|replicate" | sed \'s/=.*$/=<hidden>/\' ; echo ---; ls scripts; ls .venv/bin | head -30';
  assert.equal(needsApproval('workspace-write', 'bash', bash(command), CWD), false);
  assert.equal(needsApproval('read-only', 'bash', bash(command), CWD), false);
});

test('operators inside quoted arguments are not redirections', () => {
  assert.equal(needsApproval('workspace-write', 'bash', bash('grep -E "a>b|c;d" file'), CWD), false);
  assert.equal(needsApproval('read-only', 'bash', bash('echo "a > b"'), CWD), false);
  assert.equal(needsApproval('workspace-write', 'bash', bash("sh -c 'echo hi > /etc/oteam-probe'"), CWD), true);
});

test('real redirections still gate by scope', () => {
  assert.equal(needsApproval('read-only', 'bash', bash('echo hi > out.txt'), CWD), true);
  assert.equal(needsApproval('workspace-write', 'bash', bash('echo hi > out.txt'), CWD), false);
  assert.equal(needsApproval('workspace-write', 'bash', bash('echo hi >> /etc/oteam-probe'), CWD), true);
  assert.equal(needsApproval('workspace-write', 'bash', bash('echo hi > "/etc/oteam-probe"'), CWD), true);
  assert.equal(needsApproval('workspace-write', 'bash', bash('echo hi > "out file.txt"'), CWD), false);
  assert.equal(needsApproval('read-only', 'bash', bash('echo hi > "out file.txt"'), CWD), true);
  assert.equal(needsApproval('workspace-write', 'bash', bash('make 2>&1'), CWD), false);
  assert.equal(needsApproval('workspace-write', 'bash', bash('echo hi > /dev/null'), CWD), false);
});

test('in-place edits and argument-path writes gate by scope', () => {
  assert.equal(needsApproval('workspace-write', 'bash', bash("sed -i 's/a/b/' file"), CWD), false);
  assert.equal(needsApproval('read-only', 'bash', bash("sed -i 's/a/b/' file"), CWD), true);
  assert.equal(needsApproval('workspace-write', 'bash', bash('rm /etc/oteam-probe'), CWD), true);
  assert.equal(needsApproval('workspace-write', 'bash', bash('touch notes.md'), CWD), false);
});

test('write/edit tools gate on the target path only', () => {
  assert.equal(needsApproval('workspace-write', 'write', { path: `${CWD}/a.txt` }, CWD), false);
  assert.equal(needsApproval('workspace-write', 'edit', { path: '/etc/oteam-probe' }, CWD), true);
  assert.equal(needsApproval('read-only', 'write', { path: `${CWD}/a.txt` }, CWD), true);
});

test('full access and unset mode never pause', () => {
  assert.equal(needsApproval('danger-full-access', 'bash', bash('rm -rf /'), CWD), false);
  assert.equal(needsApproval(undefined, 'write', { path: '/etc/oteam-probe' }, CWD), false);
});