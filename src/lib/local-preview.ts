import type { Session } from '@supabase/supabase-js'
import { needsTitleProviderKey, restorePreviewTitleProvider, type PreviewTitleProvider } from './title-provider-settings'
import { DEFAULT_UPLOAD_PROMPT, UPLOAD_MAX_BATCH_BYTES, UPLOAD_MAX_FILES, UPLOAD_MAX_FILE_BYTES, validUploadPath } from './project-attachments.ts'

/** A sample-data mode for the Vite dev server on this computer only. */
export const localPreviewEnabled =
  import.meta.env.DEV &&
  import.meta.env.VITE_LOCAL_PREVIEW === 'true' &&
  ['localhost', '127.0.0.1'].includes(window.location.hostname)

const LOGIN_KEY = 'managed-agents.local-preview-login'
const CHANGE_EVENT = 'managed-agents.local-preview-auth-change'

export function localPreviewSession(): Session | null {
  if (!localPreviewEnabled || sessionStorage.getItem(LOGIN_KEY) !== 'true') return null
  const now = new Date().toISOString()
  return {
    access_token: 'local-preview-only',
    refresh_token: 'local-preview-only',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: {
      id: 'local-preview-user',
      aud: 'authenticated',
      role: 'authenticated',
      email: 'preview@localhost',
      app_metadata: { provider: 'local-preview' },
      user_metadata: { name: 'Local preview' },
      created_at: now,
    },
  } as Session
}

export function enterLocalPreview(): void {
  sessionStorage.setItem(LOGIN_KEY, 'true')
  window.dispatchEvent(new Event(CHANGE_EVENT))
}

export function leaveLocalPreview(): void {
  sessionStorage.removeItem(LOGIN_KEY)
  window.dispatchEvent(new Event(CHANGE_EVENT))
}

export function onLocalPreviewAuthChange(callback: (session: Session | null) => void): () => void {
  const listener = () => callback(localPreviewSession())
  window.addEventListener(CHANGE_EVENT, listener)
  return () => window.removeEventListener(CHANGE_EVENT, listener)
}

const now = new Date().toISOString()
const ago = (days: number) => new Date(Date.now() - days * 86400000).toISOString()
const builtInId = 'a0000000-0000-0000-0000-000000000001'

type PreviewAgent = {
  id: string
  name: string
  description: string
  system_prompt: string
  llm_mode: 'platform_default' | 'custom'
  has_api_key: boolean
  llm_base_url: string
  llm_model: string
  tools: string[]
  visibility: 'platform' | 'private'
  created_at: string
  updated_at: string
}

const agents: PreviewAgent[] = [
  {
    id: builtInId, name: 'Default assistant', description: 'A helpful general-purpose assistant.',
    system_prompt: 'You are a helpful assistant.', llm_mode: 'platform_default', has_api_key: false,
    llm_base_url: '', llm_model: 'Platform default', tools: [], visibility: 'platform',
    created_at: ago(30), updated_at: ago(2),
  },
  {
    id: 'preview-agent-research', name: 'Research helper',
    description: 'Summarizes notes and helps plan the next step.',
    system_prompt: 'Help the user research and organize ideas.', llm_mode: 'platform_default',
    has_api_key: false, llm_base_url: '', llm_model: 'Platform default', tools: ['read'],
    visibility: 'private', created_at: ago(10), updated_at: ago(1),
  },
]

type PreviewSession = {
  id: string
  user_id: string
  status: 'active' | 'ended'
  title: string
  llm_model: string
  agent_id: string
  permission_mode?: 'read-only' | 'workspace-write'
  created_at: string
  last_active: string
  ended_at?: string
}

const sessions: PreviewSession[] = [
  { id: 'preview-session-1', user_id: 'local-preview-user', status: 'active', title: 'Inspect workspace',
    llm_model: 'Platform default', agent_id: builtInId, permission_mode: 'workspace-write', created_at: ago(1), last_active: ago(0.1) },
  { id: 'preview-session-2', user_id: 'local-preview-user', status: 'active', title: 'Summarize meeting notes',
    llm_model: 'Platform default', agent_id: 'preview-agent-research', permission_mode: 'read-only', created_at: ago(3), last_active: ago(2) },
  { id: 'preview-session-3', user_id: 'local-preview-user', status: 'ended', title: 'Earlier conversation',
    llm_model: 'Platform default', agent_id: builtInId, permission_mode: 'workspace-write', created_at: ago(7), last_active: ago(6), ended_at: ago(6) },
]

type PreviewMessage = { seq: number; role: string; content_json: string; created_at: string }
const message = (seq: number, role: string, content: string, date: string): PreviewMessage => ({
  seq, role, content_json: JSON.stringify({ content }), created_at: date,
})
const transcripts: Record<string, PreviewMessage[]> = {
  'preview-session-1': [
    message(1, 'user', 'Run pwd in the workspace.', ago(0.1)),
    message(2, 'assistant', 'I checked the working directory.', ago(0.1)),
    { seq: 3, role: 'tool_call', content_json: JSON.stringify({ tool: 'bash', arguments_json: '{"command":"pwd"}' }), created_at: ago(0.1) },
    { seq: 4, role: 'tool_result', content_json: JSON.stringify({ tool: 'bash', ok: true, output: '/workspace\n', error: '' }), created_at: ago(0.1) },
  ],
  'preview-session-2': [
    message(1, 'user', 'Summarize our meeting notes.', ago(2)),
    message(2, 'assistant', 'The team agreed on the next milestone and assigned owners for follow-up tasks.', ago(2)),
  ],
  'preview-session-3': [
    message(1, 'user', 'What should we review first?', ago(6)),
    message(2, 'assistant', 'Start with the user journey, then check the API and deployment status.', ago(6)),
  ],
}

const users = [
  { email: 'preview@localhost', role: 'admin', provider: 'local-preview', last_sign_in_at: now, created_at: ago(30) },
  { email: 'member@example.com', role: 'member', provider: 'github', last_sign_in_at: ago(1), created_at: ago(20) },
  { email: 'guest@example.com', role: 'guest', provider: 'github', last_sign_in_at: ago(4), created_at: ago(8) },
]

type PreviewKey = { id: string; name: string; prefix: string; created_at: string; revoked_at?: string }
const keys: PreviewKey[] = [
  { id: '00000000-0000-4000-8000-000000000001', name: 'Demo integration', prefix: 'ma_sk_8f1a3c2d', created_at: ago(2) },
]

let titleProvider: PreviewTitleProvider | null = null

type PreviewUploadFile = { id: string; path: string; size: number; uploaded: boolean }
type PreviewUploadBatch = { id: string; files: PreviewUploadFile[]; session?: string; imported?: boolean }
let uploadBatches: PreviewUploadBatch[] = []

const DATA_KEY = 'managed-agents.local-preview-data'
if (localPreviewEnabled) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(DATA_KEY) ?? 'null') as {
      agents?: PreviewAgent[]
      sessions?: PreviewSession[]
      transcripts?: Record<string, PreviewMessage[]>
      users?: typeof users
      keys?: PreviewKey[]
      titleProvider?: Parameters<typeof restorePreviewTitleProvider>[0]
      uploadBatches?: PreviewUploadBatch[]
    } | null
    if (saved?.agents) agents.splice(0, agents.length, ...saved.agents)
    if (saved?.sessions) sessions.splice(0, sessions.length, ...saved.sessions)
    if (saved?.transcripts) Object.assign(transcripts, saved.transcripts)
    if (saved?.users) users.splice(0, users.length, ...saved.users)
    if (saved?.keys) keys.splice(0, keys.length, ...saved.keys)
    if (saved?.uploadBatches) uploadBatches = saved.uploadBatches
    if (saved?.titleProvider !== undefined) {
      titleProvider = restorePreviewTitleProvider(saved.titleProvider)
      if (saved.titleProvider && 'api_key' in saved.titleProvider) savePreviewData()
    }
  } catch {
    // Corrupt preview fixtures fall back to the sample set above.
  }
}

function savePreviewData(): void {
  sessionStorage.setItem(DATA_KEY, JSON.stringify({ agents, sessions, transcripts, users, keys, titleProvider, uploadBatches }))
}

const json = (data: unknown, status = 200) => Response.json(data, { status })
const empty = () => new Response(null, { status: 204 })
const body = (init?: RequestInit): Record<string, unknown> => {
  try { return JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> }
  catch { return {} }
}

/** Intercepts every console API call in preview mode; nothing reaches production. */
export async function localPreviewFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input))
  const path = url.pathname
  const method = init?.method?.toUpperCase() ?? 'GET'
  const parts = path.split('/').filter(Boolean)

  if (path === '/api/me' && method === 'GET') {
    return json({ user_id: 'local-preview-user', email: 'preview@localhost', can_use_platform_llm: true, is_admin: true })
  }

  if (path === '/api/uploads' && method === 'POST') {
    const data = body(init)
    const manifest = Array.isArray(data.files) ? data.files : []
    const seen = new Set<string>()
    let total = 0
    const valid = manifest.length > 0 && manifest.length <= UPLOAD_MAX_FILES && manifest.every((entry) => {
      const file = entry as { path?: unknown; size?: unknown }
      const path = typeof file.path === 'string' ? file.path : ''
      const size = typeof file.size === 'number' ? file.size : -1
      const key = path.toLowerCase()
      if (!validUploadPath(path) || size < 0 || size > UPLOAD_MAX_FILE_BYTES || seen.has(key)) return false
      seen.add(key)
      total += size
      return true
    }) && total <= UPLOAD_MAX_BATCH_BYTES
    if (!valid) {
      return json({ error: 'invalid upload paths, or limits exceeded (200 files, 1 MiB per file, 100 MiB per batch)' }, 400)
    }
    const batch: PreviewUploadBatch = {
      id: crypto.randomUUID(),
      files: manifest.map((entry, index) => {
        const file = entry as { path: string; size: number }
        return { id: String(index), path: file.path, size: file.size, uploaded: false }
      }),
    }
    uploadBatches.push(batch)
    savePreviewData()
    return json({ id: batch.id, files: batch.files }, 201)
  }
  if (parts[1] === 'uploads' && parts[2]) {
    const batch = uploadBatches.find((item) => item.id === parts[2])
    if (!batch) return json({ error: 'Upload batch not found or expired' }, 404)
    if (parts.length === 3 && method === 'GET') return json({ id: batch.id, files: batch.files })
    if (parts.length === 3 && method === 'DELETE') {
      if (batch.session) return json({ error: 'upload is already bound' }, 409)
      uploadBatches = uploadBatches.filter((item) => item.id !== batch.id)
      savePreviewData()
      return empty()
    }
    if (parts[3] === 'files' && parts[4] && method === 'PUT') {
      if (batch.session) return json({ error: 'upload is already bound' }, 409)
      const file = batch.files.find((item) => item.id === parts[4])
      if (!file) return json({ error: 'file not found' }, 404)
      file.uploaded = true
      savePreviewData()
      return empty()
    }
  }

  if (path === '/api/keys' && method === 'GET') return json({ keys })
  if (path === '/api/keys' && method === 'POST') {
    const name = String(body(init).name ?? '').trim()
    if (!name) return json({ error: 'name is required' }, 400)
    const secret = `ma_sk_${crypto.randomUUID().replaceAll('-', '')}${crypto.randomUUID().replaceAll('-', '')}`
    const key: PreviewKey = { id: crypto.randomUUID(), name, prefix: secret.slice(0, 14), created_at: new Date().toISOString() }
    keys.unshift(key)
    savePreviewData()
    return json({ key, secret }, 201)
  }
  if (parts[1] === 'keys' && parts[2] && method === 'DELETE') {
    const key = keys.find(item => item.id === parts[2] && !item.revoked_at)
    if (!key) return json({ error: 'API key not found' }, 404)
    key.revoked_at = new Date().toISOString()
    savePreviewData()
    return empty()
  }

  if (path === '/api/admin/users' && method === 'GET') return json({ users })
  if (path === '/api/admin/members' && method === 'GET') {
    return json({ members: users.filter(user => user.role !== 'guest').map(user => ({
      email: user.email, role: user.role, added_by: 'local-preview-user', created_at: user.created_at,
    })) })
  }
  if (path === '/api/admin/members' && method === 'POST') {
    const data = body(init)
    const email = String(data.email ?? '').trim()
    const role = data.role === 'admin' ? 'admin' : 'member'
    const user = users.find(item => item.email === email)
    if (user) user.role = role
    else users.push({ email, role, provider: '', last_sign_in_at: '', created_at: now })
    savePreviewData()
    return empty()
  }
  if (parts[1] === 'admin' && parts[2] === 'members' && parts[3] && method === 'DELETE') {
    const user = users.find(item => item.email === decodeURIComponent(parts[3]))
    if (user) user.role = 'guest'
    savePreviewData()
    return empty()
  }
  if (path === '/api/admin/llm-providers/title' && method === 'GET') {
    return json({
      configured: titleProvider !== null,
      base_url: titleProvider?.base_url ?? '',
      model: titleProvider?.model ?? '',
      has_api_key: titleProvider?.has_api_key ?? false,
    })
  }
  if (path === '/api/admin/llm-providers/title' && method === 'PUT') {
    const data = body(init)
    const baseUrl = String(data.base_url ?? '').trim()
    const model = String(data.model ?? '').trim()
    if (!baseUrl || !model) return json({ error: 'base_url and model are required' }, 400)
    if (needsTitleProviderKey(titleProvider, baseUrl) && !String(data.api_key ?? '').trim()) {
      return json({ error: 'api_key is required for a new or changed base URL' }, 400)
    }
    titleProvider = { base_url: baseUrl, model, has_api_key: true }
    savePreviewData()
    return json({ configured: true, base_url: baseUrl, model, has_api_key: true })
  }
  if (path === '/api/admin/llm-providers/title' && method === 'DELETE') {
    titleProvider = null
    savePreviewData()
    return empty()
  }

  if (path === '/api/agents' && method === 'GET') return json({ agents })
  if (path === '/api/agents' && method === 'POST') {
    const data = body(init)
    const agent: PreviewAgent = {
      id: `preview-agent-${crypto.randomUUID()}`, name: String(data.name ?? 'New agent'),
      description: String(data.description ?? ''), system_prompt: String(data.system_prompt ?? ''),
      llm_mode: data.llm_mode === 'custom' ? 'custom' : 'platform_default',
      has_api_key: Boolean(data.llm_api_key), llm_base_url: String(data.llm_base_url ?? ''),
      llm_model: String(data.llm_model ?? 'Platform default'),
      tools: Array.isArray(data.tools) ? data.tools.map(String) : [],
      visibility: 'private', created_at: now, updated_at: now,
    }
    agents.unshift(agent)
    savePreviewData()
    return json(agent, 201)
  }
  if (parts[1] === 'agents' && parts[2] && parts.length === 3 && method === 'PATCH') {
    const agent = agents.find(item => item.id === parts[2] && item.visibility === 'private')
    if (!agent) return json({ error: 'Agent not found' }, 404)
    const data = body(init)
    agent.name = String(data.name ?? agent.name)
    agent.description = String(data.description ?? agent.description)
    agent.system_prompt = String(data.system_prompt ?? agent.system_prompt)
    agent.llm_mode = data.llm_mode === 'custom' ? 'custom' : 'platform_default'
    agent.llm_base_url = String(data.llm_base_url ?? agent.llm_base_url)
    agent.llm_model = String(data.llm_model ?? agent.llm_model)
    agent.tools = Array.isArray(data.tools) ? data.tools.map(String) : agent.tools
    if (data.llm_api_key) agent.has_api_key = true
    agent.updated_at = new Date().toISOString()
    savePreviewData()
    return json(agent)
  }
  if (parts[1] === 'agents' && parts[2] && parts.length === 3 && method === 'DELETE') {
    const index = agents.findIndex(item => item.id === parts[2] && item.visibility === 'private')
    if (index < 0) return json({ error: 'Agent not found' }, 404)
    agents.splice(index, 1)
    savePreviewData()
    return empty()
  }

  if (path === '/api/sessions' && method === 'GET') {
    const offset = Number(url.searchParams.get('offset') ?? 0)
    const limit = Number(url.searchParams.get('limit') ?? 50)
    return json({ sessions: sessions.slice(offset, offset + limit), has_more: offset + limit < sessions.length })
  }
  if (path === '/api/sessions' && method === 'POST') {
    const data = body(init)
    const id = `preview-session-${crypto.randomUUID()}`
    sessions.unshift({ id, user_id: 'local-preview-user', status: 'active', title: '',
      llm_model: 'Platform default', agent_id: String(data.agent_id ?? builtInId),
      permission_mode: data.permission_mode === 'read-only' ? 'read-only' : 'workspace-write',
      created_at: now, last_active: now })
    transcripts[id] = []
    savePreviewData()
    return json({ session_id: id }, 201)
  }
  if (parts[1] === 'sessions' && parts[2] && parts.length === 3 && method === 'GET') {
    const session = sessions.find(item => item.id === parts[2])
    return session ? json({ session }) : json({ error: 'Session not found' }, 404)
  }
  if (parts[1] === 'sessions' && parts[2]) {
    const id = parts[2]
    const session = sessions.find(item => item.id === id)
    if (!session) return json({ error: 'Session not found' }, 404)
    if (parts.length === 3 && method === 'DELETE') {
      if (url.searchParams.get('purge') === 'true') {
        sessions.splice(sessions.indexOf(session), 1)
        delete transcripts[id]
      } else {
        session.status = 'ended'
        session.ended_at = new Date().toISOString()
      }
      savePreviewData()
      return empty()
    }
    if (parts[3] === 'title' && parts[4] === 'regenerate' && method === 'POST') {
      const userMessage = (transcripts[id] ?? []).slice().reverse().find(message => message.role === 'user')
      if (!userMessage) return json({ error: 'This chat has no usable user messages' }, 400)
      const content = String((JSON.parse(userMessage.content_json) as { content?: string }).content ?? '').trim()
      if (!content) return json({ error: 'This chat has no usable user messages' }, 400)
      session.title = content.replace(/\s+/g, ' ').slice(0, 60).trim()
      savePreviewData()
      return json({ title: session.title })
    }
    if (parts[3] === 'title' && method === 'PATCH') {
      session.title = String(body(init).title ?? '')
      savePreviewData()
      return empty()
    }
    if (parts[3] === 'permission' && method === 'PATCH') {
      if (session.status === 'ended') return json({ error: 'session has ended' }, 410)
      session.permission_mode = body(init).permission_mode === 'read-only' ? 'read-only' : 'workspace-write'
      savePreviewData()
      return empty()
    }
    if (parts[3] === 'structured' && method === 'GET') return json({ messages: [] })
    if (parts[3] === 'cancel' && method === 'POST') return empty()
    if (parts[3] === 'messages' && method === 'GET') {
      const before = Number(url.searchParams.get('before_seq') ?? Infinity)
      const limit = Number(url.searchParams.get('limit') ?? 50)
      const all = (transcripts[id] ?? []).filter(item => item.seq < before)
      return json({ messages: all.slice(-limit), has_more: all.length > limit })
    }
    if (parts[3] === 'messages' && method === 'POST') {
      if (session.status === 'ended') return json({ error: 'Session ended' }, 410)
      const request = body(init)
      let content = String(request.content ?? '')
      let attachments: { name: string; path: string; size: number }[] = []
      const uploadBatchId = typeof request.upload_batch_id === 'string' ? request.upload_batch_id : ''
      if (uploadBatchId) {
        if (session.permission_mode === 'read-only') {
          return json({ error: 'project write access is required for uploads' }, 409)
        }
        const batch = uploadBatches.find((item) => item.id === uploadBatchId)
        if (!batch) return json({ error: 'upload batch not found or expired' }, 404)
        if (batch.session && batch.session !== id) return json({ error: 'upload belongs to a different session' }, 409)
        if (batch.files.some((file) => !file.uploaded)) return json({ error: 'upload is incomplete' }, 409)
        batch.session = id
        batch.imported = true
        attachments = batch.files.map((file) => ({
          name: file.path,
          path: `/workspace/uploads/${batch.id}/${file.path}`,
          size: file.size,
        }))
        if (!content.trim()) content = DEFAULT_UPLOAD_PROMPT
      }
      const list = transcripts[id] ?? (transcripts[id] = [])
      const userDate = new Date().toISOString()
      list.push({
        seq: list.length + 1,
        role: 'user',
        content_json: JSON.stringify({ content, ...(attachments.length ? { attachments } : {}) }),
        created_at: userDate,
      })
      const answer = 'This is a local UI preview. Your message stays in this browser session; no model or production API was called.'
      list.push(message(list.length + 1, 'assistant', answer, new Date().toISOString()))
      session.last_active = new Date().toISOString()
      if (!session.title) session.title = content.slice(0, 50)
      savePreviewData()
      const requestId = new Headers(init?.headers).get('X-Client-Request-Id') ?? 'preview-request'
      const frames = [
        `event: text_delta\ndata: ${JSON.stringify({ delta: answer })}\n\n`,
        `event: done\ndata: ${JSON.stringify({ request_message_id: requestId, status: 'completed', input_tokens: 0, output_tokens: 0 })}\n\n`,
      ]
      return new Response(frames.join(''), {
        headers: { 'Content-Type': 'text/event-stream', 'X-Client-Request-Id': requestId },
      })
    }
  }
  return json({ error: `No local preview fixture for ${method} ${path}` }, 404)
}
