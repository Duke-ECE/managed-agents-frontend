/**
 * Per-chat file-access presets, matching the wire values stored by
 * session-manager. Legacy sessions without a value behave as project write.
 */

export type PermissionMode = 'read-only' | 'workspace-write'

export const DEFAULT_PERMISSION_MODE: PermissionMode = 'workspace-write'

export const PERMISSION_OPTIONS: ReadonlyArray<{
  value: PermissionMode
  label: string
  description: string
}> = [
  {
    value: 'read-only',
    label: 'Read Only',
    description: 'Inspect project files. File changes and shell commands are disabled.',
  },
  {
    value: 'workspace-write',
    label: 'Project Write',
    description: 'Read and modify project files and run commands.',
  },
]

export function normalizePermissionMode(value: unknown): PermissionMode {
  return value === 'read-only' ? 'read-only' : DEFAULT_PERMISSION_MODE
}

export function permissionLabel(mode: PermissionMode): string {
  return PERMISSION_OPTIONS.find((option) => option.value === mode)?.label ?? mode
}

export function permissionDescription(mode: PermissionMode): string {
  return PERMISSION_OPTIONS.find((option) => option.value === mode)?.description ?? ''
}
