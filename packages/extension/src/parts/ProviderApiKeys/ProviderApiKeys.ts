import {
  deleteSecret,
  getPreference,
  showQuickInput,
  showQuickPick,
  storeSecret,
} from '@lvce-editor/api'
import {
  type CustomProviderSettings,
  getProviderApiKeySecretName,
  parseCustomProviders,
  providersPreferenceKey,
} from '../CustomProviders/CustomProviders.ts'

export interface ProviderApiKeyHost {
  readonly deleteSecret: (key: string) => Promise<void>
  readonly getPreference: (key: string) => Promise<unknown>
  readonly showQuickInput: (options: {
    readonly placeholder: string
  }) => Promise<string | undefined>
  readonly showQuickPick: (options: {
    readonly items: readonly {
      readonly description: string
      readonly label: string
      readonly value: unknown
    }[]
    readonly placeholder: string
  }) => Promise<unknown>
  readonly storeSecret: (key: string, value: string) => Promise<void>
}

const defaultHost: ProviderApiKeyHost = {
  deleteSecret,
  getPreference,
  showQuickInput,
  showQuickPick,
  storeSecret,
}

const getProviders = async (
  host: ProviderApiKeyHost,
): Promise<readonly CustomProviderSettings[]> => {
  const providers = parseCustomProviders(
    await host.getPreference(providersPreferenceKey),
  )
  if (providers.length === 0) {
    throw new Error(
      'No model providers are configured. Add a provider to the chat2.providers setting first.',
    )
  }
  return providers
}

const selectProviderId = async (
  host: ProviderApiKeyHost,
  providerId: unknown,
): Promise<string | undefined> => {
  const providers = await getProviders(host)
  if (typeof providerId === 'string' && providerId) {
    if (providers.every((provider) => provider.id !== providerId)) {
      throw new Error(`The model provider "${providerId}" is not configured.`)
    }
    return providerId
  }
  if (providers.length === 1) {
    return providers[0]?.id
  }
  const selected = await host.showQuickPick({
    items: providers.map((provider) => ({
      description: provider.baseUrl,
      label: provider.name,
      value: provider.id,
    })),
    placeholder: 'Select a model provider',
  })
  return typeof selected === 'string' &&
    providers.some((provider) => provider.id === selected)
    ? selected
    : undefined
}

// The key goes only to the editor's secret storage, never to settings or chats.
export interface ProviderApiKeyOptions {
  readonly apiKey?: unknown
  readonly providerId?: unknown
}

export const setProviderApiKey = async (
  { apiKey, providerId }: ProviderApiKeyOptions,
  host: ProviderApiKeyHost = defaultHost,
): Promise<void> => {
  const id = await selectProviderId(host, providerId)
  if (!id) {
    return
  }
  const value =
    typeof apiKey === 'string'
      ? apiKey
      : await host.showQuickInput({
          placeholder: `Enter the API key for ${id}`,
        })
  if (typeof value !== 'string') {
    return
  }
  const key = value.trim()
  if (!key) {
    await host.deleteSecret(getProviderApiKeySecretName(id))
    return
  }
  await host.storeSecret(getProviderApiKeySecretName(id), key)
}

export const clearProviderApiKey = async (
  { providerId }: ProviderApiKeyOptions,
  host: ProviderApiKeyHost = defaultHost,
): Promise<void> => {
  const id = await selectProviderId(host, providerId)
  if (!id) {
    return
  }
  await host.deleteSecret(getProviderApiKeySecretName(id))
}
