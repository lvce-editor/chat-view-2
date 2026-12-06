import { beforeEach, expect, jest, test } from '@jest/globals'
import {
  getWorkspaceDiagnosticsWithCommand,
  hasWorkspaceDiagnosticsWithCommand,
} from '../src/parts/ChatToolWorker/WorkspaceDiagnostics.ts'

const executeCommand =
  jest.fn<(command: string, ...args: readonly unknown[]) => Promise<unknown>>()

beforeEach(() => {
  executeCommand.mockReset()
})

test('reads diagnostics through the diagnostics consumer api', async () => {
  executeCommand.mockResolvedValue([
    {
      code: 2322,
      columnIndex: 6,
      endColumnIndex: 7,
      endRowIndex: 2,
      message: 'Type error',
      rowIndex: 2,
      source: 'ts',
      type: 'error',
      uri: 'file:///workspace/a.ts',
    },
    { message: 'missing position', uri: 'file:///workspace/a.ts' },
  ])

  await expect(
    getWorkspaceDiagnosticsWithCommand(executeCommand, [
      'file:///workspace/a.ts',
    ]),
  ).resolves.toEqual([
    {
      columnIndex: 6,
      message: 'Type error',
      rowIndex: 2,
      source: 'ts',
      type: 'error',
      uri: 'file:///workspace/a.ts',
    },
  ])
  expect(executeCommand).toHaveBeenCalledWith('Diagnostics.getDiagnostics', [
    'file:///workspace/a.ts',
  ])
})

test('detects whether the diagnostics consumer api exists', async () => {
  executeCommand.mockResolvedValueOnce([])
  await expect(
    hasWorkspaceDiagnosticsWithCommand(executeCommand),
  ).resolves.toBe(true)
  expect(executeCommand).toHaveBeenCalledWith('Diagnostics.getDiagnostics', [])

  executeCommand.mockRejectedValueOnce(
    new Error(
      'Command "Diagnostics.getDiagnostics" not found (renderer worker)',
    ),
  )
  await expect(
    hasWorkspaceDiagnosticsWithCommand(executeCommand),
  ).resolves.toBe(false)
})
