import assert from 'node:assert/strict'
import test from 'node:test'
import { groupMySandboxes } from '../src/lib/my-sandboxes.ts'

test('groups shared sessions once and distinguishes their access state', () => {
  const ready = { workspace_id: 'shared', phase: 'WORKSPACE_PHASE_READY' }
  const rows = groupMySandboxes([
    { session: { id: 'a', title: 'Current chat', status: 'active', agent_id: 'coding', last_active: '2026-01-01T12:00:00Z' }, workspace: ready },
    { session: { id: 'b', status: 'ended' }, workspace: { ...ready, admission_closed: true } },
    { session: { id: 'b', status: 'ended' }, workspace: ready },
    { session: { id: 'c', status: 'active' }, workspace: { phase: 'WORKSPACE_PHASE_ABSENT' } },
  ])
  assert.equal(rows.length, 1)
  assert.equal(rows[0].title, 'Current chat')
  assert.deepEqual(rows[0].sessions, [
    { session_id: 'a', title: 'Current chat', agent_id: 'coding', last_active: '2026-01-01T12:00:00Z', admission_closed: false },
    { session_id: 'b', title: undefined, agent_id: undefined, last_active: undefined, admission_closed: true },
  ])
})

test('keeps catalog projects without chats and does not infer projects from failed status reads', () => {
  const rows = groupMySandboxes([
    { session: { id: 'a' }, workspace: { generation: '1', phase: 'WORKSPACE_PHASE_SLEEPING' } },
    { session: { id: 'b' } },
  ], [{ workspace_id: 'catalog', title: 'Saved project' }])
  assert.equal(rows.length, 2)
  assert.equal(rows[0].key, 'a')
  assert.equal(rows[1].key, 'catalog')
})
