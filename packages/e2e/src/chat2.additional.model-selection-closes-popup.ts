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

export const name = 'chat2.additional.model-selection-closes-popup'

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
  const toggle = Locator('button[name="model-picker"]')
  await runChatAction(Command, 'model-picker')
  const option = Locator('button[name="model:gpt-5.4-mini"]')
  await expect(option).toBeVisible()
  await runChatAction(Command, 'model:gpt-5.4-mini')
  await expect(toggle).toContainText('GPT-5.4 Mini')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  const chat2ModelPicker = Locator('.Chat2ModelPicker')
  await expect(chat2ModelPicker).toHaveCount(0)
}
