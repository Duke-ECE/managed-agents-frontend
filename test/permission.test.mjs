import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_PERMISSION_MODE, PERMISSION_OPTIONS, normalizePermissionMode,
  permissionDescription, permissionLabel,
} from '../src/lib/permission.ts'

test('legacy and unknown permission values fall back to project write', () => {
  assert.equal(DEFAULT_PERMISSION_MODE, 'workspace-write')
  assert.equal(normalizePermissionMode(undefined), 'workspace-write')
  assert.equal(normalizePermissionMode(''), 'workspace-write')
  assert.equal(normalizePermissionMode('workspace-write'), 'workspace-write')
  assert.equal(normalizePermissionMode('full-access'), 'workspace-write')
  assert.equal(normalizePermissionMode('read-only'), 'read-only')
})

test('permission options expose read-only and project-write labels', () => {
  assert.deepEqual(PERMISSION_OPTIONS.map(option => option.label), ['Read Only', 'Project Write'])
  assert.equal(permissionLabel('read-only'), 'Read Only')
  assert.equal(permissionLabel('workspace-write'), 'Project Write')
  assert.match(permissionDescription('read-only'), /File changes and shell commands are disabled/)
  assert.match(permissionDescription('workspace-write'), /modify project files/)
})
