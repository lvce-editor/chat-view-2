export const accessTokenRejectedCode = 'E_ACCESS_TOKEN_REJECTED'

export interface TokenRejection {
  readonly code?: string
  readonly message: string
}

export type RefreshFailure =
  | { readonly error: unknown; readonly type: 'refresh-failed' }
  | { readonly type: 'no-new-token' }
  | { readonly rejection: TokenRejection; readonly type: 'new-token-rejected' }

const getRecord = (
  value: unknown,
): Readonly<Record<string, unknown>> | undefined =>
  value && typeof value === 'object'
    ? (value as Readonly<Record<string, unknown>>)
    : undefined

const parseTokenRejection = (value: unknown): TokenRejection => {
  const record = getRecord(value)
  const nested = getRecord(record?.error)
  const codeValue = record?.code ?? nested?.code
  const code = typeof codeValue === 'string' ? codeValue : undefined
  const candidates = [record?.error, nested?.message, record?.message]
  const message =
    candidates.find((value): value is string => typeof value === 'string') ?? ''
  return { ...(code && { code }), message }
}

// Reads a clone so the caller can still consume the original response body.
export const readTokenRejection = async (
  response: Response,
): Promise<TokenRejection> => {
  try {
    return parseTokenRejection(await response.clone().json())
  } catch {
    return { message: '' }
  }
}

const trimSentence = (value: string): string => {
  let end = value.trimEnd().length
  while (end > 0 && value[end - 1] === '.') {
    end--
  }
  return value.slice(0, end).trim()
}

const lowerFirst = (value: string): string =>
  value ? `${value[0].toLowerCase()}${value.slice(1)}` : value

const upperFirst = (value: string): string =>
  value ? `${value[0].toUpperCase()}${value.slice(1)}` : value

export const describeTokenRejection = ({
  code,
  message,
}: TokenRejection): string => {
  switch (code) {
    case 'E_ACCOUNT_DELETED':
      return 'the account of this access token was deleted'
    case 'E_INVALID_AUTHORIZATION_HEADER':
      return 'the authorization header is malformed'
    case 'E_INVALID_TOKEN':
      return 'the access token is invalid'
    case 'E_MISSING_TOKEN':
      return 'no access token was sent'
    case 'E_TOKEN_EXPIRED':
      return 'the access token has expired'
    case 'E_USER_NOT_FOUND':
      return 'the account of this access token no longer exists'
    default: {
      const detail = trimSentence(message)
      return detail
        ? `the server rejected the access token (${detail})`
        : 'the server rejected the access token'
    }
  }
}

const getErrorText = (error: unknown): string => {
  if (error instanceof Error && error.message) {
    return trimSentence(error.message)
  }
  if (typeof error === 'string' && error) {
    return trimSentence(error)
  }
  return 'unknown error'
}

export const getLoginRequiredReason = (
  rejection: TokenRejection,
  failure: RefreshFailure,
): string => {
  const first = upperFirst(describeTokenRejection(rejection))
  switch (failure.type) {
    case 'new-token-rejected':
      return `${first}. A new access token was obtained with the refresh token, but the server rejected it too: ${lowerFirst(describeTokenRejection(failure.rejection))}. Please log in again.`
    case 'no-new-token':
      return `${first}, and there is no refresh token to renew it. Please log in again.`
    case 'refresh-failed':
      return `${first}, and renewing it with the refresh token failed: ${getErrorText(failure.error)}. Please log in again.`
  }
}
