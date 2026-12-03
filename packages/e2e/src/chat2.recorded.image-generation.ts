import type { Test } from '@lvce-editor/test-with-playwright'

export const name = 'chat2.recorded.image-generation'

export const test: Test = async ({
  Command,
  ComponentState,
  expect,
  FileSystem,
  KeyBoard,
  Locator,
  Main,
  Settings,
  Workspace,
}) => {
  await Main.closeAllEditors()
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('lvce-chat-2')
    request.onsuccess = (): void => resolve()
    request.onerror = (): void =>
      reject(request.error || new Error('Unable to clear chat test state'))
    request.onblocked = (): void => reject(new Error('Chat database is in use'))
  })
  await FileSystem.mkdir('memfs:///recorded-workspace/')
  await Workspace.setUri('memfs:///recorded-workspace/')
  await Settings.update({
    'chat2.backendUrl': 'http://127.0.0.1:8787',
    'chat2.computerUseEnabled': false,
    'chat2.responseMethod': 'websocket',
    'chat2.selectedModelId': 'gpt-5.4-mini',
    'chat2.useMockBackend': false,
  })
  await Command.execute('SideBar.show', 'chat2.views.chat', true)
  const components = await ComponentState.getComponents()
  const view = components.find(
    (component) => component.moduleId === 'ExtensionView',
  )
  if (!view) throw new Error('Chat 2 view is not mounted')
  const state = await ComponentState.getState<{
    readonly models: readonly Readonly<Record<string, unknown>>[]
  }>(view.uid)
  const { models } = state
  // Match the production catalog's thinking controls while using local replay.
  await ComponentState.setState(view.uid, {
    ...state,
    models: models.map((model) => ({
      ...model,
      thinkingModes: ['low', 'medium', 'high'],
    })),
    selectedThinkingMode: 'medium',
    thinkingModeEnabled: true,
  })
  const targetLocator = Locator('button[name="thinking-mode-picker"]')
  await expect(targetLocator).toContainText('Medium')
  await Locator('textarea[name="composer"]').type(
    'Generate a simple flat illustration of a blue circle on a white background.',
  )
  const targetLocator2 = Locator('button[name="submit"]')
  await expect(targetLocator2).toHaveAttribute('disabled', null)
  await KeyBoard.press('Enter')

  const image = Locator('.ChatMessageAssistant .ChatMessageImage')
  await expect(image).toBeVisible()
  const imageState = await ComponentState.getState<{
    readonly errorMessage?: string
    readonly selectedTask?: {
      readonly events: readonly {
        readonly images?: readonly { readonly objectUrl?: string }[]
      }[]
    }
    readonly tasks?: readonly Readonly<Record<string, unknown>>[]
  }>(view.uid)
  const imageSource = imageState.selectedTask?.events
    .flatMap((event) => event.images || [])
    .at(0)?.objectUrl
  if (!imageSource?.startsWith('blob:')) {
    throw new Error(
      `Expected a blob image URL; selected task: ${JSON.stringify(imageState.selectedTask)}; tasks: ${JSON.stringify(imageState.tasks)}; error: ${JSON.stringify(imageState.errorMessage)}`,
    )
  }
  await expect(image).toHaveAttribute('alt', 'Generated image 1.png')
  await expect(image).toHaveAttribute('src', imageSource)
  await expect(image).toHaveJSProperty('naturalWidth', 1)
  const chatErrorBanner = Locator('.ChatError, .ChatErrorBanner')
  await expect(chatErrorBanner).toHaveCount(0)

  await Main.closeAllEditors()
  await Command.execute('SideBar.show', 'chat2.views.chat', true)
  await expect(image).toBeVisible()
  const restoredComponents = await ComponentState.getComponents()
  const restoredView = restoredComponents.find(
    (component) => component.moduleId === 'ExtensionView',
  )
  if (!restoredView) throw new Error('Chat 2 view was not restored')
  const restoredState = await ComponentState.getState<{
    readonly selectedTask?: {
      readonly events: readonly {
        readonly images?: readonly { readonly objectUrl?: string }[]
      }[]
    }
  }>(restoredView.uid)
  const restoredImageSource = restoredState.selectedTask?.events
    .flatMap((event) => event.images || [])
    .at(0)?.objectUrl
  if (!restoredImageSource?.startsWith('blob:')) {
    throw new Error(
      `Expected a restored blob image URL, got ${restoredImageSource}`,
    )
  }
  await expect(image).toHaveAttribute('src', restoredImageSource)
  await expect(image).toHaveJSProperty('naturalWidth', 1)
}
