export const SESSION_VIEWS = [
  { id: 'chat', label: 'Chat' },
  { id: 'trajectory', label: 'Trajectory' },
] as const

export type SessionView = (typeof SESSION_VIEWS)[number]['id']

/** Unknown or absent query values fall back to the Chat view. */
export function sessionViewFromSearch(params: URLSearchParams): SessionView {
  return params.get('view') === 'trajectory' ? 'trajectory' : 'chat'
}

/** Build the search string for a session view while keeping unrelated query
 * parameters intact. Chat is the default and is represented by no `view`. */
export function sessionViewSearch(current: URLSearchParams, view: SessionView): string {
  const next = new URLSearchParams(current)
  if (view === 'trajectory') next.set('view', 'trajectory')
  else next.delete('view')
  const query = next.toString()
  return query ? `?${query}` : ''
}
