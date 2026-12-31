import type { AgentInput } from '../AgentBackend/AgentBackend.ts'
import type { ChatTaskEvent } from '../ChatApi/ChatApi.ts'

const imageRequestRegex = /\b(?:(?:image|picture|illustration|photo|artwork|drawing|logo|icon)s?|draw|paint)\b/iu

const mentionsImage = (text: string): boolean => imageRequestRegex.test(text)

// A short reply such as "a cat" does not mention images itself. It still asks
// for one when the previous turn returned an image, or only talked about images.
// Turns that used tools are coding work, where "icon" is usually just a word.
const continuesImageRequest = (events: readonly ChatTaskEvent[]): boolean => {
  const currentIndex = events.findLastIndex((event) => event.type === 'user-message')
  const previousEvents = events.slice(0, Math.max(currentIndex, 0))
  const previousIndex = previousEvents.findLastIndex((event) => event.type === 'user-message')
  if (previousIndex === -1) {
    return false
  }
  const previousTurn = previousEvents.slice(previousIndex)
  if (previousTurn.some((event) => event.type === 'assistant-message' && event.images?.length)) {
    return true
  }
  return (
    previousTurn.every((event) => event.type !== 'activity') &&
    previousTurn.some((event) => event.type === 'user-message' && mentionsImage(event.text))
  )
}

// The events must already contain the message of the current turn.
export const isImageTurn = (message: string, events: readonly ChatTaskEvent[]): boolean => mentionsImage(message) || continuesImageRequest(events)

export const requestsImage = (input: readonly AgentInput[]): boolean =>
  input.some((item) => 'role' in item && (item.requestsImage ?? mentionsImage(item.content)))
