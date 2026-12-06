import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http'

// A deterministic OpenAI-compatible and Ollama-style provider for e2e tests of
// user-configured model providers. It never forwards requests anywhere.
export interface MockProviderServer {
  readonly close: () => Promise<void>
  readonly origin: string
}

const expectedApiKey = 'e2e-provider-key'

const setCorsHeaders = (
  request: IncomingMessage,
  response: ServerResponse,
): void => {
  response.setHeader(
    'Access-Control-Allow-Origin',
    request.headers.origin || '*',
  )
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  response.setHeader(
    'Access-Control-Allow-Headers',
    request.headers['access-control-request-headers'] || '*',
  )
  response.setHeader('Vary', 'Origin')
}

const sendJson = (
  response: ServerResponse,
  status: number,
  value: unknown,
): void => {
  response.writeHead(status, { 'Content-Type': 'application/json' })
  response.end(JSON.stringify(value))
}

const readBody = async (request: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = []
  for await (const chunk of request) {
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

const handleChat = async (
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> => {
  const body = JSON.parse(await readBody(request)) as {
    readonly messages?: readonly { readonly role?: string }[]
    readonly model?: string
  }
  const keyStatus =
    request.headers.authorization === `Bearer ${expectedApiKey}`
      ? 'key ok'
      : 'key missing'
  const headerStatus =
    request.headers['x-mock-header'] === 'present'
      ? 'header ok'
      : 'header missing'
  const turns = (body.messages || []).filter(
    (message) => message.role === 'user',
  ).length
  const text = `Hello from ${body.model} (${keyStatus}, ${headerStatus}, turn ${turns})`
  response.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const words = text.split(' ')
  for (const [index, word] of words.entries()) {
    const content = index === 0 ? word : ` ${word}`
    response.write(
      `data: ${JSON.stringify({ choices: [{ delta: { content }, index: 0 }] })}\n\n`,
    )
  }
  response.write(
    `data: ${JSON.stringify({ choices: [], usage: { completion_tokens: words.length, prompt_tokens: 10 } })}\n\n`,
  )
  response.end('data: [DONE]\n\n')
}

export const startMockProviderServer = async (
  port: number,
): Promise<MockProviderServer> => {
  const server = createServer((request, response) => {
    const pathname = new URL(request.url || '/', 'http://localhost').pathname
    // Simulates a stopped local server without leaving the allowed test origins.
    if (pathname.startsWith('/offline/')) {
      request.socket.destroy()
      return
    }
    setCorsHeaders(request, response)
    if (request.method === 'OPTIONS') {
      response.writeHead(204)
      response.end()
      return
    }
    if (request.method === 'GET' && pathname === '/v1/models') {
      sendJson(response, 200, {
        data: [{ id: 'mock-coder', object: 'model' }],
        object: 'list',
      })
      return
    }
    if (request.method === 'GET' && pathname === '/api/tags') {
      sendJson(response, 200, {
        models: [{ model: 'mock-llama:latest', name: 'mock-llama:latest' }],
      })
      return
    }
    if (request.method === 'POST' && pathname === '/v1/chat/completions') {
      handleChat(request, response).catch((error: unknown) => {
        sendJson(response, 500, { error: { message: String(error) } })
      })
      return
    }
    sendJson(response, 404, { error: { message: 'Not found' } })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  return {
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
        server.closeAllConnections()
      }),
    origin: `http://127.0.0.1:${port}`,
  }
}
