import type { Test, TestApi } from '@lvce-editor/test-with-playwright'
import { runChatAction } from './_ChatCommands.ts'

const prepareChat = async (
  api: Pick<TestApi, 'Command' | 'Main' | 'Settings'>,
): Promise<void> => {
  await api.Main.closeAllEditors()
  await api.Settings.update({
    'chat2.selectedModelId': 'gpt-5.4',
    'chat2.useMockBackend': true,
  })
  await api.Command.execute('SideBar.show', 'chat2.views.chat', true)
}

export const name = 'chat2.additional.thinking-mode-medium'

export const test: Test = async ({
  Command,
  expect,
  Locator,
  Main,
  Settings,
}) => {
  await prepareChat({
    Command,
    Main,
    Settings,
  })
  const toggle = Locator('button[name="thinking-mode-picker"]')
  await runChatAction(Command, 'thinking-mode-picker')
  const option = Locator('button[name="thinking-mode:medium"]')
  await expect(option).toBeVisible()
  await runChatAction(Command, 'thinking-mode:medium')
  await expect(toggle).toContainText('Medium')
  const chatThinkingModePopup = Locator('.ChatThinkingModePopup')
  await expect(chatThinkingModePopup).toHaveCount(0)
}
