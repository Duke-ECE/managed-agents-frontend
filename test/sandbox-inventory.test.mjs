import assert from 'node:assert/strict'
import test from 'node:test'
import { sandboxMilestone, sandboxMatchesFilter, sandboxTotals, sandboxUsage } from '../src/lib/sandbox-inventory.ts'

test('counts one instance per workspace and separates uncertain state from running', () => {
  const entries = [
    { instance_id: 'a', workspace: { phase: 'WORKSPACE_PHASE_BUSY' }, sessions: [{ session_id: 's1' }, { session_id: 's2' }] },
    { instance_id: 'b', workspace: { phase: 'WORKSPACE_PHASE_SLEEPING' } },
    { instance_id: 'c', workspace: { phase: 'WORKSPACE_PHASE_UNKNOWN' } },
    { workspace: { phase: 'WORKSPACE_PHASE_UNKNOWN' } },
    { workspace: { phase: 'WORKSPACE_PHASE_RELEASED' } },
    { workspace: { phase: 'WORKSPACE_PHASE_ABSENT' } },
  ]
  assert.deepEqual(sandboxTotals(entries), { allocated: 3, running: 1, sleeping: 1, changing: 0, uncertain: 2 })
})

test('the current view includes transitions and uncertainty without a provider ID', () => {
  const entry = phase => ({ workspace: { phase } })
  assert.equal(sandboxMatchesFilter(entry('WORKSPACE_PHASE_PROVISIONING'), 'current'), true)
  assert.equal(sandboxMatchesFilter(entry('WORKSPACE_PHASE_UNKNOWN'), 'current'), true)
  assert.equal(sandboxMatchesFilter(entry('WORKSPACE_PHASE_RELEASED'), 'current'), false)
  assert.equal(sandboxMatchesFilter(entry('WORKSPACE_PHASE_RELEASED'), 'all'), true)
  assert.equal(sandboxMatchesFilter(entry('WORKSPACE_PHASE_SLEEPING'), 'sleeping'), false)
})

test('sleeping shows archive eligibility and released ignores historical deadlines', () => {
  const workspace = {
    phase: 'WORKSPACE_PHASE_SLEEPING',
    sleep_deadline: '2026-12-28T20:45:00Z',
    lease_deadline: '2026-12-28T20:15:00Z',
  }
  assert.deepEqual(sandboxMilestone(workspace), { label: 'Archive eligible', at: workspace.sleep_deadline })
  assert.equal(sandboxMilestone({ ...workspace, phase: 'WORKSPACE_PHASE_RELEASED' }), undefined)
})

test('running shows the earliest applicable deadline and pending operations take priority', () => {
  const workspace = {
    phase: 'WORKSPACE_PHASE_READY',
    idle_deadline: '2026-12-28T20:15:00Z',
    lease_deadline: '2026-12-28T20:12:00Z',
  }
  assert.deepEqual(sandboxMilestone(workspace), { label: 'Lease expires', at: workspace.lease_deadline })
  assert.deepEqual(sandboxMilestone({ ...workspace, operation_id: 'op' }), { label: 'Operation pending' })
})

test('summarizes owner sandbox usage from workspace state without provider instance IDs', () => {
  const entries = [
    { workspace: { phase: 'WORKSPACE_PHASE_READY', save_state: 'WORKSPACE_SAVE_STATE_SAVED', active_tasks: '2' } },
    { workspace: { phase: 'WORKSPACE_PHASE_SLEEPING', save_state: 'WORKSPACE_SAVE_STATE_SAVED' } },
    { workspace: { phase: 'WORKSPACE_PHASE_PROVISIONING', save_state: 'WORKSPACE_SAVE_STATE_NEVER' } },
    { workspace: { phase: 'WORKSPACE_PHASE_RELEASED', save_state: 'WORKSPACE_SAVE_STATE_SAVED' } },
    { workspace: { phase: 'WORKSPACE_PHASE_ABSENT' } },
  ]
  assert.deepEqual(sandboxUsage(entries), {
    current: 3, running: 1, sleeping: 1, changing: 1, uncertain: 0, saved: 3, activeTasks: 2,
  })
})
