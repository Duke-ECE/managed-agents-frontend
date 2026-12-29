import assert from 'node:assert/strict'
import test from 'node:test'
import { groupMySandboxes } from '../src/lib/my-sandboxes.ts'

test('groups shared sessions once and distinguishes their access state', () => {
  const ready = { workspace_id: 'shared', phase: 'WORKSPACE_PHASE_READY' }
  const rows = groupMySandboxes([
    { session: { id: 'a', title: 'Current chat', status: 'active' }, workspace: ready },
    { session: { id: 'b', status: 'ended' }, workspace: { ...ready, admission_closed: true } },
    { session: { id: 'b', status: 'ended' }, workspace: ready },
    { session: { id: 'c', status: 'active' }, workspace: { phase: 'WORKSPACE_PHASE_ABSENT' } },
  ])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].title, 'Current chat')
  assert.deepEqual(rows[0].sessions, [
    { session_id: 'a', title: 'Current chat', admission_closed: false },
    { session_id: 'b', title: undefined, admission_closed: true },
  ])
})

test('keeps distinct legacy sandboxes and keeps an unverified status visible', () => {
  const rows = groupMySandboxes([
    { session: { id: 'a' }, workspace: { generation: '1', phase: 'WORKSPACE_PHASE_SLEEPING' } },
    { session: { id: 'b' } },
  ])
  assert.equal(rows.length, 2)
  assert.equal(rows[1].workspace.phase, undefined)
})
