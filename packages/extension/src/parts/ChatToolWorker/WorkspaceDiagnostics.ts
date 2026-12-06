import type { AgentDiagnostic } from '@lvce-editor/chat-tool-worker/parts/AgentToolHost/AgentToolHost.ts'
import { executeCommand } from '@lvce-editor/api'

type ExecuteCommand = (
  command: string,
  ...args: readonly unknown[]
) => Promise<unknown>

const command = 'Diagnostics.getDiagnostics'

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const toAgentDiagnostic = (value: unknown): AgentDiagnostic | undefined => {
  if (
    !isObject(value) ||
    typeof value.uri !== 'string' ||
    typeof value.message !== 'string' ||
    typeof value.rowIndex !== 'number' ||
    typeof value.columnIndex !== 'number'
  ) {
    return undefined
  }
  return {
    columnIndex: value.columnIndex,
    message: value.message,
    rowIndex: value.rowIndex,
    ...(typeof value.source === 'string' && { source: value.source }),
    ...(typeof value.type === 'string' && { type: value.type }),
    uri: value.uri,
  }
}

// Reads diagnostics through the Lvce diagnostics consumer API
// (Diagnostics.getDiagnostics). Without uris it checks all open editors.
export const getWorkspaceDiagnosticsWithCommand = async (
  execute: ExecuteCommand,
  uris?: readonly string[],
): Promise<readonly AgentDiagnostic[]> => {
  const diagnostics = await execute(command, uris)
  if (!Array.isArray(diagnostics)) {
    return []
  }
  return diagnostics
    .map(toAgentDiagnostic)
    .filter((diagnostic) => diagnostic !== undefined)
}

// Older Lvce versions do not have the diagnostics consumer API. An empty
// request is cheap and fails on those versions.
export const hasWorkspaceDiagnosticsWithCommand = async (
  execute: ExecuteCommand,
): Promise<boolean> => {
  try {
    await execute(command, [])
    return true
  } catch {
    return false
  }
}

export const getWorkspaceDiagnostics = (
  uris?: readonly string[],
): Promise<readonly AgentDiagnostic[]> =>
  getWorkspaceDiagnosticsWithCommand(executeCommand, uris)

export const hasWorkspaceDiagnostics = (): Promise<boolean> =>
  hasWorkspaceDiagnosticsWithCommand(executeCommand)
