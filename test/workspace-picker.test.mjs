import assert from 'node:assert/strict'
import test from 'node:test'
import { workspaceChoices } from '../src/lib/workspace-choices.ts'

const items = [
  { workspace_id: 'aaa', title: 'Workspace aaa' },
  { workspace_id: 'bbb', title: 'Workspace bbb' },
  { workspace_id: 'ccc', title: 'Workspace ccc' },
]
const recent = {
  aaa: { title: 'OSS 验证', usedAt: 2 },
  ccc: { title: 'Deploy preview', usedAt: 3 },
  missing: { title: 'Old chat', usedAt: 4 },
}

test('orders authorized workspaces by recent use with recognizable chat titles', () => {
  assert.deepEqual(workspaceChoices(items, recent, '').map(({ id, label }) => [id, label]), [
    ['ccc', 'Deploy preview'], ['aaa', 'OSS 验证'], ['bbb', 'Workspace bbb'],
  ])
})

test('searches chat titles, original names, and IDs case-insensitively', () => {
  for (const query of [' oss ', 'Workspace AAA', 'aaa', '验证']) {
    assert.deepEqual(workspaceChoices(items, recent, query).map(({ id }) => id), ['aaa'])
  }
})

test('prefers an authoritative project name over a stale recent label', () => {
  const renamed = [{ workspace_id: 'aaa', title: 'Renamed project' }]
  const stale = { aaa: { title: 'Old chat title', usedAt: 2 } }
  assert.deepEqual(workspaceChoices(renamed, stale, '').map(({ label }) => label), ['Renamed project'])
})
