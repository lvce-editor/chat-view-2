import type {
  AgentBackend,
  AgentStepOptions,
  AgentStepResult,
} from '../AgentBackend/AgentBackend.ts'
import type { ChatAllowance, ChatModel } from '../ChatApi/ChatApi.ts'
import {
  type CustomProvider,
  getCustomModelId,
  parseCustomModelId,
} from '../CustomProviders/CustomProviders.ts'

export interface ProviderBackend {
  readonly backend: AgentBackend
  readonly provider: CustomProvider
}

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

// Keeps a failed provider visible in the picker without making it selectable.
const createUnavailableProviderModel = (
  provider: CustomProvider,
  error: unknown,
): ChatModel => ({
  available: false,
  id: getCustomModelId(provider.id, ''),
  label: provider.name,
  planEligible: true,
  unavailableReason: getErrorMessage(error),
})

// Routes `custom/<provider>/<model>` ids directly to user-configured providers
// and every other model to the Lvce backend.
export const createProviderRoutingBackend = (
  defaultBackend: AgentBackend,
  providers: readonly ProviderBackend[],
): AgentBackend => {
  if (providers.length === 0) {
    return defaultBackend
  }
  const getProviderBackend = (modelId: string): AgentBackend | undefined => {
    const parsed = parseCustomModelId(modelId)
    if (!parsed) {
      return undefined
    }
    const match = providers.find(
      ({ provider }) => provider.id === parsed.providerId,
    )
    if (!match) {
      throw new Error(
        `The model provider "${parsed.providerId}" is not configured. Check the chat2.providers setting.`,
      )
    }
    return match.backend
  }
  return {
    ...(defaultBackend.generateTitle && {
      generateTitle: defaultBackend.generateTitle,
    }),
    async getAllowance(modelId: string): Promise<ChatAllowance | undefined> {
      if (parseCustomModelId(modelId)) {
        return undefined
      }
      return defaultBackend.getAllowance?.(modelId)
    },
    async listModels(): Promise<readonly ChatModel[]> {
      const [defaultResult, ...providerResults] = await Promise.allSettled([
        defaultBackend.listModels(),
        ...providers.map(({ backend }) => backend.listModels()),
      ])
      const providerModels = providerResults.flatMap(
        // eslint-disable-next-line @typescript-eslint/prefer-readonly-parameter-types
        (result, index): readonly ChatModel[] => {
          if (result.status === 'fulfilled') {
            return result.value
          }
          const provider = providers[index]?.provider
          return provider
            ? [createUnavailableProviderModel(provider, result.reason)]
            : []
        },
      )
      if (defaultResult.status === 'fulfilled') {
        return [...defaultResult.value, ...providerModels]
      }
      // Keep the existing backend error unless a provider can still be used.
      if (providerModels.every((model) => !model.available)) {
        throw defaultResult.reason
      }
      return providerModels
    },
    // eslint-disable-next-line @typescript-eslint/prefer-readonly-parameter-types
    async runStep(options: AgentStepOptions): Promise<AgentStepResult> {
      const backend = getProviderBackend(options.modelId) || defaultBackend
      return backend.runStep(options)
    },
  }
}
