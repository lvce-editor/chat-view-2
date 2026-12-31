import type { Test } from '@lvce-editor/test-with-playwright'
import { runChatAction, runChatViewCommand } from './_ChatCommands.ts'

export const name = 'chat2.virtual-dom-view.image-preview'

export const test: Test = async ({ Command, ComponentState, expect, Locator, Main, Settings }) => {
  await Main.closeAllEditors()
  await Settings.update({ 'chat2.useMockBackend': true })
  await Command.executeExtensionCommand('chat2.show')

  const components = await ComponentState.getComponents()
  const chatView = components.find((component) => component.moduleId === 'ExtensionView')
  if (!chatView) {
    throw new Error('Expected the Chat 2 extension view component to be mounted')
  }
  const state = await ComponentState.getState<Record<string, unknown>>(chatView.uid)
  const timestamp = '2026-01-01T00:00:00.000Z'
  await ComponentState.setState(chatView.uid, {
    ...state,
    selectedTask: {
      createdAt: timestamp,
      events: [
        {
          id: 'image-message',
          images: [
            {
              dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
              mimeType: 'image/png',
              name: 'cat.png',
            },
          ],
          text: '',
          timestamp,
          type: 'assistant-message',
        },
      ],
      id: 'image-preview',
      modelId: 'gpt-test',
      status: 'completed',
      title: 'Image preview',
      updatedAt: timestamp,
    },
  })

  const image = Locator('.ChatMessageAssistant .ChatMessageImage')
  const imageButton = Locator('.ChatMessageAssistant .ChatMessageImageButton')
  const composer = Locator('textarea[name="composer"]')
  const overlay = Locator('.ChatImagePreviewOverlay')
  const preview = Locator('.ChatImagePreview')
  const closeButton = Locator('.ChatImagePreviewCloseButton')
  await expect(image).toBeVisible()
  await runChatAction(Command, imageButton)
  await expect(preview).toBeVisible()
  await expect(preview).toHaveAttribute('alt', 'cat.png')
  // The preview must not replace the chat behind it.
  await expect(composer).toBeVisible()
  await expect(image).toBeVisible()

  await runChatAction(Command, closeButton)
  await expect(overlay).toHaveCount(0)
  await expect(composer).toBeVisible()
  await expect(image).toBeVisible()

  await runChatAction(Command, imageButton)
  await expect(preview).toBeVisible()
  await runChatViewCommand(Command, 'handleViewCommand', 'handleImagePreviewOverlayClick', 'image-preview')
  await expect(preview).toBeVisible()
  await runChatViewCommand(Command, 'handleViewCommand', 'handleImagePreviewOverlayClick', 'image-preview-overlay')
  await expect(overlay).toHaveCount(0)
  await expect(image).toBeVisible()
}
