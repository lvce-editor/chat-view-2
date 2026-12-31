import { expect, test } from '@jest/globals'
import type { ChatTaskEvent } from '../src/parts/ChatApi/ChatApi.ts'
import { createEvent } from '../src/parts/ChatTask/ChatTask.ts'
import { isImageTurn, requestsImage } from '../src/parts/ImageRequest/ImageRequest.ts'

const user = (text: string): ChatTaskEvent => createEvent({ text, type: 'user-message' })
const assistant = (text: string): ChatTaskEvent => createEvent({ text, type: 'assistant-message' })
const generated = createEvent({
  images: [{ dataUrl: 'data:image/png;base64,aGVsbG8=', mimeType: 'image/png', name: 'Generated image 1.png' }],
  text: '',
  type: 'assistant-message',
})
const activity = createEvent({ label: 'Reading file', status: 'completed', type: 'activity' })

test.each(['can you create images?', 'show image of a cat', 'Can you make pictures', 'draw a cat', 'design some logos'])(
  'detects an image request in %j',
  (content) => {
    expect(requestsImage([{ content, role: 'user' }])).toBe(true)
    expect(isImageTurn(content, [user(content)])).toBe(true)
  },
)

test('ignores messages without an image request', () => {
  expect(requestsImage([{ content: 'Fix the imagery parser', role: 'user' }])).toBe(false)
  expect(isImageTurn('Fix the test', [user('Fix the test')])).toBe(false)
})

test('prefers the decision made for the user text over the full content', () => {
  expect(requestsImage([{ content: 'AGENTS.md: store images in assets\n\nUser task:\nFix the test', requestsImage: false, role: 'user' }])).toBe(
    false,
  )
  expect(requestsImage([{ content: 'User task:\na cat', requestsImage: true, role: 'user' }])).toBe(true)
})

test('continues an image request with a short reply', () => {
  expect(isImageTurn('a cat', [user('can you create images?'), assistant('Yes. What would you like to see?'), user('a cat')])).toBe(true)
  expect(isImageTurn('make it orange', [user('a cat'), generated, user('make it orange')])).toBe(true)
})

test('does not continue an image request after unrelated or coding turns', () => {
  expect(isImageTurn('run the tests', [user('fix the icon'), activity, assistant('Done'), user('run the tests')])).toBe(false)
  expect(isImageTurn('thanks', [user('draw a cat'), generated, user('what is 1 + 1?'), assistant('2'), user('thanks')])).toBe(false)
})
