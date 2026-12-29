import { useEffect, useState, type FormEvent } from 'react'
import {
  ApiError, getSandboxPolicy, updateSandboxPolicy,
  type SandboxPolicy, type SandboxPolicyBounds, type SandboxPolicyRevision,
} from '../../lib/chat-api'
import { Card } from '../../components/Primitives'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'

const fields = [
  ['idle_timeout_seconds', 'Idle time before sleep (seconds)'],
  ['sleep_retention_seconds', 'Sleep time before save and release (seconds)'],
] as const

export function SandboxPolicyEditor() {
  const [current, setCurrent] = useState<SandboxPolicyRevision>()
  const [draft, setDraft] = useState<SandboxPolicy>()
  const [bounds, setBounds] = useState<SandboxPolicyBounds[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setMessage('')
    getSandboxPolicy(controller.signal).then(({ current, bounds }) => {
      if (controller.signal.aborted) return
      setCurrent(current)
      setDraft(current.policy)
      setBounds(bounds)
    }).catch(() => {
      if (!controller.signal.aborted) setMessage('Could not load your sandbox policy.')
    })
    return () => controller.abort()
  }, [reload])

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!current || !draft || busy) return
    setBusy(true)
    setMessage('')
    try {
      const next = await updateSandboxPolicy(current.revision, {
        idle_pause_enabled: draft.idle_pause_enabled,
        idle_timeout_seconds: draft.idle_timeout_seconds,
        sleep_retention_seconds: draft.sleep_retention_seconds,
      })
      setCurrent(next)
      setDraft(next.policy)
      setMessage(`Saved revision ${next.revision}.`)
    } catch (err) {
      setMessage(err instanceof ApiError && err.status === 409
        ? 'Another change was saved. Reload your policy before editing.'
        : 'Save failed. Check the allowed ranges and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="mb-1 text-base font-semibold text-ink-100">My sandbox policy</h2>
          <p className="text-sm text-ink-300">Applies to new sandboxes. Existing sandboxes keep the policy they started with.</p>
        </div>
        {current && <span className="text-sm text-ink-300">Revision {current.revision}</span>}
      </div>
      {current && draft ? (
        <form onSubmit={(event) => { void save(event) }} className="space-y-3">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={draft.idle_pause_enabled}
              disabled={busy}
              onChange={(event) => setDraft({ ...draft, idle_pause_enabled: event.target.checked })}
            />
            Sleep when idle
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map(([field, label]) => {
              const bound = bounds.find((item) => item.field === field)
              return <label key={field} className="space-y-1 text-sm">
                <span>{label}</span>
                <Input
                  type="number"
                  required
                  step="1"
                  min={bound?.minimum}
                  max={bound?.maximum}
                  value={draft[field]}
                  disabled={busy}
                  onChange={(event) => setDraft({ ...draft, [field]: event.target.value })}
                />
                {bound && <span className="block text-xs text-ink-400">Allowed: {bound.minimum}–{bound.maximum} seconds</span>}
              </label>
            })}
          </div>
          <p className="text-xs text-ink-400">Deployment capacity, provider leases, archive timeouts and quotas are managed by the deployment and cannot be changed here.</p>
          <p className="text-xs text-ink-400">Deployment sandbox capacity: {draft.max_allocated_instances === undefined ? '—' : draft.max_allocated_instances === '0' ? 'Unlimited' : draft.max_allocated_instances}</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={busy}>Save policy</Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setReload((value) => value + 1)}>Reload</Button>
          </div>
        </form>
      ) : !message && <p role="status" className="text-sm text-ink-300">Loading your sandbox policy…</p>}
      {message && <p className="mt-2 text-sm" role="status">{message}</p>}
    </Card>
  )
}
