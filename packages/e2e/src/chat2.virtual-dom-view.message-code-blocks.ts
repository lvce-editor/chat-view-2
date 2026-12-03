import type { Test } from '@lvce-editor/test-with-playwright'
import { runChatAction } from './_ChatCommands.ts'

export const name = 'chat2.virtual-dom-view.message-code-blocks'

export const test: Test = async ({
  Command,
  expect,
  Locator,
  Main,
  Settings,
}) => {
  await Main.closeAllEditors()
  await Settings.update({ 'chat2.useMockBackend': true })
  await Command.executeExtensionCommand('chat2.show')

  await Locator('textarea[name="composer"]').type(
    'Show this JSON:\n```json\n{"jsonrpc":"2.0","id":1}\n```',
  )
  await runChatAction(Command, 'submit')

  const codeBlock = Locator('.ChatMessageUser .ChatCodeBlock')
  const copyButton = Locator('.ChatMessageUser .ChatCodeCopyButton')
  const key = Locator('.ChatMessageUser .ChatCodeTokenKey')
  const string = Locator('.ChatMessageUser .ChatCodeTokenString')
  const number = Locator('.ChatMessageUser .ChatCodeTokenNumber')
  const firstCodeBlock = codeBlock.nth(0)
  await expect(firstCodeBlock).toHaveText('{"jsonrpc":"2.0","id":1}\n')
  await expect(codeBlock).toHaveCount(1)
  await expect(copyButton).toHaveCount(1)
  await expect(copyButton).toHaveAttribute('aria-label', 'Copy code')
  await expect(copyButton).toHaveCSS('position', 'absolute')
  const firstKey = key.nth(0)
  await expect(firstKey).toHaveText('"jsonrpc"')
  await expect(string).toHaveText('"2.0"')
  await expect(number).toHaveText('1')
  await expect(codeBlock).toHaveCSS('white-space', 'pre-wrap')
}
