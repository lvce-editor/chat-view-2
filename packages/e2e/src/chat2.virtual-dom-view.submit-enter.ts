import type { Test } from '@lvce-editor/test-with-playwright'

export const name = 'chat2.virtual-dom-view.submit-enter'

export const test: Test = async ({
  Command,
  expect,
  KeyBoard,
  Locator,
  Main,
  Settings,
}) => {
  await Main.closeAllEditors()
  await Settings.update({ 'chat2.useMockBackend': true })
  await Command.executeExtensionCommand('chat2.show')

  const composer = Locator('textarea[name="composer"]')
  await composer.type('Build a smaller chat view')
  await composer.dispatchEvent('focus', { bubbles: true } as unknown as string)
  await expect(composer).toBeFocused()
  const submit = Locator('button[name="submit"]')
  await expect(submit).toHaveAttribute('disabled', null)
  await KeyBoard.press('Enter')

  const userMessage = Locator('.ChatMessageUser')
  const messages = Locator('.ChatMessage')
  const messageAuthors = Locator('.ChatMessageAuthor')
  const assistantMessage = Locator('.ChatMessageAssistant', {
    hasText:
      'I inspected the relevant files, made the scoped change, and verified the result.',
  })
  await expect(composer).toHaveValue('')
  await expect(messages).toHaveCount(2)
  await expect(messageAuthors).toHaveCount(0)
  await expect(userMessage).toContainText('Build a smaller chat view')
  await expect(assistantMessage).toBeVisible()
}
