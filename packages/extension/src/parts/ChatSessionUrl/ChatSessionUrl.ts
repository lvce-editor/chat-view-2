const legacyChatTaskHashPrefix = '#chat-'
const chatPathRegex = /(?:^|\/)chat\/?$/
const chatPathSuffixRegex = /\/chat\/?$/

export type ChatTaskHash = { readonly id: string; readonly type: 'task' } | { readonly type: 'invalid' | 'none' }

export const getUrl = (href: string): URL | undefined => {
  if (!URL.canParse(href)) {
    return undefined
  }
  return new URL(href)
}

export const getChatTaskHash = (id: string): string => {
  return `#${encodeURIComponent(id)}`
}

export const isChatPath = (pathname: string): boolean => {
  return chatPathRegex.test(pathname)
}

const getPathPrefix = (href: string, assetDir: string): string => {
  const assetPath = new URL(assetDir, href).pathname
  return assetPath.slice(0, assetPath.lastIndexOf('/'))
}

export const getChatPath = (href: string, assetDir: string): string => {
  return `${getPathPrefix(href, assetDir)}/chat`
}

// The hash of any other page belongs to the view which is shown there.
export const ownsHash = (href: string, assetDir: string): boolean => {
  const { pathname } = new URL(href)
  return isChatPath(pathname) || pathname === `${getPathPrefix(href, assetDir)}/`
}

export const getIdePath = (href: string): string => {
  const currentUrl = new URL(href)
  const path = currentUrl.pathname
  if (!isChatPath(path)) {
    return path
  }
  const withoutLayout = path.replace(chatPathSuffixRegex, '')
  return withoutLayout ? `${withoutLayout}/` : '/'
}

export const parseChatTaskHash = (href: string): ChatTaskHash => {
  if (!URL.canParse(href)) {
    return { type: 'none' }
  }
  const { hash, pathname } = new URL(href)
  const legacy = hash.startsWith(legacyChatTaskHashPrefix)
  if (!hash) {
    return { type: 'none' }
  }
  if (!legacy && !isChatPath(pathname)) {
    return { type: 'none' }
  }
  const encodedId = hash.slice(legacy ? legacyChatTaskHashPrefix.length : 1)
  try {
    const id = decodeURIComponent(encodedId)
    return id ? { id, type: 'task' } : { type: 'invalid' }
  } catch {
    return { type: 'invalid' }
  }
}
