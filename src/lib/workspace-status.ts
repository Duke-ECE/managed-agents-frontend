const labels: Record<string, string> = {
  WORKSPACE_PHASE_ABSENT: 'No sandbox',
  WORKSPACE_PHASE_PROVISIONING: 'Creating',
  WORKSPACE_PHASE_RESTORING: 'Restoring files',
  WORKSPACE_PHASE_READY: 'Ready',
  WORKSPACE_PHASE_BUSY: 'Running a task',
  WORKSPACE_PHASE_PAUSING: 'Pausing',
  WORKSPACE_PHASE_SLEEPING: 'Sleeping',
  WORKSPACE_PHASE_RESUMING: 'Resuming',
  WORKSPACE_PHASE_ARCHIVING: 'Saving files',
  WORKSPACE_PHASE_RELEASING: 'Releasing',
  WORKSPACE_PHASE_RELEASED: 'Released',
  WORKSPACE_PHASE_UNKNOWN: 'Needs inspection',
  WORKSPACE_PHASE_ERROR: 'Error',
  WORKSPACE_SAVE_STATE_NEVER_SAVED: 'Never saved',
  WORKSPACE_SAVE_STATE_DIRTY_OR_UNKNOWN: 'Changes may be unsaved',
  WORKSPACE_SAVE_STATE_SAVING: 'Saving',
  WORKSPACE_SAVE_STATE_SAVED: 'Saved',
  WORKSPACE_SAVE_STATE_FAILED: 'Save failed',
}

export function workspaceLabel(status?: string): string {
  return status ? labels[status] ?? 'Unavailable' : 'Unavailable'
}

export function workspaceRuntimeLabel(phase?: string): string {
  switch (phase) {
    case 'WORKSPACE_PHASE_ABSENT': return 'Not started'
    case 'WORKSPACE_PHASE_READY': return 'Running'
    case 'WORKSPACE_PHASE_RELEASED': return 'Stopped'
    default: return workspaceLabel(phase)
  }
}

export type WorkspaceAction = 'pause' | 'resume' | 'release'

export function workspaceActions(phase?: string): WorkspaceAction[] {
  switch (phase) {
    case 'WORKSPACE_PHASE_READY': return ['pause', 'release']
    case 'WORKSPACE_PHASE_SLEEPING': return ['resume', 'release']
    default: return []
  }
}
