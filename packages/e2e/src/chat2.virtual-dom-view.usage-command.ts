import type { Test } from '@lvce-editor/test-with-playwright'
import { runChatAction } from './_ChatCommands.ts'

export const name = 'chat2.virtual-dom-view.usage-command'

export const test: Test = async ({ Command, expect, KeyBoard, Locator, Main, Settings }) => {
  await Main.closeAllEditors()
  await Settings.update({ 'chat2.useMockBackend': true })
  await Command.executeExtensionCommand('chat2.show')
  await Command.executeExtensionCommand('chat2.newChat')
  const submit = Locator('button[name="submit"]')
  const userMessages = Locator('.ChatMessageUser')
  const composer = Locator('textarea[name="composer"]')
  await composer.type('/usage')
  await composer.dispatchEvent('focus', { bubbles: true } as unknown as string)
  await expect(submit).toHaveAttribute('disabled', null)
  await expect(composer).toBeFocused()
  await KeyBoard.press('Enter')
  const popup = Locator('.ChatUsagePopup')
  await expect(popup).toBeVisible()
  await expect(popup).toHaveCSS('position', 'absolute')
  await expect(popup).toContainText('Usage')
  await expect(popup).not.toContainText('Context')
  await expect(composer).toHaveValue('')
  await expect(userMessages).toHaveCount(0)
  await expect(composer).toBeFocused()
  await KeyBoard.press('Escape')
  await expect(popup).toHaveCount(0)
  await expect(composer).toBeFocused()
  await composer.type('/usage')
  await expect(submit).toHaveAttribute('disabled', null)
  await KeyBoard.press('Enter')
  await expect(popup).toBeVisible()
  const close = Locator('button[name="close-status"]')
  await runChatAction(Command, close)
  await expect(popup).toHaveCount(0)
  await expect(userMessages).toHaveCount(0)
}
