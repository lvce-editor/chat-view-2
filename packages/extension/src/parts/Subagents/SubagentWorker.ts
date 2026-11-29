import type {
  AgentToolCall,
  AgentToolDefinition,
  AgentToolHost,
  AgentToolResult,
} from '@lvce-editor/chat-tool-worker/parts/AgentToolHost/AgentToolHost.ts'
import { createRpc } from '@lvce-editor/api'
import type {
  AgentBackend,
  AgentStepResult,
} from '../AgentBackend/AgentBackend.ts'
import type { ChatTraceMessage } from '../ChatApi/ChatApi.ts'
import type { SubagentResult, WorkerStep } from './SubagentProtocol.ts'

interface WorkerOptions {
  readonly backend: AgentBackend
  readonly modelId: string
  readonly onTrace: (event: ChatTraceMessage) => void | Promise<void>
  readonly prompt: string
  readonly readWorkspace: boolean
  readonly signal?: AbortSignal
  readonly toolHost: AgentToolHost
}

interface WorkerJob extends WorkerOptions {
  readonly signal: AbortSignal
  readonly tools: readonly AgentToolDefinition[]
}

const jobs = new Map<string, WorkerJob>()
const allowedTools = new Set([
  'execute_typescript',
  'get_workspace_uri',
  'read_file',
  'search_workspace',
])
const getJob = (id: string): WorkerJob => {
  const job = jobs.get(id)
  if (!job) {
    throw new Error('Subagent is no longer active')
  }
  job.signal.throwIfAborted()
  return job
}

const commandMap = {
  'ChatAgentHost.executeTool'(
    id: string,
    call: AgentToolCall,
  ): AgentToolResult | Promise<AgentToolResult> {
    const job = getJob(id)
    if (job.tools.every((tool) => tool.name !== call.name)) {
      return {
        content: 'This tool is unavailable to the subagent',
        isError: true,
      }
    }
    return job.toolHost.execute(call, job.signal)
  },
  'ChatAgentHost.runStep'(
    id: string,
    step: WorkerStep,
  ): Promise<AgentStepResult> {
    const job = getJob(id)
    return job.backend.runStep({
      ...step,
      modelId: job.modelId,
      onTextDelta() {},
      signal: job.signal,
      tools: job.tools,
    })
  },
  'ChatAgentHost.trace'(
    id: string,
    event: ChatTraceMessage,
  ): void | Promise<void> {
    return getJob(id).onTrace(event)
  },
}

type WorkerRpc = Awaited<ReturnType<typeof createRpc>>

const closeRpc = async (rpc: WorkerRpc): Promise<void> => {
  try {
    rpc.send('ChatAgent.close')
  } finally {
    await rpc.dispose()
  }
}

export const runSubagentWorker = async (
  // eslint-disable-next-line @typescript-eslint/prefer-readonly-parameter-types
  options: WorkerOptions,
): Promise<SubagentResult> => {
  const timeout = AbortSignal.timeout(15 * 60_000)
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeout])
    : timeout
  signal.throwIfAborted()
  const id = crypto.randomUUID()
  const { toolHost } = options
  await toolHost.beginTurn(id)
  const definitions = await toolHost.getDefinitions()
  const tools = definitions.filter((tool) => allowedTools.has(tool.name))
  const workspace = options.readWorkspace
    ? await toolHost.getWorkspaceContext()
    : 'Workspace read access is disabled.'
  signal.throwIfAborted()
  jobs.set(id, { ...options, signal, tools })
  const connection = createRpc({
    commandMap,
    id: 'builtin.chat-view-2.chat-agent-worker',
  })
  const cancelled = Promise.withResolvers<never>()
  const abort = (): void => cancelled.reject(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) {
    abort()
  }
  let rpc: WorkerRpc | undefined
  try {
    rpc = await Promise.race([connection, cancelled.promise])
    return await Promise.race([
      rpc.invoke('ChatAgent.run', {
        id,
        modelId: options.modelId,
        prompt: options.prompt,
        tools,
        workspaceContext: `${workspace}\nYou are a delegated read-only worker. Use the tools supplied to you and return your findings to the coordinator.`,
      }) as Promise<SubagentResult>,
      cancelled.promise,
    ])
  } finally {
    jobs.delete(id)
    signal.removeEventListener('abort', abort)
    if (rpc) {
      try {
        await closeRpc(rpc)
      } catch {
        // The worker may already have disconnected.
      }
    } else if (signal.aborted) {
      // A cancelled launch can resolve after the client stopped waiting for it.

      void connection.then(closeRpc).catch(() => {})
    }
  }
}
