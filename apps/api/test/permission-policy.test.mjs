// Unit tests for the permission ceiling clamp.
// Runs on Node's native TypeScript type-stripping: node --test test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PERMISSION,
  clampPermission,
  isPermissionMode,
  maxPermissionFromEnv,
} from '../src/agents/permission-policy.ts';

test('missing request falls back to workspace-write', () => {
  const result = clampPermission(undefined, { max: 'workspace-write' });
  assert.equal(result.permission, 'workspace-write');
  assert.equal(result.clamped, false);
  assert.equal(DEFAULT_PERMISSION, 'workspace-write');
});

test('non-admin danger request is clamped to the cap', () => {
  const result = clampPermission('danger-full-access', {
    isAdmin: false,
    max: 'workspace-write',
  });
  assert.equal(result.permission, 'workspace-write');
  assert.equal(result.clamped, true);
});

test('a lower cap wins over a higher request', () => {
  const result = clampPermission('workspace-write', { max: 'read-only' });
  assert.equal(result.permission, 'read-only');
  assert.equal(result.clamped, true);
});

test('danger is kept when the cap allows it', () => {
  const result = clampPermission('danger-full-access', { max: 'danger-full-access' });
  assert.equal(result.permission, 'danger-full-access');
  assert.equal(result.clamped, false);
});

test('invalid values fall back to workspace-write', () => {
  const result = clampPermission('root', { max: 'danger-full-access' });
  assert.equal(result.permission, 'workspace-write');
  assert.equal(result.clamped, false);
  assert.equal(isPermissionMode('root'), false);
  assert.equal(isPermissionMode('read-only'), true);
});

test('mode ordering is read-only < workspace-write < danger-full-access', () => {
  for (const requested of ['read-only', 'workspace-write', 'danger-full-access']) {
    assert.equal(clampPermission(requested, { max: 'read-only' }).permission, 'read-only');
  }
  assert.equal(
    clampPermission('danger-full-access', { max: 'workspace-write' }).permission,
    'workspace-write',
  );
  assert.equal(
    clampPermission('read-only', { max: 'danger-full-access' }).permission,
    'read-only',
  );
});

test('maxPermissionFromEnv defaults and validates', () => {
  assert.equal(maxPermissionFromEnv({}), 'workspace-write');
  assert.equal(maxPermissionFromEnv({ OTEAM_MAX_PERMISSION: 'read-only' }), 'read-only');
  assert.equal(maxPermissionFromEnv({ OTEAM_MAX_PERMISSION: 'bogus' }), 'workspace-write');
});

test('without an explicit cap admins may reach danger, members may not', () => {
  assert.equal(
    clampPermission('danger-full-access', { isAdmin: true }).permission,
    'danger-full-access',
  );
  assert.equal(
    clampPermission('danger-full-access', { isAdmin: false }).permission,
    'workspace-write',
  );
});