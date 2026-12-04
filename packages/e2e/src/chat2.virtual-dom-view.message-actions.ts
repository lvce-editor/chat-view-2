import type { Test } from '@lvce-editor/test-with-playwright'
import { runChatAction } from './_ChatCommands.ts'

export const name = 'chat2.virtual-dom-view.message-actions'

export const test: Test = async ({
  ClipBoard,
  Command,
  expect,
  Locator,
  Main,
  Settings,
}) => {
  await Main.closeAllEditors()
  await ClipBoard.enableMemoryClipBoard()
  await Settings.update({
    'chat2.useMockBackend': true,
  })
  await Command.executeExtensionCommand('chat2.show')
  await Locator('textarea[name="composer"]').type('Copy this message')
  await runChatAction(Command, 'submit')

  const metadata = Locator('.ChatMessageUser .ChatMessageMetadata')
  const timestamp = Locator('.ChatMessageUser .ChatMessageTimestamp')
  const zeroSecondsTimestamp = Locator('.ChatMessageTimestamp', {
    hasText: '0 seconds ago',
  })
  const copyButton = Locator('.ChatMessageUser .ChatMessageCopyButton')
  const assistantMetadata = Locator(
    '.ChatMessageAssistant .ChatMessageMetadata',
  )
  const assistantCopyButton = Locator(
    '.ChatMessageAssistant .ChatMessageCopyButton',
  )
  await expect(metadata).toHaveCSS('opacity', '0')
  await expect(assistantMetadata).toHaveCSS('opacity', '0')
  await timestamp.hover()
  await expect(timestamp).toHaveCount(1)
  await expect(zeroSecondsTimestamp).toHaveCount(0)
  await expect(copyButton).toHaveAttribute('aria-label', 'Copy message')
  await expect(assistantMetadata).toHaveCount(1)
  await expect(assistantCopyButton).toHaveAttribute(
    'aria-label',
    'Copy message',
  )
  await runChatAction(Command, copyButton)
  await expect(copyButton).toHaveClass('ChatMessageCopyButtonCopied')
  await expect(copyButton).toHaveAttribute('aria-label', 'Copied')
  await ClipBoard.shouldHaveText('Copy this message')

  await runChatAction(Command, assistantCopyButton)
  await expect(assistantCopyButton).toHaveClass('ChatMessageCopyButtonCopied')
  await expect(assistantCopyButton).toHaveAttribute('aria-label', 'Copied')
  await ClipBoard.shouldHaveText(
    'I inspected the relevant files, made the scoped change, and verified the result.',
  )
}
