import type { Test } from '@lvce-editor/test-with-playwright'

export const name = 'chat2.recorded.image-capability'

export const test: Test = async ({ Command, expect, FileSystem, KeyBoard, Locator, Main, Settings, Workspace }) => {
  await Main.closeAllEditors()
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('lvce-chat-2')
    request.onsuccess = (): void => resolve()
    request.onerror = (): void => reject(request.error || new Error('Unable to clear chat test state'))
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
  const composer = Locator('textarea[name="composer"]')
  const submitButton = Locator('button[name="submit"]')
  const firstAnswer = Locator('.ChatMessageAssistant').nth(0)

  // The replay only answers requests that contain the image tool and its instructions.
  await composer.type('can you create images?')
  await expect(submitButton).toHaveAttribute('disabled', null)
  await KeyBoard.press('Enter')
  await expect(firstAnswer).toContainText('Yes, I can create images and show them here. What would you like to see?')

  // The reply does not mention images, but still continues the image request.
  await composer.type('a cat')
  await expect(submitButton).toHaveAttribute('disabled', null)
  await KeyBoard.press('Enter')
  const image = Locator('.ChatMessageAssistant .ChatMessageImage')
  await expect(image).toBeVisible()
  await expect(image).toHaveAttribute('alt', 'Generated image 1.png')
  const chatErrorBanner = Locator('.ChatError, .ChatErrorBanner')
  await expect(chatErrorBanner).toHaveCount(0)
}
