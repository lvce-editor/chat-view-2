import type { AgentToolCall, AgentToolHost, AgentToolResult } from '@lvce-editor/chat-tool-worker/parts/AgentToolHost/AgentToolHost.ts'
import { expect, jest, test } from '@jest/globals'
import type { SubagentResult } from '../src/parts/Subagents/SubagentProtocol.ts'
import { withSubagentTool } from '../src/parts/Subagents/SubagentToolHost.ts'

const host: AgentToolHost = {
  beginTurn() {},
  async execute() {
    return { content: 'workspace tool', isError: false }
  },
  getChangedFiles() {
    return []
  },
  getDefinitions() {
    return []
  },
  async getWorkspaceContext() {
    return ''
  },
  async revert() {
    return []
  },
}

const delegate = (...names: readonly string[]): AgentToolCall => ({
  arguments: JSON.stringify({
    tasks: names.map((name) => ({ name, prompt: name })),
  }),
  callId: 'call',
  name: 'delegate_tasks',
})

test('starts tasks concurrently and returns every result after the slowest worker', async () => {
  const slow = Promise.withResolvers<SubagentResult>()
  const started = Promise.withResolvers<void>()
  const onTrace = jest.fn<(message: unknown) => void>()
  const run = jest.fn(async (prompt: string): Promise<SubagentResult> => {
    if (prompt === 'slow') {
      started.resolve()
      return slow.promise
    }
    throw new Error('Worker failed')
  })
  const coordinator = withSubagentTool(host, { limit: 2, onTrace, run })
  const done = jest.fn(() => {})
  const result = (async (): Promise<AgentToolResult> => {
    const value = await coordinator.execute(delegate('slow', 'failed'))
    done()
    return value
  })()
  await started.promise
  expect(run).toHaveBeenCalledTimes(2)
  expect(done).not.toHaveBeenCalled()
  slow.resolve({ output: 'findings', status: 'completed' })
  const completed = await result
  expect(JSON.parse(completed.content)).toStrictEqual([
    { name: 'slow', output: 'findings', status: 'completed' },
    { name: 'failed', output: 'Worker failed', status: 'failed' },
  ])
  expect(onTrace).toHaveBeenCalledWith(
    expect.objectContaining({
      agent: expect.objectContaining({ name: 'slow' }),
      customType: 'subagent.finished',
    }),
  )
  expect(await coordinator.getDefinitions()).toStrictEqual([])
  const extra = await coordinator.execute(delegate('extra'))
  expect(extra.isError).toBe(true)
  expect(run).toHaveBeenCalledTimes(2)
})

test('validates a batch before spending any of the delegation limit', async () => {
  const run = jest.fn(
    async (): Promise<SubagentResult> => ({
      output: 'findings',
      status: 'completed',
    }),
  )
  const coordinator = withSubagentTool(host, { limit: 1, run })
  const oversized = await coordinator.execute(delegate('first', 'second'))
  expect(oversized.isError).toBe(true)
  expect(run).not.toHaveBeenCalled()
  const valid = await coordinator.execute(delegate('third'))
  expect(valid.isError).toBe(false)
  expect(run).toHaveBeenCalledTimes(1)
})
