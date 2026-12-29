import assert from 'node:assert/strict'
import test from 'node:test'
import { workspaceLabel, workspaceRuntimeLabel, workspaceActions } from '../src/lib/workspace-status.ts'

test('workspace labels distinguish compute from file persistence', () => {
  assert.equal(workspaceLabel('WORKSPACE_PHASE_SLEEPING'), 'Sleeping')
  assert.equal(workspaceLabel('WORKSPACE_SAVE_STATE_NEVER_SAVED'), 'Never saved')
  assert.equal(workspaceLabel('WORKSPACE_SAVE_STATE_DIRTY_OR_UNKNOWN'), 'Changes may be unsaved')
  assert.equal(workspaceLabel(undefined), 'Unavailable')
})

test('workspace runtime copy describes the state without a sandbox identity', () => {
  assert.equal(workspaceRuntimeLabel('WORKSPACE_PHASE_ABSENT'), 'Not started')
  assert.equal(workspaceRuntimeLabel('WORKSPACE_PHASE_READY'), 'Running')
  assert.equal(workspaceRuntimeLabel('WORKSPACE_PHASE_RELEASED'), 'Stopped')
  assert.equal(workspaceRuntimeLabel('WORKSPACE_PHASE_SLEEPING'), 'Sleeping')
})

test('available controls follow the current workspace phase', () => {
  assert.deepEqual(workspaceActions('WORKSPACE_PHASE_READY'), ['pause', 'release'])
  assert.deepEqual(workspaceActions('WORKSPACE_PHASE_SLEEPING'), ['resume', 'release'])
  assert.deepEqual(workspaceActions('WORKSPACE_PHASE_BUSY'), [])
})
