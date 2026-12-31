import { expect, test } from '@jest/globals'
import type { ChatViewState } from '../src/parts/ChatView/ChatViewState.ts'
import { isOtherViewFocused, toggleFocusMode } from '../src/parts/ChatFocusMode/ChatFocusMode.ts'

const createState = (): ChatViewState => ({
  activityExpanded: false,
  aiNativeTheme: 'default',
  assistantMessageFontFamily: "Georgia, 'Times New Roman', serif",
  changesExpanded: false,
  composerFocused: false,
  composerImages: [],
  copiedCodeId: '',
  copiedMessageId: '',
  draft: '',
  errorMessage: '',
  focusMode: false,
  focusModeEnabled: true,
  fontFamily: 'inherit',
  fontSize: '13px',
  loginPending: false,
  loginRequired: false,
  modelPickerOpen: false,
  models: [],
  selectedModelId: '',
  selectedTask: undefined,
  selectedThinkingMode: 'medium',
  sessionsListVisible: true,
  sessionsVisible: false,
  taskOpenMode: 'mousedown',
  tasks: [],
  thinkingModeEnabled: true,
  thinkingModePickerOpen: false,
  userMessageFontFamily: 'sans-serif',
  workingSeconds: 0,
})

test('enters and leaves side bar focus mode', async () => {
  let state = createState()

  state = { ...state, focusMode: toggleFocusMode(state) }
  state = { ...state, focusMode: toggleFocusMode(state) }

  expect(state.focusMode).toBe(false)
})

test('does nothing while experimental focus mode is disabled', async () => {
  const state = {
    ...createState(),
    focusModeEnabled: false,
  }

  const focusMode = toggleFocusMode(state)

  expect(focusMode).toBe(false)
})

test.each([
  ['other.views.main', true],
  ['chat2.views.chat', false],
  ['', false],
  [undefined, false],
])('detects whether another view fills the window: %s', async (viewId, expected) => {
  expect(await isOtherViewFocused(async () => viewId)).toBe(expected)
})

test('assumes that no other view fills the window in older editors', async () => {
  const isFocused = await isOtherViewFocused(async () => {
    throw new Error('command not found')
  })
  expect(isFocused).toBe(false)
})
