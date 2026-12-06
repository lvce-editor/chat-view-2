// cspell:words ollama lmstudio qwen
import type { Test } from '@lvce-editor/test-with-playwright'
import { runChatAction } from './_ChatCommands.ts'

const providerUrl = 'http://127.0.0.1:8789'

export const name = 'chat2.custom-provider.picker-and-send'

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
    'chat2.computerUseEnabled': false,
    'chat2.providers': [
      {
        baseUrl: `${providerUrl}/v1`,
        headers: { 'X-Mock-Header': 'present' },
        id: 'mock',
        name: 'Mock Provider',
      },
      {
        baseUrl: providerUrl,
        id: 'local',
        kind: 'ollama',
        name: 'Local Ollama',
      },
    ],
    'chat2.selectedModelId': 'custom/mock/mock-coder',
    'chat2.useMockBackend': false,
  })
  await Command.executeExtensionCommand(
    'chat2.setProviderApiKey',
    'mock',
    'e2e-provider-key',
  )
  await Command.executeExtensionCommand('chat2.show')

  const toggle = Locator('button[name="model-picker"]')
  await expect(toggle).toContainText('mock-coder · Mock Provider')
  await runChatAction(Command, 'model-picker')
  const mockOption = Locator('button[name="model:custom/mock/mock-coder"]')
  await expect(mockOption).toBeVisible()
  const localOption = Locator(
    'button[name="model:custom/local/mock-llama:latest"]',
  )
  await expect(localOption).toContainText('mock-llama:latest · Local Ollama')
  // The Lvce backend models stay available next to the direct providers.
  const lvceOption = Locator('button[name="model:gpt-5.4-mini"]')
  await expect(lvceOption).toBeVisible()
  await runChatAction(Command, 'model:custom/mock/mock-coder')

  const composer = Locator('textarea[name="composer"]')
  await composer.type('Say hello')
  await runChatAction(Command, 'submit')

  const assistantMessage = Locator('.ChatMessageAssistant')
  await expect(assistantMessage).toHaveCount(1)
  await expect(assistantMessage).toContainText(
    'Hello from mock-coder (key ok, header ok, turn 1)',
  )
}
