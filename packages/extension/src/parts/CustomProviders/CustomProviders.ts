// cspell:words ollama lmstudio qwen
export type CustomProviderKind = 'lmstudio' | 'ollama' | 'openai-compatible'

// Non-secret provider settings from the `chat2.providers` preference.
export interface CustomProviderSettings {
  readonly apiKeyHeader?: string
  readonly baseUrl: string
  readonly headers: Readonly<Record<string, string>>
  readonly id: string
  readonly kind: CustomProviderKind
  readonly models?: readonly string[]
  readonly name: string
}

// Runtime provider configuration. The API key is read from secret storage and
// only kept in memory; it must never be written to tasks, settings or logs.
export interface CustomProvider extends CustomProviderSettings {
  readonly apiKey?: string
}

export const providersPreferenceKey = 'chat2.providers'

export const customModelPrefix = 'custom/'

const providerIdPattern = /^[a-z\d][a-z\d_-]{0,63}$/iu
const headerNamePattern = /^[!#$%&'*+.^`|~\w-]+$/u

const defaultBaseUrls: Readonly<Record<CustomProviderKind, string>> = {
  lmstudio: 'http://localhost:1234/v1',
  ollama: 'http://localhost:11434',
  'openai-compatible': '',
}

const defaultNames: Readonly<Record<CustomProviderKind, string>> = {
  lmstudio: 'LM Studio',
  ollama: 'Ollama',
  'openai-compatible': 'OpenAI-compatible',
}

export const getProviderApiKeySecretName = (providerId: string): string =>
  `chat2.provider.${providerId}.apiKey`

export const isCustomProviderModel = (modelId: string): boolean =>
  modelId.startsWith(customModelPrefix)

export const getCustomModelId = (providerId: string, model: string): string =>
  `${customModelPrefix}${providerId}/${model}`

export const parseCustomModelId = (
  modelId: string,
): { readonly model: string; readonly providerId: string } | undefined => {
  if (!isCustomProviderModel(modelId)) {
    return undefined
  }
  const rest = modelId.slice(customModelPrefix.length)
  const separator = rest.indexOf('/')
  if (separator <= 0 || separator === rest.length - 1) {
    return undefined
  }
  return {
    model: rest.slice(separator + 1),
    providerId: rest.slice(0, separator),
  }
}

const trimTrailingSlashes = (value: string): string => {
  let end = value.length
  while (end > 0 && value[end - 1] === '/') {
    end--
  }
  return value.slice(0, end)
}

const kinds: readonly unknown[] = ['openai-compatible', 'ollama', 'lmstudio']

const isKind = (value: unknown): value is CustomProviderKind =>
  kinds.includes(value)

const isHttpUrl = (value: string): boolean => {
  if (!URL.canParse(value)) {
    return false
  }
  const { protocol } = new URL(value)
  return protocol === 'http:' || protocol === 'https:'
}

const parseHeaders = (value: unknown): Readonly<Record<string, string>> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }
  const headers: Record<string, string> = {}
  for (const [name, headerValue] of Object.entries(value)) {
    if (typeof headerValue === 'string' && headerNamePattern.test(name)) {
      headers[name] = headerValue
    }
  }
  return headers
}

const parseModels = (value: unknown): readonly string[] | undefined => {
  if (!Array.isArray(value)) {
    return undefined
  }
  const models = value
    .filter((model): model is string => typeof model === 'string')
    .map((model) => model.trim())
    .filter(Boolean)
  return models.length > 0 ? [...new Set(models)] : undefined
}

const parseProvider = (value: unknown): CustomProviderSettings | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined
  }
  const record = value as Readonly<Record<string, unknown>>
  const id = typeof record.id === 'string' ? record.id.trim() : ''
  const kind = record.kind === undefined ? 'openai-compatible' : record.kind
  if (!providerIdPattern.test(id) || !isKind(kind)) {
    return undefined
  }
  const configuredBaseUrl =
    typeof record.baseUrl === 'string' ? record.baseUrl.trim() : ''
  const baseUrl = trimTrailingSlashes(
    configuredBaseUrl || defaultBaseUrls[kind],
  )
  if (!isHttpUrl(baseUrl)) {
    return undefined
  }
  const name =
    typeof record.name === 'string' && record.name.trim()
      ? record.name.trim()
      : defaultNames[kind]
  const apiKeyHeader =
    typeof record.apiKeyHeader === 'string' &&
    headerNamePattern.test(record.apiKeyHeader.trim())
      ? record.apiKeyHeader.trim()
      : undefined
  const models = parseModels(record.models)
  return {
    ...(apiKeyHeader && { apiKeyHeader }),
    baseUrl,
    headers: parseHeaders(record.headers),
    id,
    kind,
    ...(models && { models }),
    name,
  }
}

export const parseCustomProviders = (
  value: unknown,
): readonly CustomProviderSettings[] => {
  if (!Array.isArray(value)) {
    return []
  }
  const seen = new Set<string>()
  const providers: CustomProviderSettings[] = []
  for (const item of value) {
    const provider = parseProvider(item)
    if (!provider || seen.has(provider.id)) {
      continue
    }
    seen.add(provider.id)
    providers.push(provider)
  }
  return providers
}

const isSameRecord = (
  left: Readonly<Record<string, string>>,
  right: Readonly<Record<string, string>>,
): boolean => {
  const leftKeys = Object.keys(left)
  return (
    leftKeys.length === Object.keys(right).length &&
    leftKeys.every((key) => left[key] === right[key])
  )
}

const isSameProvider = (left: CustomProvider, right: CustomProvider): boolean =>
  left.id === right.id &&
  left.kind === right.kind &&
  left.name === right.name &&
  left.baseUrl === right.baseUrl &&
  left.apiKey === right.apiKey &&
  left.apiKeyHeader === right.apiKeyHeader &&
  isSameRecord(left.headers, right.headers) &&
  (left.models || []).join('\n') === (right.models || []).join('\n')

// Compares in memory only, so a changed key or setting reloads models without
// serializing the API key.
export const isSameCustomProviders = (
  left: readonly CustomProvider[] | undefined,
  right: readonly CustomProvider[] | undefined,
): boolean => {
  const leftProviders = left || []
  const rightProviders = right || []
  return (
    leftProviders.length === rightProviders.length &&
    leftProviders.every((provider, index) =>
      isSameProvider(provider, rightProviders[index]),
    )
  )
}
