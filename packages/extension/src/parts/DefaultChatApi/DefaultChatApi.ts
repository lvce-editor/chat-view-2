import type { AgentFileSystemAccess } from '@lvce-editor/chat-tool-worker/parts/AgentToolHost/AgentToolHost.ts'
import { getWorkspaceUri } from '@lvce-editor/api'
import type { ChatApi } from '../ChatApi/ChatApi.ts'
import { createAgentChatApi } from '../AgentChatApi/AgentChatApi.ts'
import {
  type BackendConfiguration,
  resolveBackendConfiguration,
} from '../BackendConfiguration/BackendConfiguration.ts'
import { createRemoteAgentToolHost } from '../ChatToolWorker/ChatToolWorker.ts'
import { createContextCompactor } from '../ContextCompaction/ContextCompaction.ts'
import { createMockChatApi } from '../MockChatApi/MockChatApi.ts'
import { createOpenAiCompatibleBackend } from '../OpenAiCompatibleBackend/OpenAiCompatibleBackend.ts'
import { createProviderRoutingBackend } from '../ProviderRoutingBackend/ProviderRoutingBackend.ts'
import { createAccountTaskStore } from '../RemoteTaskStore/RemoteTaskStore.ts'
import {
  createResponsesBackend,
  getAgentInstructions,
} from '../ResponsesBackend/ResponsesBackend.ts'
import { withSubagentTool } from '../Subagents/SubagentToolHost.ts'
import { runSubagentWorker } from '../Subagents/SubagentWorker.ts'
import { createIndexedDbTaskStore } from '../TaskStore/TaskStore.ts'

export interface DefaultChatApiOptions {
  readonly accessToken?: string
  readonly computerUseEnabled?: boolean
  readonly configuration?: BackendConfiguration
  readonly fileSystemAccess?: AgentFileSystemAccess
  readonly onLoginRequired?: (reason?: string) => void
  readonly subagentLimit?: number
}

export const createDefaultChatApi = async ({
  accessToken: providedAccessToken,
  computerUseEnabled,
  configuration: providedConfiguration,
  fileSystemAccess,
  onLoginRequired,
  subagentLimit,
}: DefaultChatApiOptions = {}): Promise<ChatApi> => {
  const {
    accessToken,
    accountStorage,
    baseUrl,
    openAiWebSearch = true,
    providers = [],
    refreshAccessToken,
    responseMethod,
    titleModelId = 'gpt-6-luna',
    useMockBackend = false,
  } = providedConfiguration ||
  (await resolveBackendConfiguration(undefined, providedAccessToken))
  if (useMockBackend) {
    return createMockChatApi(120)
  }
  const backend = createProviderRoutingBackend(
    createResponsesBackend({
      accessToken,
      baseUrl,
      openAiWebSearch,
      ...(onLoginRequired && { onLoginRequired }),
      ...(refreshAccessToken && { refreshAccessToken }),
      responseMethod,
    }),
    providers.map((provider) => ({
      backend: createOpenAiCompatibleBackend({
        getInstructions: getAgentInstructions,
        provider,
      }),
      provider,
    })),
  )
  return createAgentChatApi({
    backend,
    contextCompactor: createContextCompactor(),
    // eslint-disable-next-line @typescript-eslint/prefer-readonly-parameter-types
    async createToolHost(task, options) {
      const workspaceUri = task.workspaceUri || ''
      const host = await createRemoteAgentToolHost(
        fileSystemAccess,
        workspaceUri,
        computerUseEnabled,
      )
      if (!subagentLimit) {
        return host
      }
      const readWorkspace = fileSystemAccess?.allowRead ?? true
      return withSubagentTool(host, {
        limit: subagentLimit,
        onTrace: options?.onTrace,
        // eslint-disable-next-line @typescript-eslint/prefer-readonly-parameter-types
        async run(prompt, onTrace, signal) {
          const readOnlyHost = await createRemoteAgentToolHost(
            { allowRead: readWorkspace, allowWrite: false, root: '.' },
            workspaceUri,
            false,
          )
          try {
            return await runSubagentWorker({
              backend,
              modelId: task.modelId,
              onTrace,
              prompt,
              readWorkspace,
              ...(signal && { signal }),
              toolHost: readOnlyHost,
            })
          } finally {
            await readOnlyHost.dispose()
          }
        },
      })
    },
    store: accountStorage
      ? await createAccountTaskStore({
          accessToken,
          baseUrl,
          ...(onLoginRequired && { onLoginRequired }),
          ...(refreshAccessToken && { refreshAccessToken }),
        })
      : createIndexedDbTaskStore(),
    titleModelId,
    workspaceUriProvider: async () => {
      try {
        return await getWorkspaceUri()
      } catch {
        return ''
      }
    },
  })
}
