import {
  executeCommand,
  getAccessToken,
  getPreference,
  getSecret,
} from '@lvce-editor/api'
import {
  type CustomProvider,
  getProviderApiKeySecretName,
  parseCustomProviders,
  providersPreferenceKey,
} from '../CustomProviders/CustomProviders.ts'

export interface BackendConfiguration {
  readonly accessToken: string
  readonly accountStorage?: boolean
  readonly baseUrl: string
  readonly loginRequired?: boolean
  readonly openAiWebSearch?: boolean
  // User-configured providers. API keys come from secret storage and stay in memory.
  readonly providers?: readonly CustomProvider[]
  // Renews the access token after `rejectedToken` was rejected. All backend
  // clients share one refresh, because the refresh token rotates: refreshing
  // twice with the same refresh token revokes the whole login.
  readonly refreshAccessToken?: (rejectedToken?: string) => Promise<string>
  readonly responseMethod: 'http' | 'websocket'
  readonly titleModelId?: string
  readonly useMockBackend?: boolean
}

interface BackendConfigurationHost {
  readonly executeCommand: (
    id: string,
    ...args: readonly unknown[]
  ) => Promise<unknown>
  readonly getAccessToken: (options: {
    readonly refresh: 'if-needed' | 'always'
  }) => Promise<unknown>
  readonly getPreference: (key: string) => Promise<unknown>
  readonly getSecret?: (key: string) => Promise<string | undefined>
}

const defaultHost: BackendConfigurationHost = {
  executeCommand,
  getAccessToken,
  getPreference,
  getSecret,
}

const getString = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : ''

const getPreferenceString = async (
  host: BackendConfigurationHost,
  key: string,
): Promise<string> => {
  try {
    return getString(await host.getPreference(key))
  } catch {
    return ''
  }
}

const getPreferenceValue = async (
  host: BackendConfigurationHost,
  key: string,
): Promise<unknown> => {
  try {
    return await host.getPreference(key)
  } catch {
    return ''
  }
}

const getPreferenceBoolean = async (
  host: BackendConfigurationHost,
  key: string,
  defaultValue = false,
): Promise<boolean> => {
  try {
    const value = await host.getPreference(key)
    return typeof value === 'boolean' ? value : defaultValue
  } catch {
    return defaultValue
  }
}

const executeStringCommand = async (
  host: BackendConfigurationHost,
  id: string,
): Promise<string> => {
  try {
    return getString(await host.executeCommand(id))
  } catch {
    return ''
  }
}

const resolveAccessToken = async (
  host: BackendConfigurationHost,
): Promise<string> => {
  try {
    return getString(
      await host.getAccessToken({
        refresh: 'if-needed',
      }),
    )
  } catch {
    return ''
  }
}

const createAccessTokenRefresher = (
  host: BackendConfigurationHost,
  initialAccessToken: string,
): ((rejectedToken?: string) => Promise<string>) => {
  let latestAccessToken = initialAccessToken
  let pending: Promise<string> | undefined
  return async (rejectedToken?: string): Promise<string> => {
    if (pending) {
      return pending
    }
    // Another client already replaced the rejected token.
    if (
      rejectedToken !== undefined &&
      latestAccessToken &&
      latestAccessToken !== rejectedToken
    ) {
      return latestAccessToken
    }
    pending = (async (): Promise<string> => {
      try {
        latestAccessToken = getString(
          await host.getAccessToken({ refresh: 'always' }),
        )
        return latestAccessToken
      } finally {
        pending = undefined
      }
    })()
    return pending
  }
}

const readProviderApiKey = async (
  host: BackendConfigurationHost,
  providerId: string,
): Promise<string> => {
  try {
    return getString(
      await host.getSecret?.(getProviderApiKeySecretName(providerId)),
    )
  } catch {
    // Hosts without secret storage can still use providers without a key.
    return ''
  }
}

export const resolveCustomProviders = async (
  host: BackendConfigurationHost = defaultHost,
): Promise<readonly CustomProvider[]> => {
  const settings = parseCustomProviders(
    await getPreferenceValue(host, providersPreferenceKey),
  )
  return Promise.all(
    settings.map(async (provider): Promise<CustomProvider> => {
      const apiKey = await readProviderApiKey(host, provider.id)
      return apiKey ? { ...provider, apiKey } : provider
    }),
  )
}

const normalizeBackendUrl = (value: string): string => {
  let end = value.length
  while (end > 0 && value[end - 1] === '/') {
    end--
  }
  return value.slice(0, end)
}

const allowedTitleModels = new Set(['gpt-6-luna', 'gpt-5.6-luna'])

const getTitleModelId = (value: unknown): string => {
  const modelId = getString(value)
  return allowedTitleModels.has(modelId) ? modelId : 'gpt-6-luna'
}

export const resolveBackendConfiguration = async (
  host: BackendConfigurationHost = defaultHost,
  providedAccessToken = '',
): Promise<BackendConfiguration> => {
  const [
    configuredBaseUrl,
    editorBaseUrl,
    configuredResponseMethod,
    useMockBackend,
    openAiWebSearch,
    titleModelId,
    providers,
  ] = await Promise.all([
    getPreferenceString(host, 'chat2.backendUrl'),
    executeStringCommand(host, 'Layout.getBackendUrl'),
    getPreferenceString(host, 'chat2.responseMethod'),
    getPreferenceBoolean(host, 'chat2.useMockBackend'),
    getPreferenceBoolean(host, 'chat2.openAiWebSearch', true),
    getPreferenceValue(host, 'chat2.titleModelId'),
    resolveCustomProviders(host),
  ])
  if (useMockBackend) {
    return {
      accessToken: '',
      baseUrl: '',
      openAiWebSearch,
      responseMethod:
        configuredResponseMethod === 'websocket' ? 'websocket' : 'http',
      titleModelId: getTitleModelId(titleModelId),
      useMockBackend: true,
    }
  }
  const baseUrl = configuredBaseUrl || editorBaseUrl
  const usesEditorBackend = Boolean(
    baseUrl &&
    editorBaseUrl &&
    normalizeBackendUrl(baseUrl) === normalizeBackendUrl(editorBaseUrl),
  )
  const accessToken = usesEditorBackend
    ? providedAccessToken || (await resolveAccessToken(host))
    : ''
  const responseMethod =
    configuredResponseMethod === 'websocket' ? 'websocket' : 'http'
  return {
    accessToken,
    baseUrl,
    openAiWebSearch,
    responseMethod,
    titleModelId: getTitleModelId(titleModelId),
    ...(providers.length > 0 && { providers }),
    ...(usesEditorBackend && {
      accountStorage: true,
      refreshAccessToken: createAccessTokenRefresher(host, accessToken),
    }),
    ...(usesEditorBackend && !accessToken && { loginRequired: true }),
  }
}
