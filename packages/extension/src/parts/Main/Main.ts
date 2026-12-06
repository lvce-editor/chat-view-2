import {
  activate as activateExtensionApi,
  executeCommand,
  registerCommand,
  registerView,
} from '@lvce-editor/api'
import type { ChatTraceMessage } from '../ChatApi/ChatApi.ts'
import { showChatLayout } from '../ChatLayout/ChatLayout.ts'
import {
  getUrl,
  isChatPath,
  parseChatTaskHash,
} from '../ChatSessionUrl/ChatSessionUrl.ts'
import { view, viewId } from '../ChatView/ChatView.ts'
import {
  copyActiveChatViewComponentState,
  getActiveChatQuickPickItems,
  newChatInActiveChatViewInstance,
  openActiveChatQuickPickItem,
  submitActiveChatViewInstance,
  toggleActiveChatViewFocusMode,
  toggleActiveChatViewSessionsList,
} from '../ChatView/CreateInstance.ts'
import { headlessChatCommands } from '../HeadlessChat/HeadlessChat.ts'
import {
  clearProviderApiKey,
  setProviderApiKey,
} from '../ProviderApiKeys/ProviderApiKeys.ts'

const state = {
  activationPromise: undefined as Promise<void> | undefined,
}

export const activate = (): Promise<void> => {
  if (!state.activationPromise) {
    state.activationPromise = activateMain()
  }
  return state.activationPromise
}

const activateMain = async (): Promise<void> => {
  await activateExtensionApi()
  registerView(view)
  registerCommand({
    execute() {
      return showChatLayout('ai-native')
    },
    id: 'chat2.showAiNativeLayout',
  })
  registerCommand({
    execute() {
      return showChatLayout('ide')
    },
    id: 'chat2.showIdeLayout',
  })
  registerCommand({
    async execute(modelId?: unknown) {
      return headlessChatCommands.createSession(modelId)
    },
    id: 'chat2.createSession',
  })
  registerCommand({
    async execute(
      message: unknown,
      modelId?: unknown,
      fileSystemAccess?: unknown,
      accessToken?: unknown,
      traceId?: unknown,
      subagentLimit?: unknown,
    ) {
      const onTrace =
        typeof traceId === 'string' && traceId
          ? async (message: ChatTraceMessage): Promise<void> => {
              await executeCommand(
                'PromptMode.appendSessionEvent',
                traceId,
                message,
              )
            }
          : undefined
      return headlessChatCommands.runPrompt(
        message,
        modelId,
        fileSystemAccess,
        accessToken,
        onTrace,
        subagentLimit,
      )
    },
    id: 'chat2.runPrompt',
  })
  registerCommand({
    async execute(message: unknown) {
      return headlessChatCommands.sendMessage(message)
    },
    id: 'chat2.sendMessage',
  })
  registerCommand({
    async execute() {
      await executeCommand('SideBar.show', viewId, true)
      await newChatInActiveChatViewInstance()
    },
    id: 'chat2.newChat',
  })
  registerCommand({
    execute() {
      return executeCommand('SideBar.show', viewId, true)
    },
    id: 'chat2.show',
  })
  registerCommand({
    execute() {
      return submitActiveChatViewInstance()
    },
    id: 'chat2.submit',
  })
  for (const id of ['chat2.toggleFocusMode', 'chat2.toggleAiNativeLayout']) {
    registerCommand({
      async execute() {
        if (
          !(await executeCommand('Layout.getSideBarFocusMode')) ||
          (await executeCommand('Layout.getActiveSideBarView')) ===
            'chat2.views.board'
        ) {
          await executeCommand('SideBar.show', viewId, true)
        }
        await toggleActiveChatViewFocusMode()
      },
      id,
    })
  }
  registerCommand({
    execute() {
      return toggleActiveChatViewSessionsList()
    },
    id: 'chat2.toggleSessionsList',
  })
  registerCommand({
    execute() {
      return copyActiveChatViewComponentState()
    },
    id: 'chat2.copyComponentState',
  })
  registerCommand({
    execute(providerId?: unknown, apiKey?: unknown) {
      return setProviderApiKey({ apiKey, providerId })
    },
    id: 'chat2.setProviderApiKey',
  })
  registerCommand({
    execute(providerId?: unknown) {
      return clearProviderApiKey({ providerId })
    },
    id: 'chat2.clearProviderApiKey',
  })
  registerCommand({
    execute() {
      return getActiveChatQuickPickItems()
    },
    id: 'chat2.getQuickPickItems',
  })
  registerCommand({
    async execute(id: unknown) {
      await openActiveChatQuickPickItem(id)
    },
    id: 'chat2.openQuickPickItem',
  })
  try {
    const href = await executeCommand('Layout.getHref')
    const url = typeof href === 'string' ? getUrl(href) : undefined
    if (
      typeof href === 'string' &&
      (parseChatTaskHash(href).type === 'task' ||
        (url !== undefined && isChatPath(url.pathname)))
    ) {
      await executeCommand('SideBar.show', viewId, true)
    }
  } catch {
    // The editor may not expose URL commands while the extension is activating.
  }
}

export const deactivate = (): void => {}
