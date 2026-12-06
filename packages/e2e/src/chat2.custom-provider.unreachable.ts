// cspell:words ollama lmstudio qwen
import type { Test } from '@lvce-editor/test-with-playwright'
import { runChatAction } from './_ChatCommands.ts'

export const name = 'chat2.custom-provider.unreachable'

export const test: Test = async ({
  Command,
  expect,
  Locator,
  Main,
  Settings,
}) => {
  await Main.closeAllEditors()
  await Settings.update({
    'chat2.backendUrl': 'http://127.0.0.1:8787',
    'chat2.providers': [
      {
        // The mock provider drops these connections, like a stopped server.
        baseUrl: 'http://127.0.0.1:8789/offline',
        id: 'offline',
        kind: 'ollama',
        name: 'Offline Ollama',
      },
    ],
    'chat2.selectedModelId': 'gpt-5.4-mini',
    'chat2.useMockBackend': false,
  })
  await Command.executeExtensionCommand('chat2.show')

  await runChatAction(Command, 'model-picker')
  const offline = Locator('button[name="model:custom/offline/"]')
  await expect(offline).toContainText(
    'Offline Ollama · Could not reach Offline Ollama at http://127.0.0.1:8789/offline.',
  )
  await expect(offline).toHaveAttribute('disabled', '')
  const lvceOption = Locator('button[name="model:gpt-5.4-mini"]')
  await expect(lvceOption).toBeVisible()
  const errorBanner = Locator('.ChatErrorBanner')
  await expect(errorBanner).toHaveCount(0)
}
