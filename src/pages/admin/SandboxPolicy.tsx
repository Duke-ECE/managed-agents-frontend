import { useEffect, useState, type FormEvent } from 'react'
import { ApiError, getSandboxPolicy, updateSandboxPolicy, type SandboxPolicy, type SandboxPolicyBounds, type SandboxPolicyRevision } from '../../lib/chat-api'
import { Card } from '../../components/Primitives'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'

const fields = [
  ['idle_timeout_seconds', 'Idle time before sleep (seconds)'],
  ['sleep_retention_seconds', 'Sleep time before save and release (seconds)'],
  ['provider_lease_seconds', 'Alibaba instance lease (seconds)'],
  ['archive_timeout_seconds', 'Archive operation time limit (seconds)'],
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
    getSandboxPolicy(controller.signal).then(({ current, bounds }) => {
      if (controller.signal.aborted) return
      setCurrent(current)
      setDraft(current.policy)
      setBounds(bounds)
      setMessage('')
    }).catch(() => {
      if (!controller.signal.aborted) setMessage('Sandbox policy is unavailable.')
    })
    return () => controller.abort()
  }, [reload])

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!current || !draft || busy) return
    setBusy(true)
    setMessage('')
    try {
      // Preserve only settings supported by this editor.
      const policy = {
        idle_pause_enabled: draft.idle_pause_enabled,
        idle_timeout_seconds: draft.idle_timeout_seconds,
        sleep_retention_seconds: draft.sleep_retention_seconds,
        provider_lease_seconds: draft.provider_lease_seconds,
        archive_timeout_seconds: draft.archive_timeout_seconds,
      }
      const next = await updateSandboxPolicy(current.revision, policy)
      setCurrent(next)
      setDraft(next.policy)
      setMessage(`Saved revision ${next.revision}.`)
    } catch (err) {
      setMessage(err instanceof ApiError && err.status === 409
        ? 'Another change was saved. Reload the current policy before editing.'
        : 'Save failed. Check that the lease covers the archive time and scheduling margin.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="mb-5 p-4">
      <h2 className="mb-1 text-base font-semibold text-ink-100">Sandbox policy</h2>
      <p className="mb-3 text-sm text-ink-300">Changes apply to newly created instances.</p>
      {current && draft && (
        <form onSubmit={(event) => { void save(event) }} className="space-y-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={draft.idle_pause_enabled} disabled={busy} onChange={(event) => setDraft({ ...draft, idle_pause_enabled: event.target.checked })} />
            Sleep when idle
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map(([field, label]) => {
              const bound = bounds.find((item) => item.field === field)
              return <label key={field} className="space-y-1 text-sm">
                <span>{label}</span>
                <Input type="number" required step="1" min={bound?.minimum} max={bound?.maximum} value={draft[field]} disabled={busy}
                  onChange={(event) => setDraft({ ...draft, [field]: event.target.value })} />
              </label>
            })}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={busy}>Save sandbox policy</Button>
            <span className="text-sm text-ink-300">Revision {current.revision}</span>
          </div>
        </form>
      )}
      {message && <p className="mt-2 text-sm" role="status">{message}</p>}
      <button type="button" className="mt-2 text-sm underline" disabled={busy} onClick={() => setReload((value) => value + 1)}>Reload sandbox policy</button>
    </Card>
  )
}
