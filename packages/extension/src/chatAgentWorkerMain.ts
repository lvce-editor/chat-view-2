import { WebWorkerRpcClient } from '@lvce-editor/rpc'
import type { AgentStepOptions } from './parts/AgentBackend/AgentBackend.ts'
import type { SubagentRequest, SubagentResult, WorkerStep } from './parts/Subagents/SubagentProtocol.ts'
import { createAgentChatApi } from './parts/AgentChatApi/AgentChatApi.ts'
import { createMemoryTaskStore } from './parts/TaskStore/TaskStore.ts'

type Rpc = Awaited<ReturnType<typeof WebWorkerRpcClient.create>>

const host: { rpc?: Rpc } = {}

const getRpc = (): Rpc => {
  if (!host.rpc) {
    throw new Error('Chat agent worker RPC is not ready')
  }
  return host.rpc
}

const run = async (request: SubagentRequest): Promise<SubagentResult> => {
  const api = createAgentChatApi({
    backend: {
      async listModels() {
        return []
      },
      // The caller may supply callbacks and an AbortSignal. Only pass the request data.
      // eslint-disable-next-line @typescript-eslint/prefer-readonly-parameter-types
      runStep(options: AgentStepOptions) {
        const step: WorkerStep = {
          input: options.input,
          ...(options.previousResponseId && {
            previousResponseId: options.previousResponseId,
          }),
          ...(options.responseHistory && {
            responseHistory: options.responseHistory,
          }),
        }
        return getRpc().invoke('ChatAgentHost.runStep', request.id, step)
      },
    },
    store: createMemoryTaskStore(),
    toolHost: {
      beginTurn() {},
      execute(call) {
        return getRpc().invoke('ChatAgentHost.executeTool', request.id, call)
      },
      getChangedFiles() {
        return []
      },
      getDefinitions() {
        return request.tools
      },
      async getWorkspaceContext() {
        return request.workspaceContext
      },
      async revert() {
        return []
      },
    },
  })
  const task = await api.createTask(request.prompt, request.modelId, {
    async onTrace(event) {
      await getRpc().invoke('ChatAgentHost.trace', request.id, event)
    },
  })
  const answer = task.events.findLast((event) => event.type === 'assistant-message')?.text
  if (answer && task.status === 'completed') {
    return { output: answer, status: 'completed' }
  }
  const error = task.events.findLast((event) => event.type === 'error')
  return {
    output: error?.message || 'Worker ended without a final answer',
    status: 'failed',
  }
}

const main = async (): Promise<void> => {
  host.rpc = await WebWorkerRpcClient.create({
    commandMap: {
      'ChatAgent.close'() {
        globalThis.close()
      },
      'ChatAgent.run': run,
    },
  })
}

main()
