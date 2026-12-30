import assert from 'node:assert/strict'
import { test } from 'node:test'
import { needsTitleProviderKey, restorePreviewTitleProvider } from '../src/lib/title-provider-settings.ts'

test('an existing title key is reusable only for the saved base URL', () => {
  const saved = { base_url: 'https://title.example/v1', has_api_key: true }
  assert.equal(needsTitleProviderKey(saved, ' https://title.example/v1 '), false)
  assert.equal(needsTitleProviderKey(saved, 'https://other.example/v1'), true)
  assert.equal(needsTitleProviderKey(saved, 'https://title.example/v2'), true)
  assert.equal(needsTitleProviderKey(null, saved.base_url), true)
})

test('legacy preview settings are rewritten without the original credential', () => {
  const settings = restorePreviewTitleProvider({
    base_url: 'https://title.example/v1', model: 'title-model', api_key: 'old-preview-value',
  })
  assert.deepEqual(JSON.parse(JSON.stringify(settings)), {
    base_url: 'https://title.example/v1', model: 'title-model', has_api_key: true,
  })
})
