import type {
  AgentToolDefinition,
  AgentToolHost,
  AgentToolResult,
} from '@lvce-editor/chat-tool-worker/parts/AgentToolHost/AgentToolHost.ts'
import type { ChatTraceMessage } from '../ChatApi/ChatApi.ts'
import type { SubagentResult } from './SubagentProtocol.ts'

interface DelegatedTask {
  readonly name: string
  readonly prompt: string
}

interface SubagentToolOptions {
  readonly limit: number
  readonly onTrace?:
    | ((event: ChatTraceMessage) => void | Promise<void>)
    | undefined
  readonly run: (
    prompt: string,
    onTrace: (event: ChatTraceMessage) => void | Promise<void>,
    // eslint-disable-next-line @typescript-eslint/prefer-readonly-parameter-types
    signal?: AbortSignal,
  ) => Promise<SubagentResult>
}

const toolName = 'delegate_tasks'

const parseTasks = (value: string): readonly DelegatedTask[] => {
  const parsed = JSON.parse(value) as { readonly tasks?: unknown } | null
  if (!Array.isArray(parsed?.tasks) || parsed.tasks.length === 0) {
    throw new Error('Provide a non-empty tasks array')
  }
  return parsed.tasks.map((task: Partial<DelegatedTask> | null) => {
    if (
      typeof task?.name !== 'string' ||
      !task.name.trim() ||
      task.name.length > 80 ||
      typeof task.prompt !== 'string' ||
      !task.prompt.trim() ||
      task.prompt.length > 16_000
    ) {
      throw new Error('Each task needs a name and a self-contained prompt')
    }
    return { name: task.name, prompt: task.prompt }
  })
}

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

export const withSubagentTool = (
  host: AgentToolHost,
  { limit, onTrace, run }: SubagentToolOptions,
): AgentToolHost => {
  let remaining = limit
  return {
    ...host,
    // eslint-disable-next-line @typescript-eslint/prefer-readonly-parameter-types
    async execute(call, signal): Promise<AgentToolResult> {
      if (call.name !== toolName) {
        return host.execute(call, signal)
      }
      let tasks: readonly DelegatedTask[]
      try {
        tasks = parseTasks(call.arguments)
      } catch (error) {
        return { content: getErrorMessage(error), isError: true }
      }
      if (tasks.length > remaining) {
        return {
          content: `Only ${remaining} subagent tasks remain in this run`,
          isError: true,
        }
      }
      remaining -= tasks.length
      const results = await Promise.allSettled(
        tasks.map(async ({ name, prompt }) => {
          const agent = { id: crypto.randomUUID(), name }
          const trace = (event: ChatTraceMessage): void | Promise<void> =>
            onTrace?.({ ...event, agent })
          await trace({
            content: name,
            customType: 'subagent.started',
            role: 'custom',
            timestamp: Date.now(),
          })
          let result: SubagentResult
          try {
            result = await run(prompt, trace, signal)
          } catch (error) {
            result = { output: getErrorMessage(error), status: 'failed' }
          }
          await trace({
            content: result.status === 'failed' ? result.output : name,
            customType: 'subagent.finished',
            isError: result.status === 'failed',
            role: 'custom',
            timestamp: Date.now(),
          })
          return result
        }),
      )
      return {
        content: JSON.stringify(
          // eslint-disable-next-line @typescript-eslint/prefer-readonly-parameter-types
          results.map((result, index) => ({
            name: tasks[index].name,
            ...(result.status === 'fulfilled'
              ? {
                  ...result.value,
                  output: result.value.output.slice(0, 12_000),
                }
              : { output: getErrorMessage(result.reason), status: 'failed' }),
          })),
        ),
        isError: false,
      }
    },
    async getDefinitions(): Promise<readonly AgentToolDefinition[]> {
      const tools = await host.getDefinitions()
      if (remaining === 0) {
        return tools
      }
      const definition: AgentToolDefinition = {
        description: `Run up to ${remaining} independent, read-only tasks in parallel, then return their findings. Each worker uses your model with a fresh conversation. Supply all context each task needs. Compare the findings before writing your final answer.`,
        inputSchema: {
          additionalProperties: false,
          properties: {
            tasks: {
              items: {
                additionalProperties: false,
                properties: {
                  name: { type: 'string' },
                  prompt: { type: 'string' },
                },
                required: ['name', 'prompt'],
                type: 'object',
              },
              type: 'array',
            },
          },
          required: ['tasks'],
          type: 'object',
        },
        name: toolName,
      }
      return [...tools, definition]
    },
  }
}
