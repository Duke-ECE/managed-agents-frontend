import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { ShieldCheck, ShieldX, UserPlus } from 'lucide-react'
import {
  ApiError,
  clearTitleProvider,
  getTitleProvider,
  listAdminUsers,
  removeMember,
  saveTitleProvider,
  upsertMember,
  type AdminUser,
  type TitleProvider,
} from '../../lib/chat-api'
import { needsTitleProviderKey } from '../../lib/title-provider-settings'
import DataTable, { type Column } from '../../components/DataTable'
import StatusBadge from '../../components/StatusBadge'
import ConfirmDialog from '../../components/ConfirmDialog'
import { PageHeader, Card, EmptyState, TableSkeleton } from '../../components/Primitives'
import { Button } from '../../components/ui/button'
import { Badge } from '../../components/ui/badge'
import { Select } from '../../components/ui/select'
import { Input } from '../../components/ui/input'
import { formatDateTime, timeAgo } from '../../utils/format'

const inputCls =
  'h-9 w-full rounded-lg border border-ink-700 bg-ink-850 px-3 text-[13px] text-ink-100 placeholder:text-ink-500 transition-colors focus:border-accent focus:outline-none'

const labelCls =
  'mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-400'

type RoleChoice = 'guest' | 'member' | 'admin'

const ROLE_OPTIONS = [
  { value: 'guest', label: 'guest' },
  { value: 'member', label: 'member' },
  { value: 'admin', label: 'admin' },
]

const INVITE_ROLE_OPTIONS = ROLE_OPTIONS.filter(option => option.value !== 'guest')

/**
 * Platform LLM access control — lists every registered user and lets an
 * admin change roles directly. "guest" (default) means no whitelist row and
 * no platform LLM access; members chat key-free, everyone else configures
 * their own API key. This is NOT login permission: sign-in is open to any
 * GitHub account. The backend is the real gate; this page only renders what
 * /api/admin/users allows (403/401 → no-permission state).
 */
export default function AdminPage() {
  const [users, setUsers] = useState<AdminUser[] | null>(null)
  const [loadError, setLoadError] = useState<{ status: number | null; message: string } | null>(null)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'admin' | 'member'>('member')
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [pendingEmail, setPendingEmail] = useState<string | null>(null)
  const [provider, setProvider] = useState<TitleProvider | null>(null)
  const [providerLoading, setProviderLoading] = useState(true)
  const [providerError, setProviderError] = useState<string | null>(null)
  const [providerBaseUrl, setProviderBaseUrl] = useState('')
  const [providerModel, setProviderModel] = useState('')
  const [providerApiKey, setProviderApiKey] = useState('')
  const providerKeyRequired = needsTitleProviderKey(provider, providerBaseUrl)
  const [providerBusy, setProviderBusy] = useState(false)
  const [providerFormError, setProviderFormError] = useState<string | null>(null)
  const [providerMessage, setProviderMessage] = useState<string | null>(null)
  const [confirmRemoveProvider, setConfirmRemoveProvider] = useState(false)

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      setUsers(await listAdminUsers())
    } catch (err) {
      setUsers(null)
      setLoadError({
        status: err instanceof ApiError ? err.status : null,
        message: err instanceof Error ? err.message : String(err),
      })
    }
  }, [])

  const loadProvider = useCallback(async () => {
    setProviderLoading(true)
    setProviderError(null)
    try {
      const next = await getTitleProvider()
      setProvider(next)
      setProviderBaseUrl(next.base_url)
      setProviderModel(next.model)
      setProviderApiKey('')
    } catch (err) {
      setProvider(null)
      setProviderError(err instanceof Error ? err.message : String(err))
    } finally {
      setProviderLoading(false)
    }
  }, [])

  useEffect(() => { void load(); void loadProvider() }, [load, loadProvider])

  const addMember = async (e: FormEvent) => {
    e.preventDefault()
    setFormError(null)
    setSubmitting(true)
    try {
      await upsertMember(email.trim(), role)
      setEmail('')
      setRole('member')
      await load()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const changeRole = async (user: AdminUser, next: RoleChoice) => {
    if (next === user.role || pendingEmail !== null) return
    setPendingEmail(user.email)
    setLoadError(null)
    try {
      if (next === 'guest') await removeMember(user.email)
      else await upsertMember(user.email, next)
      await load()
    } catch (err) {
      setLoadError({
        status: err instanceof ApiError ? err.status : null,
        message: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setPendingEmail(null)
    }
  }

  const saveProvider = async (e: FormEvent) => {
    e.preventDefault()
    setProviderFormError(null)
    setProviderMessage(null)
    setProviderBusy(true)
    try {
      const saved = await saveTitleProvider({
        base_url: providerBaseUrl.trim(),
        model: providerModel.trim(),
        api_key: providerApiKey.trim(),
      })
      setProvider(saved)
      setProviderBaseUrl(saved.base_url)
      setProviderModel(saved.model)
      setProviderApiKey('')
      setProviderError(null)
      setProviderMessage('Saved. Automatic chat titles now use this provider.')
    } catch (err) {
      setProviderFormError(err instanceof Error ? err.message : String(err))
    } finally {
      setProviderBusy(false)
    }
  }

  const removeProvider = async () => {
    setProviderFormError(null)
    setProviderMessage(null)
    setProviderBusy(true)
    try {
      await clearTitleProvider()
      setProvider({ configured: false, base_url: '', model: '', has_api_key: false })
      setProviderBaseUrl('')
      setProviderModel('')
      setProviderApiKey('')
      setProviderMessage('Removed. Automatic chat titles use the chat model again.')
    } catch (err) {
      setProviderFormError(err instanceof Error ? err.message : String(err))
    } finally {
      setProviderBusy(false)
      setConfirmRemoveProvider(false)
    }
  }

  const columns: Column<AdminUser>[] = [
    {
      key: 'email', header: 'Email',
      render: (u) => <span className="font-mono text-[12px] font-medium text-ink-50">{u.email}</span>,
    },
    {
      key: 'provider', header: 'Provider',
      render: (u) =>
        u.provider
          ? <StatusBadge status={u.provider} />
          : <span className="text-[12px] text-ink-500">—</span>,
    },
    {
      key: 'role', header: 'Role',
      render: (u) => (
        <Select
          ariaLabel={`Role for ${u.email}`}
          value={u.role}
          options={ROLE_OPTIONS}
          disabled={pendingEmail === u.email}
          onChange={(value) => void changeRole(u, value as RoleChoice)}
          className="h-8 px-2 text-[12px] text-ink-100"
        />
      ),
    },
    {
      key: 'lastSignIn', header: 'Last sign-in',
      render: (u) =>
        u.last_sign_in_at
          ? <span className="text-[12px] text-ink-400">{timeAgo(u.last_sign_in_at)}</span>
          : <span className="text-[12px] text-ink-500">never</span>,
    },
    {
      key: 'created', header: 'Created',
      render: (u) => <span className="text-[12px] text-ink-400">{formatDateTime(u.created_at)}</span>,
    },
  ]

  const noPermission = loadError && (loadError.status === 401 || loadError.status === 403)

  return (
    <div className="mx-auto max-w-[1200px]">
      <PageHeader
        title="LLM Access"
        description="Everyone who has signed in, with their platform LLM access. Guests (the default) configure their own API key; members and admins chat key-free. Sign-in is open to any GitHub account — this list does not control login."
      />

      {noPermission ? (
        <EmptyState
          icon={<ShieldX className="h-5 w-5" />}
          title="No permission"
          description="This area is restricted to admins. Ask an existing admin to grant you access."
        />
      ) : (
        <>
          {/* Optional platform model used only for automatic chat titles */}
          <Card className="mb-4 p-5 animate-fade-up">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-[15px] font-semibold text-ink-100">Title generation provider</h2>
                  {provider && (
                    <Badge variant={provider.configured ? 'default' : 'secondary'}>
                      {provider.configured ? 'Configured' : 'Not configured'}
                    </Badge>
                  )}
                </div>
                <p className="mt-1.5 max-w-3xl text-[12px] leading-relaxed text-ink-400">
                  Optional model used only for automatic chat titles; chat replies keep their own model. When unset,
                  automatic titles use the chat model. The title request includes only the user message used to
                  generate that title.
                </p>
              </div>
              {provider?.configured && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={providerBusy}
                  onClick={() => setConfirmRemoveProvider(true)}
                >
                  Remove
                </Button>
              )}
            </div>

            {providerLoading ? (
              <p className="mt-4 text-[12px] text-ink-400">Loading title provider…</p>
            ) : providerError ? (
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <p role="alert" className="rounded-lg border border-bad-line bg-bad-soft px-3 py-2 text-[12px] text-bad">
                  {providerError}
                </p>
                <Button type="button" variant="outline" size="sm" onClick={() => void loadProvider()}>
                  Retry
                </Button>
              </div>
            ) : (
              <form
                onSubmit={saveProvider}
                className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)_minmax(0,1fr)_auto] xl:items-end"
              >
                <label className="block">
                  <span className={labelCls}>Base URL</span>
                  <Input
                    type="url"
                    required
                    autoComplete="off"
                    value={providerBaseUrl}
                    onChange={(e) => setProviderBaseUrl(e.target.value)}
                    placeholder="https://api.example.com/v1"
                  />
                </label>
                <label className="block">
                  <span className={labelCls}>Model</span>
                  <Input
                    type="text"
                    required
                    autoComplete="off"
                    value={providerModel}
                    onChange={(e) => setProviderModel(e.target.value)}
                    placeholder="deepseek-chat"
                  />
                </label>
                <label className="block">
                  <span className={labelCls}>API key</span>
                  <Input
                    type="password"
                    required={providerKeyRequired}
                    autoComplete="new-password"
                    value={providerApiKey}
                    onChange={(e) => setProviderApiKey(e.target.value)}
                    placeholder={providerKeyRequired ? 'Enter a key for this URL' : 'Leave blank to keep the stored key'}
                  />
                </label>
                <Button
                  type="submit"
                  className="w-full xl:w-auto"
                  disabled={
                    providerBusy
                    || !providerBaseUrl.trim()
                    || !providerModel.trim()
                    || (providerKeyRequired && !providerApiKey.trim())
                  }
                >
                  {providerBusy ? 'Saving…' : provider?.configured ? 'Save changes' : 'Add provider'}
                </Button>
              </form>
            )}

            {providerFormError && (
              <p role="alert" className="mt-3 rounded-lg border border-bad-line bg-bad-soft px-3 py-2 text-[12px] text-bad animate-fade-in">
                {providerFormError}
              </p>
            )}
            {providerMessage && (
              <p role="status" className="mt-3 rounded-lg border border-good-line bg-good-soft px-3 py-2 text-[12px] text-good animate-fade-in">
                {providerMessage}
              </p>
            )}
          </Card>

          {/* Pre-grant access before a user's first login */}
          <Card className="mb-4 p-5 animate-fade-up">
            <form onSubmit={addMember} className="flex flex-wrap items-end gap-4">
              <label className="block min-w-56 flex-1">
                <span className={labelCls}>Email</span>
                <Input
                  type="email"
                  required
                  autoComplete="off"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="teammate@duke.edu"
                />
              </label>
              <label className="block">
                <span className={labelCls}>Role</span>
                <Select
                  value={role}
                  options={INVITE_ROLE_OPTIONS}
                  onChange={(value) => setRole(value as 'admin' | 'member')}
                  className={inputCls}
                />
              </label>
              <Button type="submit" disabled={submitting}>
                <UserPlus className="h-4 w-4" />
                {submitting ? 'Adding…' : 'Add member'}
              </Button>
            </form>
            {formError && (
              <p className="mt-3 rounded-lg border border-bad-line bg-bad-soft px-3 py-2 text-[12px] text-bad animate-fade-in">
                {formError}
              </p>
            )}
          </Card>

          {/* Users table */}
          <Card className="overflow-hidden animate-fade-up">
            {users === null && !loadError ? (
              <TableSkeleton rows={4} cols={5} />
            ) : loadError ? (
              <EmptyState
                icon={<ShieldCheck className="h-5 w-5" />}
                title="Failed to load users"
                description={loadError.message}
                action={<Button variant="outline" size="sm" onClick={() => void load()}>Retry</Button>}
              />
            ) : users !== null && users.length > 0 ? (
              <DataTable columns={columns} rows={users} rowKey={(u) => u.email} />
            ) : (
              <EmptyState
                icon={<ShieldCheck className="h-5 w-5" />}
                title="No users yet"
                description="Users appear here after their first sign-in; you can also pre-grant access with the form above."
              />
            )}
          </Card>

          <ConfirmDialog
            open={confirmRemoveProvider}
            title="Remove title generation provider?"
            message="Automatic chat titles will fall back to each chat's own model. Chat replies are unchanged."
            confirmLabel="Remove provider"
            danger
            onConfirm={() => void removeProvider()}
            onCancel={() => setConfirmRemoveProvider(false)}
          />
        </>
      )}
    </div>
  )
}
