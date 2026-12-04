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

export const name = 'chat2.additional.model-option-mini-title'

export const test: Test = async ({
  Command: testCommand,
  expect,
  Locator,
  Main: testMain,
  Settings: testSettings,
}) => {
  await prepareChat({
    Command: testCommand,
    Main: testMain,
    Settings: testSettings,
  })
  const toggle = Locator('button[name="model-picker"]')
  await runChatAction(testCommand, toggle)
  const option = Locator('button[name="model:gpt-5.4-mini"]')
  await expect(option).toBeVisible()
  await expect(option).toHaveAttribute('title', 'GPT-5.4 Mini')
}
