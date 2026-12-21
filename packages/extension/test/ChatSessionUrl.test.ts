// cspell:ignore Fwith
import { expect, test } from '@jest/globals'
import {
  getBoardHash,
  getBoardPath,
  getChatPath,
  getChatTaskHash,
  getIdePath,
  isBoardPath,
  isChatPath,
  parseChatTaskHash,
  parseBoardHash,
} from '../src/parts/ChatSessionUrl/ChatSessionUrl.ts'

test('creates a plain encoded chat task fragment', () => {
  const hash = getChatTaskHash('task/with spaces')

  expect(hash).toBe('#task%2Fwith%20spaces')
  expect(parseChatTaskHash(`https://example.com/app/chat?workspace=project${hash}`)).toStrictEqual({
    id: 'task/with spaces',
    type: 'task',
  })
})

test.each(['7d107d77-56d6-458f-b17f-27dce196bb8b', 'task-1791373265724-1'])('round-trips chat task ID %s', (id) => {
  expect(parseChatTaskHash(`https://example.com/prefix/chat/${getChatTaskHash(id)}`)).toStrictEqual({
    id,
    type: 'task',
  })
})

test('reads new-format IDs only on the chat route and keeps legacy links working', () => {
  expect(parseChatTaskHash('https://example.com/#section')).toStrictEqual({
    type: 'none',
  })
  expect(parseChatTaskHash('https://example.com/#legacy-id')).toStrictEqual({
    type: 'none',
  })
  expect(parseChatTaskHash('https://example.com/#chat-old-id')).toStrictEqual({
    id: 'old-id',
    type: 'task',
  })
  expect(parseChatTaskHash('https://example.com/prefix/chat#new-id')).toStrictEqual({
    id: 'new-id',
    type: 'task',
  })
  expect(parseChatTaskHash('https://example.com/prefix/chat')).toStrictEqual({
    type: 'none',
  })
})

test('marks empty and malformed chat fragments invalid', () => {
  expect(parseChatTaskHash('https://example.com/#chat-')).toStrictEqual({
    type: 'invalid',
  })
  expect(parseChatTaskHash('https://example.com/#chat-%E0%A4%A')).toStrictEqual({
    type: 'invalid',
  })
  expect(parseChatTaskHash('https://example.com/prefix/chat#%E0%A4%A')).toStrictEqual({
    type: 'invalid',
  })
})

test('detects chat routes and preserves the deployment prefix', () => {
  expect(isChatPath('/prefix/chat')).toBe(true)
  expect(isChatPath('/prefix/chat/')).toBe(true)
  expect(isChatPath('/prefix/')).toBe(false)
  expect(getChatPath('https://example.com/prefix/?workspace=one', '/prefix/commit')).toBe('/prefix/chat')
  expect(getChatPath('https://example.com/?workspace=one', '/commit')).toBe('/chat')
  expect(getIdePath('https://example.com/prefix/chat?workspace=one#id')).toBe('/prefix/')
  expect(getIdePath('https://example.com/chat/')).toBe('/')
})

test('creates the boards route and preserves the board alias', () => {
  expect(isBoardPath('/boards')).toBe(true)
  expect(isBoardPath('/prefix/boards/')).toBe(true)
  expect(isBoardPath('/board')).toBe(true)
  expect(isBoardPath('/prefix/board/')).toBe(true)
  expect(isBoardPath('/prefix/board/settings')).toBe(false)
  expect(getBoardPath('https://example.com/prefix/?workspace=one', '/prefix/commit')).toBe('/prefix/boards')
  expect(getBoardPath('https://example.com/?workspace=one', '/commit')).toBe('/boards')
  expect(getBoardPath('https://example.com/?workspace=one', '')).toBe('/boards')
  expect(getIdePath('https://example.com/prefix/board?workspace=one#workspace=x')).toBe('/prefix/')
  expect(getIdePath('https://example.com/board/')).toBe('/')
  expect(getIdePath('https://example.com/prefix/boards/')).toBe('/prefix/')
})

test('parses board hashes only on the board route', () => {
  expect(getBoardHash('5k8NLHLh')).toBe('#5k8NLHLh')
  expect(parseBoardHash('https://example.com/board?workspace=one#5k8NLHLh')).toStrictEqual({
    id: '5k8NLHLh',
    type: 'board',
  })
  expect(parseBoardHash('https://example.com/prefix/boards#5k8NLHLh')).toStrictEqual({
    id: '5k8NLHLh',
    type: 'board',
  })
  expect(parseBoardHash('https://example.com/chat#5k8NLHLh')).toStrictEqual({
    type: 'none',
  })
  expect(parseBoardHash('https://example.com/board#%')).toStrictEqual({
    type: 'invalid',
  })
  expect(parseBoardHash('https://example.com/board#')).toStrictEqual({
    type: 'none',
  })
})
