import type { Test, TestApi } from '@lvce-editor/test-with-playwright'

const workspace = 'memfs:///chat-quickpick-workspace/'

const prepare = async (
  api: Pick<
    TestApi,
    'Command' | 'FileSystem' | 'Main' | 'Settings' | 'Workspace'
  >,
): Promise<void> => {
  await api.Main.closeAllEditors()
  await api.Settings.update({
    'chat2.selectedModelId': 'gpt-5.4',
    'chat2.useMockBackend': true,
  })
  await api.FileSystem.mkdir(workspace)
  await api.FileSystem.writeFile(
    `${workspace}README.md`,
    'quickpick file search',
  )
  await api.Workspace.setPath(workspace)
  await api.Command.execute('SideBar.show', 'chat2.views.chat', true)
}

export const name = 'chat2.additional.quickpick-search-task'

// This integration scenario requires the chat quickpick provider from its
// producer package; enable it after the lvce-editor consumer update lands.
export const skip = 1

export const test: Test = async ({
  Command,
  expect,
  FileSystem,
  Locator,
  Main,
  QuickPick,
  Settings,
  Workspace,
}) => {
  await prepare({
    Command,
    FileSystem,
    Main,
    Settings,
    Workspace,
  })
  await Command.executeExtensionCommand('chat2.toggleAiNativeLayout')
  const aiNativeLayout = Locator('.Workbench.AiNativeLayout')
  await expect(aiNativeLayout).toBeVisible()

  await QuickPick.open()
  await QuickPick.setValue('Add worker memory usage')
  const quickPickItem = Locator('.QuickPickItem').nth(0)
  await expect(quickPickItem).toHaveText('Add worker memory usage')
  await QuickPick.selectItem('Add worker memory usage')
  const chatDetailTitle = Locator('.ChatDetailTitle')
  await expect(chatDetailTitle).toHaveText('Add worker memory usage')

  await Command.executeExtensionCommand('chat2.toggleAiNativeLayout')
  const aiNativeLayout2 = Locator('.Workbench.AiNativeLayout')
  await expect(aiNativeLayout2).toHaveCount(0)
  await QuickPick.open()
  await QuickPick.setValue('README.md')
  const quickPickItem2 = Locator('.QuickPickItem').nth(0)
  await expect(quickPickItem2).toContainText('README.md')
}
