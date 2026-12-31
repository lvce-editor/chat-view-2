import { AriaRoles } from '@lvce-editor/virtual-dom-worker'
import { mergeClassNames, VirtualDomElements, type VirtualDomNode } from '@lvce-editor/virtual-dom-worker'
import type { ChatAllowanceWindow, ChatChangedFile, ChatModel, ChatTask, ChatTaskEvent } from '../ChatApi/ChatApi.ts'
/* eslint-disable sonarjs/no-nested-conditional, unicorn/max-nested-calls, unicorn/prefer-iterator-to-array */
import type { ChatViewState } from './ChatViewState.ts'
import { isConnectedClaudeModel } from '../AgentBackend/AgentBackend.ts'
import { summarizeTask } from '../ChatTask/ChatTask.ts'
import { isCustomProviderModel } from '../CustomProviders/CustomProviders.ts'
import * as EventHandlers from '../EventHandlers/EventHandlers.ts'
import * as UiStrings from '../UiStrings/UiStrings.ts'
import * as Dom from '../VirtualDom/VirtualDom.ts'
import { applyLayoutClasses } from './ApplyLayoutClasses.ts'
import { formatMessageDate, formatWorkDuration } from './FormatMessageDate.ts'
import { getMathTokens } from './MathExpressions.ts'

const sequentialTabIndex = 0
const dialogRole = 'dialog'
const regionRole = 'region'

const fileUriPattern = /^(?:file|memfs|remote-ssh|html|opfs):\/\//u
const fileCitationPattern = /cite((?:file|memfs|remote-ssh|html|opfs):\/\/[^\s]+)/gu
const fileCitationLabelBrackets = /[[\]]/gu
const relativeFilePattern = /^(?:\.\/)?[\w.-]+\/[\w./%#:-]+$/u
const toCssClassToken = (value: string): string => Array.from(value, (character) => character.codePointAt(0)?.toString(16)).join('_')

const getTaskListStyleClass = (fontFamily: string, fontSize: string): string => `ChatTaskListStyle-${toCssClassToken(fontFamily + '-' + fontSize)}`

const getSessionsWidthClass = (width: number): string => `ChatSessionsWidth-${width}`

type RenderedMath = Readonly<ReadonlyMap<string, readonly Readonly<VirtualDomNode>[]>>

const isRunning = (task: ChatTask | undefined): boolean => {
  return task?.status === 'running' || task?.status === 'stopping'
}

const getStatusLabel = (task: ChatTask): string => {
  switch (task.status) {
    case 'failed':
      return 'Failed'
    case 'interrupted':
      return 'Interrupted'
    case 'running':
      return 'Working'
    case 'stopped':
      return 'Stopped'
    case 'stopping':
      return 'Stopping'
    default:
      return ''
  }
}

const renderTask = (
  task: ChatTask,
  taskOpenMode: ChatViewState['taskOpenMode'],
  focusedTaskId: ChatViewState['focusedTaskId'],
  selectedTaskId: string | undefined,
): Dom.Node => {
  const status = getStatusLabel(task)
  const focused = task.id === focusedTaskId
  const selected = task.id === selectedTaskId
  return [
    {
      childCount: 2,
      className: mergeClassNames('ChatTaskItem', focused ? 'ChatTaskFocused' : '', selected ? 'ChatTaskSelected' : ''),
      role: AriaRoles.TreeItem,
      type: VirtualDomElements.Div,
    },
    {
      buttonType: 'button',
      className: mergeClassNames('ChatTaskButton', `ChatTaskStatus-${task.status}`),
      id: `chat-task-${task.id}`,
      name: `task:${task.id}`,
      onClick: EventHandlers.handleTaskClick,
      ...(taskOpenMode === 'mousedown' && {
        onMouseDown: 'handleTaskMouseDown',
      }),
      childCount: 1,
      tabIndex: -1,
      type: VirtualDomElements.Button,
    },
    ...Dom.textNode(status ? `${task.title} · ${status}` : task.title),
    {
      ariaLabel: UiStrings.archiveTask(task.title),
      buttonType: 'button',
      childCount: 1,
      className: 'ChatTaskArchiveButton',
      name: `archive-task:${task.id}`,
      onClick: EventHandlers.handleClick,
      tabIndex: focused ? 0 : -1,
      title: UiStrings.archive,
      type: VirtualDomElements.Button,
    },
    ...Dom.div('ChatTaskArchiveIcon', []),
  ]
}

const renderTaskList = (
  tasks: readonly ChatTask[],
  fontFamily: string,
  fontSize: string,
  taskOpenMode: ChatViewState['taskOpenMode'],
  focusedTaskId: ChatViewState['focusedTaskId'],
  selectedTaskId: string | undefined,
  ariaLabel: string,
): Dom.Node => {
  if (tasks.length === 0) {
    return Dom.div('ChatEmptyState', [
      Dom.heading(2, 'ChatEmptyTitle', 'Start with a programming task'),
      Dom.div('ChatEmptyText', [Dom.textNode('Chat 2 will inspect the workspace, make changes, and verify them.')]),
    ])
  }
  const activeTaskId = tasks.find((task) => task.id === focusedTaskId)?.id || tasks[0].id
  const children: readonly Dom.Node[] = tasks.map((task) => renderTask(task, taskOpenMode, activeTaskId, selectedTaskId))
  return [
    {
      'aria-activedescendant': `chat-task-${activeTaskId}`,
      ariaLabel,
      childCount: children.length,
      className: mergeClassNames('ChatTaskList', getTaskListStyleClass(fontFamily, fontSize)),
      name: 'task-list',
      role: AriaRoles.Tree,
      tabIndex: sequentialTabIndex,
      type: VirtualDomElements.Div,
    },
    ...children.flat(),
  ]
}

const urlPattern = /https?:\/\/[^\s<>"']+/gu
const invalidMarkdownDestinationPattern = /[\s<>"']/u
const trailingPunctuation = new Set(['!', ',', '.', ':', ';', '?'])

const findNextMarkdownLink = (
  text: string,
  startIndex: number,
):
  | {
      readonly destination: string
      readonly endIndex: number
      readonly index: number
      readonly label: string
    }
  | undefined => {
  let searchIndex = startIndex
  while (searchIndex < text.length) {
    const labelEndIndex = text.indexOf('](', searchIndex)
    if (labelEndIndex === -1) {
      return undefined
    }
    const labelStartIndex = text.lastIndexOf('[', labelEndIndex)
    const destinationStartIndex = labelEndIndex + 2
    const destinationEndIndex = text.indexOf(')', destinationStartIndex)
    const label = text.slice(labelStartIndex + 1, labelEndIndex)
    const destination = text.slice(destinationStartIndex, destinationEndIndex)
    if (
      destinationEndIndex !== -1 &&
      labelStartIndex >= startIndex &&
      label.length > 0 &&
      !label.includes('[') &&
      (destination.startsWith('http://') ||
        destination.startsWith('https://') ||
        fileUriPattern.test(destination) ||
        relativeFilePattern.test(destination)) &&
      !invalidMarkdownDestinationPattern.test(destination)
    ) {
      return {
        destination,
        endIndex: destinationEndIndex + 1,
        index: labelStartIndex,
        label,
      }
    }
    searchIndex = labelEndIndex + 2
  }
  return undefined
}

const trimUrl = (value: string): string => {
  let url = value
  while (url && trailingPunctuation.has(url.at(-1) || '')) {
    url = url.slice(0, -1)
  }
  const pairs = [
    ['(', ')'],
    ['[', ']'],
    ['{', '}'],
  ] as const
  for (const [opening, closing] of pairs) {
    const openingCount = url.split(opening).length - 1
    const closingCount = url.split(closing).length - 1
    if (closingCount > openingCount && url.endsWith(closing)) {
      url = url.slice(0, -1)
    }
  }
  return url
}

const renderMessageTextWithUrls = (text: string): readonly Dom.Node[] => {
  const children: Dom.Node[] = []
  let previousIndex = 0
  for (const match of text.matchAll(urlPattern)) {
    const matchIndex = match.index
    if (matchIndex > previousIndex) {
      children.push(Dom.textNode(text.slice(previousIndex, matchIndex)))
    }
    const matchedText = match[0]
    const url = trimUrl(matchedText)
    children.push(Dom.link(url, url, 'ChatMessageLink'))
    previousIndex = matchIndex + url.length
  }
  if (previousIndex < text.length) {
    children.push(Dom.textNode(text.slice(previousIndex)))
  }
  return children
}

const renderMessageTextWithoutBold = (text: string): readonly Dom.Node[] => {
  const normalizedText = text.replaceAll(fileCitationPattern, (_marker: string, destination: string) => {
    const label = destination.slice(destination.lastIndexOf('/') + 1).replaceAll(fileCitationLabelBrackets, '')
    const uri = destination.replaceAll('(', '%28').replaceAll(')', '%29')
    return `[${label || 'Source'}](${uri})`
  })
  const children: Dom.Node[] = []
  let previousIndex = 0
  let link = findNextMarkdownLink(normalizedText, previousIndex)
  while (link) {
    const matchIndex = link.index
    if (matchIndex > previousIndex) {
      children.push(...renderMessageTextWithUrls(normalizedText.slice(previousIndex, matchIndex)))
    }
    children.push(
      link.destination.startsWith('http://') || link.destination.startsWith('https://')
        ? Dom.link(link.destination, link.label, 'ChatMessageLink')
        : Dom.button(`open-file:${encodeURIComponent(link.destination)}`, link.label, 'ChatMessageLink ChatFileLink'),
    )
    previousIndex = link.endIndex
    link = findNextMarkdownLink(normalizedText, previousIndex)
  }
  if (previousIndex < normalizedText.length) {
    children.push(...renderMessageTextWithUrls(normalizedText.slice(previousIndex)))
  }
  return children
}

const boldPattern = /\*\*([\s\S]+?)\*\*/gu

type MarkdownTableRow = {
  readonly cells: readonly string[]
}

const parseMarkdownTableRow = (line: string): MarkdownTableRow | undefined => {
  const cells: string[] = []
  let cell = ''
  const trimmedLine = line.trim()
  for (let index = 0; index < trimmedLine.length; index++) {
    const char = trimmedLine[index]
    if (char === '\\' && trimmedLine[index + 1] === '|') {
      cell += '|'
      index++
    } else if (char === '|') {
      cells.push(cell.trim())
      cell = ''
    } else {
      cell += char
    }
  }
  cells.push(cell.trim())
  if (cells.length < 2) {
    return undefined
  }
  if (line.trimStart().startsWith('|') && cells[0] === '') {
    cells.shift()
  }
  if (line.trimEnd().endsWith('|') && cells.at(-1) === '') {
    cells.pop()
  }
  return cells.length > 1 ? { cells } : undefined
}

const getTableAlignment = (cell: string): string => {
  const left = cell.startsWith(':')
  const right = cell.endsWith(':')
  if (left && right) {
    return 'center'
  }
  return right ? 'right' : 'left'
}

const tableDelimiterPattern = /^:?-{3,}:?$/u

type MarkdownHeading = {
  readonly level: 1 | 2 | 3 | 4 | 5 | 6
  readonly text: string
}

const parseMarkdownHeading = (line: string): MarkdownHeading | undefined => {
  let markerStart = 0
  while (line[markerStart] === ' ' && markerStart < 3) {
    markerStart++
  }
  let markerEnd = markerStart
  while (line[markerEnd] === '#') {
    markerEnd++
  }
  const level = markerEnd - markerStart
  if (level === 0 || level > 6 || (markerEnd < line.length && line[markerEnd] !== ' ' && line[markerEnd] !== '\t')) {
    return undefined
  }
  let text = line.slice(markerEnd).trim()
  let closingMarkerStart = text.length
  while (text[closingMarkerStart - 1] === '#') {
    closingMarkerStart--
  }
  if (closingMarkerStart < text.length && (text[closingMarkerStart - 1] === ' ' || text[closingMarkerStart - 1] === '\t')) {
    text = text.slice(0, closingMarkerStart).trimEnd()
  }
  return {
    level: level as 1 | 2 | 3 | 4 | 5 | 6,
    text: text.trimEnd(),
  }
}

const renderMarkdownHeadingLine = (
  text: string,
  heading: MarkdownHeading,
  line: string,
  lineStart: number,
  previousOffset: number,
  renderedMath: RenderedMath,
): {
  readonly children: readonly Dom.Node[]
  readonly previousOffset: number
} => {
  const children: Dom.Node[] = []
  if (lineStart > previousOffset) {
    children.push(...renderMessageInlineText(text.slice(previousOffset, lineStart), renderedMath))
  }
  children.push(
    Dom.heading(heading.level, `ChatMessageHeading ChatMessageHeading-${heading.level}`, renderMessageInlineText(heading.text, renderedMath)),
  )
  const lineEnd = lineStart + line.length
  return {
    children,
    previousOffset: lineEnd < text.length ? lineEnd + 1 : lineEnd,
  }
}

const isTableDelimiter = (cell: string): boolean => tableDelimiterPattern.test(cell)

const renderTableCell = (cell: string, type: number, alignment: string, renderedMath: RenderedMath): Dom.Node => {
  const children: readonly Dom.Node[] = renderMessageInlineText(cell, renderedMath)
  return [
    {
      className: mergeClassNames(
        'ChatMessageTableCell',
        `ChatMessageTableCell-${alignment}`,
        type === VirtualDomElements.Th ? 'ChatMessageTableHeader' : '',
      ),
      ...(type === VirtualDomElements.Th && { scope: 'col' }),
      childCount: children.length,
      type: type,
    },
    ...children.flat(),
  ]
}

const renderMarkdownTable = (
  header: MarkdownTableRow,
  rows: readonly MarkdownTableRow[],
  alignments: readonly string[],
  renderedMath: RenderedMath,
): Dom.Node => {
  const renderRow = (row: MarkdownTableRow, type: number): Dom.Node => {
    const children: readonly Dom.Node[] = row.cells.map((cell, index) => renderTableCell(cell, type, alignments[index], renderedMath))
    return [{ childCount: children.length, type: VirtualDomElements.Tr }, ...children.flat()]
  }
  return Dom.div('ChatMessageTableContainer', [
    [
      chatMessageTableNode,
      tHeadNode,
      ...renderRow(header, VirtualDomElements.Th),
      { childCount: rows.length, type: VirtualDomElements.TBody },
      ...rows.flatMap((row) => renderRow(row, VirtualDomElements.Td)),
    ],
  ])
}

const jsonStringPattern = /"(?:\\.|[^"\\])*"/y
const jsonNumberPattern = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
const jsonLiteralPattern = /(?:true|false|null)\b/y
const jsonKeySuffixPattern = /^\s*:/u
const languageWhitespacePattern = /\s+/u

const getFenceMarkerEnd = (text: string, lineStart: number, minimumLength: number): number | undefined => {
  let index = lineStart
  let indentation = 0
  while (text[index] === ' ' && indentation < 4) {
    index++
    indentation++
  }
  if (indentation > 3) {
    return undefined
  }
  const markerStart = index
  while (text[index] === '`') {
    index++
  }
  return index - markerStart >= minimumLength ? index : undefined
}

const isFenceLineEnd = (text: string, start: number): boolean => {
  let index = start
  while (text[index] === ' ' || text[index] === '\t') {
    index++
  }
  return index === text.length || text[index] === '\n'
}

const findClosingFence = (text: string, start: number, minimumLength: number): { readonly end: number; readonly index: number } | undefined => {
  let lineStart = start
  while (lineStart <= text.length) {
    const markerEnd = getFenceMarkerEnd(text, lineStart, minimumLength)
    if (markerEnd !== undefined && isFenceLineEnd(text, markerEnd)) {
      let end = markerEnd
      while (text[end] === ' ' || text[end] === '\t') {
        end++
      }
      return { end, index: lineStart - 1 }
    }
    const lineBreakIndex = text.indexOf('\n', lineStart)
    if (lineBreakIndex === -1) {
      return undefined
    }
    lineStart = lineBreakIndex + 1
  }
  return undefined
}

const findNextOpeningFence = (
  text: string,
  start: number,
):
  | {
      readonly contentStart: number
      readonly fenceLength: number
      readonly index: number
      readonly language: string
    }
  | undefined => {
  const previousLineBreak = text.indexOf('\n', start - 1)
  if (previousLineBreak === -1 && start > 0) {
    return undefined
  }
  let lineStart = start === 0 ? 0 : previousLineBreak + 1
  while (lineStart >= 0) {
    const lineEnd = text.indexOf('\n', lineStart)
    if (lineEnd === -1) {
      return undefined
    }
    const markerEnd = getFenceMarkerEnd(text, lineStart, 3)
    if (markerEnd !== undefined && markerEnd <= lineEnd) {
      let markerStart = lineStart
      while (text[markerStart] === ' ' && markerStart - lineStart < 3) {
        markerStart++
      }
      const fenceLength = markerEnd - markerStart
      const language = text.slice(markerEnd, lineEnd).trim().split(languageWhitespacePattern, 1)[0].toLowerCase()
      return {
        contentStart: lineEnd + 1,
        fenceLength,
        index: lineStart,
        language,
      }
    }
    lineStart = lineEnd + 1
  }
  return undefined
}

export const getCodeBlockText = (text: string, requestedIndex: number): string | undefined => {
  let previousIndex = 0
  let codeBlockIndex = 0
  while (previousIndex < text.length) {
    const openingFence = findNextOpeningFence(text, previousIndex)
    if (!openingFence) {
      return undefined
    }
    const closingFence = findClosingFence(text, openingFence.contentStart, openingFence.fenceLength)
    if (codeBlockIndex === requestedIndex) {
      const blockEnd = closingFence ? closingFence.index + 1 : text.length
      return text.slice(openingFence.contentStart, blockEnd)
    }
    if (!closingFence) {
      return undefined
    }
    previousIndex = closingFence.end
    codeBlockIndex++
  }
  return undefined
}

const createJsonToken = (text: string, index: number): { readonly className: string; readonly length: number } | undefined => {
  const char = text[index]
  if (char === '"') {
    jsonStringPattern.lastIndex = index
    const match = jsonStringPattern.exec(text)
    if (match) {
      const isKey = jsonKeySuffixPattern.test(text.slice(index + match[0].length))
      return {
        className: isKey ? 'ChatCodeTokenKey' : 'ChatCodeTokenString',
        length: match[0].length,
      }
    }
    return undefined
  }
  if ('{}[],:'.includes(char)) {
    return { className: 'ChatCodeTokenPunctuation', length: 1 }
  }
  jsonNumberPattern.lastIndex = index
  const numberMatch = jsonNumberPattern.exec(text)
  if (numberMatch) {
    return { className: 'ChatCodeTokenNumber', length: numberMatch[0].length }
  }
  jsonLiteralPattern.lastIndex = index
  const literalMatch = jsonLiteralPattern.exec(text)
  if (literalMatch) {
    return { className: 'ChatCodeTokenLiteral', length: literalMatch[0].length }
  }
  return undefined
}

const renderJsonCode = (text: string): readonly Dom.Node[] => {
  const children: Dom.Node[] = []
  let previousIndex = 0
  let index = 0
  while (index < text.length) {
    const token = createJsonToken(text, index)
    if (!token) {
      index++
      continue
    }
    if (index > previousIndex) {
      children.push(Dom.textNode(text.slice(previousIndex, index)))
    }
    children.push([
      {
        childCount: 1,
        className: token.className,
        type: VirtualDomElements.Span,
      },
      ...Dom.textNode(text.slice(index, index + token.length)),
    ])
    index += token.length
    previousIndex = index
  }
  if (previousIndex < text.length) {
    children.push(Dom.textNode(text.slice(previousIndex)))
  }
  return children
}

const renderCodeBlock = (text: string, language: string, copyName: string, copied: boolean): Dom.Node => {
  const children = language.toLowerCase() === 'json' ? renderJsonCode(text) : [Dom.textNode(text)]
  return [
    chatCodeBlockNode,
    ...Dom.button(copyName, '', `ChatCodeCopyButton${copied ? ' ChatCodeCopyButtonCopied' : ''}`, {
      ariaLabel: copied ? 'Copied code' : 'Copy code',
      title: copied ? 'Copied' : 'Copy code',
    }),
    {
      childCount: children.length,
      className: 'ChatCodeContent',
      type: VirtualDomElements.Code,
    },
    ...children.flat(),
  ]
}

const renderMessageTextWithCode = (text: string, renderedMath: RenderedMath, messageId: string, copiedCodeId: string): readonly Dom.Node[] => {
  const children: Dom.Node[] = []
  let previousIndex = 0
  let codeBlockIndex = 0
  while (previousIndex < text.length) {
    const openingFence = findNextOpeningFence(text, previousIndex)
    if (!openingFence) {
      break
    }
    const closingFence = findClosingFence(text, openingFence.contentStart, openingFence.fenceLength)
    if (openingFence.index > previousIndex) {
      children.push(...renderMessageText(text.slice(previousIndex, openingFence.index), renderedMath))
    }
    const blockEnd = closingFence ? closingFence.index + 1 : text.length
    children.push(
      renderCodeBlock(
        text.slice(openingFence.contentStart, blockEnd),
        openingFence.language,
        `copy-code:${messageId}:${codeBlockIndex}`,
        copiedCodeId === `${messageId}:${codeBlockIndex}`,
      ),
    )
    codeBlockIndex++
    previousIndex = closingFence ? closingFence.end : text.length
    if (!closingFence) {
      break
    }
  }
  if (previousIndex < text.length) {
    children.push(...renderMessageText(text.slice(previousIndex), renderedMath))
  }
  return children
}

const renderMessageInlineWithoutMath = (text: string): readonly Dom.Node[] => {
  const children: Dom.Node[] = []
  let previousIndex = 0
  for (const match of text.matchAll(boldPattern)) {
    const matchIndex = match.index
    if (matchIndex > previousIndex) {
      children.push(...renderMessageTextWithoutBold(text.slice(previousIndex, matchIndex)))
    }
    const bold = renderMessageTextWithoutBold(match[1])
    children.push([{ childCount: bold.length, type: VirtualDomElements.Strong }, ...bold.flat()])
    previousIndex = matchIndex + match[0].length
  }
  if (previousIndex < text.length) {
    children.push(...renderMessageTextWithoutBold(text.slice(previousIndex)))
  }
  return children
}

const renderMessageInlineText = (text: string, renderedMath: RenderedMath): readonly Dom.Node[] => {
  const children: Dom.Node[] = []
  let previousIndex = 0
  for (const match of getMathTokens(text)) {
    if (match.start > previousIndex) {
      children.push(...renderMessageInlineWithoutMath(text.slice(previousIndex, match.start)))
    }
    const key = `${match.displayMode ? 'display' : 'inline'}:${match.source}`
    const rendered = renderedMath.get(key)
    if (rendered) {
      children.push(rendered)
    } else {
      children.push(...renderMessageInlineWithoutMath(match.text))
    }
    previousIndex = match.end
  }
  if (previousIndex < text.length) {
    children.push(...renderMessageInlineWithoutMath(text.slice(previousIndex)))
  }
  return children
}

const getMarkdownTableAtLine = (
  lines: readonly string[],
  lineStarts: readonly number[],
  lineIndex: number,
):
  | {
      readonly alignments: readonly string[]
      readonly endIndex: number
      readonly header: MarkdownTableRow
      readonly rows: readonly MarkdownTableRow[]
    }
  | undefined => {
  const header = parseMarkdownTableRow(lines[lineIndex])
  const delimiter = parseMarkdownTableRow(lines[lineIndex + 1])
  if (!header || !delimiter || delimiter.cells.length !== header.cells.length || !delimiter.cells.every(isTableDelimiter)) {
    return undefined
  }
  const rows: MarkdownTableRow[] = []
  let endIndex = lineIndex + 2
  for (; endIndex < lines.length; endIndex++) {
    const row = parseMarkdownTableRow(lines[endIndex])
    if (!row || row.cells.length !== header.cells.length) {
      break
    }
    rows.push(row)
  }
  if (rows.length === 0) {
    return undefined
  }
  return {
    alignments: delimiter.cells.map(getTableAlignment),
    endIndex,
    header,
    rows,
  }
}

const renderMessageText = (text: string, renderedMath: RenderedMath): readonly Dom.Node[] => {
  const lines = text.split('\n')
  const lineStarts: number[] = []
  let offset = 0
  for (const line of lines) {
    lineStarts.push(offset)
    offset += line.length + 1
  }
  const children: Dom.Node[] = []
  let previousOffset = 0
  let lineIndex = 0
  while (lineIndex < lines.length) {
    const heading = parseMarkdownHeading(lines[lineIndex])
    if (heading) {
      const { children: headingChildren, previousOffset: nextOffset } = renderMarkdownHeadingLine(
        text,
        heading,
        lines[lineIndex],
        lineStarts[lineIndex],
        previousOffset,
        renderedMath,
      )
      children.push(...headingChildren)
      previousOffset = nextOffset
      lineIndex++
      continue
    }
    const table = lineIndex < lines.length - 1 ? getMarkdownTableAtLine(lines, lineStarts, lineIndex) : undefined
    if (!table) {
      lineIndex++
      continue
    }
    if (lineStarts[lineIndex] > previousOffset) {
      children.push(...renderMessageInlineText(text.slice(previousOffset, lineStarts[lineIndex]), renderedMath))
    }
    children.push(renderMarkdownTable(table.header, table.rows, table.alignments, renderedMath))
    const afterTableLine = lines[table.endIndex - 1]
    previousOffset = lineStarts[table.endIndex - 1] + afterTableLine.length
    if (previousOffset < text.length) {
      previousOffset++
      children.push(Dom.textNode('\n'))
    }
    lineIndex = table.endIndex
  }
  if (previousOffset < text.length) {
    children.push(...renderMessageInlineText(text.slice(previousOffset), renderedMath))
  }
  return children
}

const renderMessageImages = (message: Extract<ChatTaskEvent, { type: 'assistant-message' | 'user-message' }>): readonly Dom.Node[] => {
  const images = message.type === 'user-message' ? message.attachments : message.images
  if (!images?.length) {
    return []
  }
  return [
    Dom.div(
      'ChatMessageImages',
      images.map((image, index) => [
        {
          ariaLabel: UiStrings.enlargeImage(image.name),
          buttonType: 'button',
          childCount: 1,
          className: 'ChatMessageImageButton',
          name: `open-image:${message.id}:${index}`,
          onClick: EventHandlers.handleClick,
          title: UiStrings.enlargeImage(image.name),
          type: VirtualDomElements.Button,
        },
        {
          alt: image.name,
          childCount: 0,
          className: 'ChatMessageImage',
          src: image.objectUrl || '',
          type: VirtualDomElements.Img,
        },
      ]),
    ),
  ]
}

const renderMessage = (
  message: Extract<ChatTaskEvent, { type: 'assistant-message' | 'user-message' }>,
  copiedMessageId: string,
  copiedCodeId: string,
  renderedMath: RenderedMath,
): Dom.Node => {
  const roleClass = message.type === 'user-message' ? 'ChatMessageUser' : 'ChatMessageAssistant'
  const copied = message.id === copiedMessageId
  return Dom.div(`ChatMessage ${roleClass}`, [
    Dom.div('ChatMessageText', renderMessageTextWithCode(message.text, renderedMath, message.id, copiedCodeId)),
    ...renderMessageImages(message),
    Dom.div('ChatMessageMetadata', [
      Dom.div('ChatMessageTimestamp', [Dom.textNode(formatMessageDate(message.timestamp))]),
      Dom.button(`copy-message:${message.id}`, '', `ChatMessageCopyButton${copied ? ' ChatMessageCopyButtonCopied' : ''}`, {
        ariaLabel: copied ? 'Copied' : 'Copy message',
        title: copied ? 'Copied' : 'Copy message',
      }),
    ]),
  ])
}

// Keep the container mounted. The host treats a diff which only adds one child
// to the view root as a full render and would replace the chat with the preview.
const renderImagePreview = (image: ChatViewState['imagePreview']): Dom.Node =>
  Dom.div(
    'ChatImagePreviewContainer',
    image
      ? [
          [
            chatImagePreviewOverlayNode,
            ...Dom.button('close-image-preview', '×', 'ChatImagePreviewCloseButton', {
              ariaLabel: 'Close image preview',
              title: 'Close image preview',
            }),
            {
              alt: image.name,
              childCount: 0,
              className: 'ChatImagePreview',
              // Without its own name, a click on the image counts as a click on the overlay.
              name: 'image-preview',
              src: image.objectUrl || '',
              type: VirtualDomElements.Img,
            },
          ],
        ]
      : [],
  )

// Saved sessions can contain the raw fetch message from different browsers.
const fetchFailureMessages = ['Failed to fetch', 'NetworkError when attempting to fetch resource.', 'Load failed']

const getChatErrorText = (message: string): string => {
  if (fetchFailureMessages.includes(message)) {
    return 'Could not reach the chat server. Check your connection and try again.'
  }
  return message
}

const renderErrorBanners = (summaryErrorMessage: string, errorMessage: string): readonly Dom.Node[] => [
  ...(summaryErrorMessage ? [Dom.div('ChatErrorBanner', [Dom.textNode(getChatErrorText(summaryErrorMessage))])] : []),
  ...(errorMessage ? [Dom.div('ChatErrorBanner', [Dom.textNode(errorMessage)])] : []),
]

const renderStreamingMessage = (text: string, renderedMath: RenderedMath, taskId: string, copiedCodeId: string): Dom.Node => {
  return Dom.div('ChatMessage ChatMessageAssistant ChatMessageStreaming', [
    Dom.div('ChatMessageText', renderMessageTextWithCode(text, renderedMath, `streaming:${taskId}`, copiedCodeId)),
  ])
}

const renderImageGenerationPlaceholder = (state: Readonly<ChatViewState>): Dom.Node | undefined => {
  const { selectedTask: task } = state
  if (!task || !isRunning(task) || !task.imageGenerationActive) {
    return undefined
  }
  return [chatImageGenerationPlaceholderNode]
}

const renderModel = (model: ChatModel): Dom.Node => {
  if (model.unavailableReason) {
    return Dom.button(`model:${model.id}`, `${model.label} · ${model.unavailableReason}`, 'ChatModelOption ChatModelOptionError', {
      disabled: true,
      title: model.unavailableReason,
    })
  }
  const unavailable = !model.available || !model.planEligible
  const suffix = unavailable ? ' · unavailable on this plan' : ''
  return Dom.button(`model:${model.id}`, `${model.label}${suffix}`, 'ChatModelOption', {
    disabled: unavailable,
    title: unavailable ? 'This model is not available on your plan' : model.label,
  })
}

const renderModelPicker = (state: Readonly<ChatViewState>): Dom.Node => {
  const { models } = state
  return Dom.div(
    'Chat2ModelPicker',
    [
      Dom.div('ChatModelPickerTitle', [Dom.textNode('Models')], {
        name: 'model-picker-popup',
      }),
      ...models.map(renderModel),
    ],
    { name: 'model-picker-popup' },
  )
}

const renderThinkingModePicker = (state: Readonly<ChatViewState>): Dom.Node[] => {
  const { models, selectedModelId, selectedThinkingMode, thinkingModeEnabled, thinkingModePickerOpen } = state
  const model = models.find((item) => item.id === selectedModelId)
  if (!thinkingModeEnabled || !model?.thinkingModes?.length) {
    return []
  }
  const label = `${selectedThinkingMode.charAt(0).toUpperCase()}${selectedThinkingMode.slice(1)}`
  return [
    Dom.button('thinking-mode-picker', `Thinking · ${label}`, 'ChatThinkingModeButton', { ariaExpanded: thinkingModePickerOpen }),
    ...(thinkingModePickerOpen
      ? [
          Dom.div(
            'ChatThinkingModePopup',
            [
              Dom.div('ChatThinkingModePopupTitle', [Dom.textNode('Thinking mode')]),
              ...model.thinkingModes.map((mode) =>
                Dom.button(
                  `thinking-mode:${mode}`,
                  `${mode.charAt(0).toUpperCase()}${mode.slice(1)}`,
                  selectedThinkingMode === mode ? 'ChatThinkingModeOption ChatThinkingModeOptionSelected' : 'ChatThinkingModeOption',
                  {
                    ariaPressed: selectedThinkingMode === mode,
                    title: `${mode.charAt(0).toUpperCase()}${mode.slice(1)} thinking`,
                  },
                ),
              ),
            ],
            { name: 'thinking-mode-popup' },
          ),
        ]
      : []),
  ]
}

const getSelectedModelLabel = (state: Readonly<ChatViewState>): string => {
  const { models, selectedModelId } = state
  return models.find((model) => model.id === selectedModelId)?.label || 'Choose model'
}

const formatStatusTokens = (value: number): string => Math.floor(value).toLocaleString('en-US')

const getUnreportedAllowanceText = (modelId: string): string => {
  if (modelId.startsWith('openrouter/')) {
    return 'Unavailable — managed by your OpenRouter account'
  }
  if (isConnectedClaudeModel(modelId)) {
    return 'View your credits in Claude Console'
  }
  if (isCustomProviderModel(modelId)) {
    return 'Unavailable — managed by your model provider'
  }
  return 'Unavailable — this backend does not report an allowance'
}

// The bar is drawn with width classes, so the fill is rounded to the nearest 5%.
const getUsageBarStep = (percent: number): number => Math.min(100, Math.max(0, Math.round(percent / 5) * 5))

const renderUsageWindow = (window: ChatAllowanceWindow): Dom.Node => {
  const percent = Math.floor((window.remaining / window.limit) * 100)
  return Dom.div('ChatUsageWindow', [
    Dom.div('ChatUsageWindowHeader', [
      Dom.div('ChatUsageLabel', [Dom.textNode(window.label)]),
      Dom.div('ChatUsageValue', [Dom.textNode(`${percent}% left`)]),
    ]),
    Dom.div('ChatUsageBar', [Dom.div(`ChatUsageBarFill ChatUsageBarFill-${getUsageBarStep(percent)}`, [])]),
    Dom.div('ChatUsageReset', [
      Dom.textNode(
        `${formatStatusTokens(window.remaining)} / ${formatStatusTokens(window.limit)} virtual tokens · resets ${new Date(window.resetAt).toLocaleString()}`,
      ),
    ]),
  ])
}

const usagePopupClassName = mergeClassNames('ChatStatusPopup', 'ChatUsagePopup')

const renderUsagePopup = (state: Readonly<ChatViewState>, popup: NonNullable<ChatViewState['statusPopup']>): readonly Dom.Node[] => {
  const { selectedModelId } = state
  const windows = popup.allowance?.windows || []
  const body =
    popup.phase === 'loading'
      ? [Dom.div('ChatUsageMessage', [Dom.textNode('Loading usage…')])]
      : popup.phase === 'error'
        ? [Dom.div('ChatUsageMessage', [Dom.textNode('Could not load usage. Run /usage to retry.')])]
        : windows.length > 0
          ? windows.map(renderUsageWindow)
          : [
              Dom.div('ChatUsageMessage', [
                // An empty model id means no model is selected; the backend still reports account-wide windows.
                Dom.textNode(selectedModelId ? getUnreportedAllowanceText(selectedModelId) : 'No usage limits reported'),
              ]),
            ]
  const children = [
    Dom.div('ChatStatusHeader', [
      Dom.heading(2, 'ChatStatusTitle', 'Usage'),
      Dom.button('close-status', 'Close', 'ChatStatusClose', {
        ariaLabel: 'Close usage',
      }),
    ]),
    ...body,
  ]
  return [
    [
      {
        ariaLabel: UiStrings.usage,
        childCount: children.length,
        className: usagePopupClassName,
        role: regionRole,
        type: VirtualDomElements.Div,
      },
      ...children.flat(),
    ],
  ]
}

const renderStatusPopup = (state: Readonly<ChatViewState>): readonly Dom.Node[] => {
  const { selectedModelId, selectedTask: task, statusPopup: popup } = state
  if (!popup || popup.taskId !== task?.id || popup.modelId !== selectedModelId) {
    return []
  }
  if (popup.kind === 'usage') {
    return renderUsagePopup(state, popup)
  }
  const usage = task?.contextUsage
  const contextText =
    usage && usage.modelId === selectedModelId
      ? `${formatStatusTokens(usage.inputTokens + usage.outputTokens)} tokens used (${formatStatusTokens(usage.inputTokens)} input + ${formatStatusTokens(usage.outputTokens)} output; last response)`
      : 'Unavailable — no response usage for this model'
  const windows = popup.allowance?.windows || []
  const allowanceText =
    popup.phase === 'loading'
      ? 'Loading usage allowance…'
      : popup.phase === 'error'
        ? 'Could not load usage allowance. Run /status to retry.'
        : getUnreportedAllowanceText(selectedModelId)
  const children = [
    Dom.div('ChatStatusHeader', [
      Dom.heading(2, 'ChatStatusTitle', 'Status'),
      Dom.button('close-status', 'Close', 'ChatStatusClose', {
        ariaLabel: 'Close status',
      }),
    ]),
    Dom.div('ChatStatusRow', [
      Dom.div('ChatStatusLabel', [Dom.textNode('Session')]),
      Dom.div('ChatStatusValue', [Dom.textNode(task?.id || 'No session yet')]),
    ]),
    Dom.div('ChatStatusRow', [Dom.div('ChatStatusLabel', [Dom.textNode('Context')]), Dom.div('ChatStatusValue', [Dom.textNode(contextText)])]),
    ...(windows.length > 0
      ? windows.map((window) => {
          const percent = Math.floor((window.remaining / window.limit) * 100)
          return Dom.div('ChatStatusRow', [
            Dom.div('ChatStatusLabel', [Dom.textNode(window.label)]),
            Dom.div('ChatStatusValue', [
              Dom.textNode(
                `${percent}% left (${formatStatusTokens(window.remaining)} / ${formatStatusTokens(window.limit)} virtual tokens; resets ${new Date(window.resetAt).toLocaleString()})`,
              ),
            ]),
          ])
        })
      : [
          Dom.div('ChatStatusRow', [
            Dom.div('ChatStatusLabel', [Dom.textNode('Usage limit')]),
            Dom.div('ChatStatusValue', [Dom.textNode(allowanceText)]),
          ]),
        ]),
  ]
  return [
    [
      {
        ariaLabel: UiStrings.sessionStatus,
        childCount: children.length,
        className: 'ChatStatusPopup',
        role: regionRole,
        type: VirtualDomElements.Div,
      },
      ...children.flat(),
    ],
  ]
}

const renderSessionOpenElsewhere = (): Dom.Node => {
  const children = [
    Dom.div('ChatSessionOpenElsewhereText', [Dom.textNode(UiStrings.sessionOpenElsewhere)]),
    Dom.button('open-session-here', UiStrings.openSessionHereAnyway, 'ChatSessionOpenElsewhereButton'),
  ]
  return [
    {
      childCount: children.length,
      className: 'ChatSessionOpenElsewhere',
      role: AriaRoles.Status,
      type: VirtualDomElements.Div,
    },
    ...children.flat(),
  ]
}

const renderComposer = (state: Readonly<ChatViewState>): Dom.Node => {
  const {
    composerImages,
    draft,
    followUpBehavior,
    modelPickerOpen,
    preserveComposerValue = false,
    selectedModelId,
    selectedTask,
    sessionOpenElsewhere,
  } = state
  if (selectedTask && sessionOpenElsewhere) {
    // Sending from two windows can interleave the session's messages.
    return Dom.div('ChatComposerArea', [renderSessionOpenElsewhere()])
  }
  const running = isRunning(selectedTask)
  const placeholder = running
    ? followUpBehavior === 'steer'
      ? 'Steer the current task'
      : 'Queue a follow-up message'
    : selectedTask
      ? 'Ask for a follow-up change'
      : 'Describe a programming task'
  return Dom.div('ChatComposerArea', [
    ...renderStatusPopup(state),
    ...(modelPickerOpen ? [renderModelPicker(state)] : []),
    Dom.form('composer-form', 'ChatComposer', [
      ...(composerImages.length > 0
        ? [
            Dom.div(
              'ChatComposerImages',
              composerImages.map((image) =>
                Dom.div(`ChatComposerImage ChatComposerImage-${image.status}`, [
                  image.status === 'ready' && image.attachment
                    ? [
                        {
                          alt: image.name,
                          childCount: 0,
                          className: 'ChatComposerImagePreview',
                          src: image.attachment.objectUrl || '',
                          type: VirtualDomElements.Img,
                        },
                      ]
                    : Dom.div(`ChatComposerImageStatus${image.status === 'loading' ? ' ChatComposerImageStatusLoading' : ''}`, [
                        Dom.textNode(image.status === 'loading' ? 'Loading image…' : 'Could not load image'),
                      ]),
                  Dom.button(`remove-image:${image.id}`, '×', 'ChatComposerImageRemove', { ariaLabel: `Remove ${image.name}` }),
                ]),
              ),
            ),
          ]
        : []),
      Dom.div('ChatComposerInputContainer', [
        Dom.textArea(draft, placeholder, {
          onPaste: 'handleImagePaste',
          preserveValue: preserveComposerValue,
        }),
      ]),
      Dom.div('ChatComposerControls', [
        ...renderThinkingModePicker(state),
        Dom.div('ChatComposerSpacer', []),
        Dom.button('model-picker', getSelectedModelLabel(state), 'ChatModelButton', { ariaExpanded: modelPickerOpen }),
        running && !draft.trim() && composerImages.length === 0
          ? Dom.button('stop', '■', 'ChatSubmitButton', {
              ariaLabel: 'Stop task',
              title: 'Stop task',
            })
          : Dom.button('submit', '↑', 'ChatSubmitButton', {
              ariaLabel: 'Send message',
              disabled:
                (!draft.trim() && composerImages.length === 0) ||
                composerImages.some((image) => image.status !== 'ready') ||
                (!selectedModelId && draft.trim() !== '/status' && draft.trim() !== '/usage'),
              title: 'Send message',
            }),
      ]),
    ]),
  ])
}

const renderFocusModeButton = (state: Readonly<ChatViewState>): readonly Dom.Node[] => {
  const { focusMode, focusModeEnabled } = state
  if (!focusModeEnabled || focusMode) {
    return []
  }
  return [
    Dom.button('toggle-focus-mode', 'Focus', 'ChatFocusModeButton', {
      ariaLabel: 'Focus entirely on chat',
      title: 'Focus entirely on chat',
    }),
  ]
}

const getRootClassName = (state: Readonly<ChatViewState>, viewClassName: string): string => {
  const { focusMode } = state
  return `ChatView ${viewClassName}${focusMode ? ' ChatFocusMode' : ''}`
}

const getAiNativeLayoutClassName = (theme: ChatViewState['aiNativeTheme']): string => {
  return theme === 'default' ? 'ChatAiNativeLayout' : `ChatAiNativeLayout ChatAiNativeLayoutTheme-${theme}`
}

const getAiNativeLayoutViewClassName = (theme: ChatViewState['aiNativeTheme'], sessionsVisible: boolean): string => {
  return `ChatView ${getAiNativeLayoutClassName(theme)}${sessionsVisible ? ' ChatSessionsVisible' : ''}`
}

const getAiNativeThemeClassName = (theme: ChatViewState['aiNativeTheme']): string => {
  return theme === 'default' ? '' : ` ChatAiNativeLayoutTheme-${theme}`
}

const renderListView = (state: Readonly<ChatViewState>): Dom.Node => {
  const { errorMessage, focusedTaskId, fontFamily, fontSize, selectedTask, taskOpenMode, tasks } = state
  return Dom.div(
    getRootClassName(state, 'ChatListView'),
    [
      Dom.div('ChatTaskListHeader', [
        Dom.heading(1, 'ChatTitle', 'Tasks'),
        Dom.div('ChatHeaderSpacer', []),
        ...renderFocusModeButton(state),
        Dom.div('ChatTaskCount', [Dom.textNode(`${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'}`)]),
      ]),
      ...(errorMessage ? [Dom.div('ChatErrorBanner', [Dom.textNode(errorMessage)])] : []),
      renderTaskList(tasks, fontFamily, fontSize, taskOpenMode, focusedTaskId, selectedTask?.id, 'Tasks'),
      renderComposer(state),
    ],
    {
      onClick: 'handleModelPickerOutsideClick',
      onDragOver: 'handleDragOver',
      onDrop: 'handleImageDrop',
      onKeyDown: 'handleKeyDown',
    },
  )
}

const getLatestActivities = (
  activities: readonly Extract<ChatTaskEvent, { type: 'activity' }>[],
): readonly Extract<ChatTaskEvent, { type: 'activity' }>[] => {
  const latest = new Map<string, Extract<ChatTaskEvent, { type: 'activity' }>>()
  for (const activity of activities) {
    latest.set(activity.label, activity)
  }
  return [...latest.values()].slice(-8)
}

const renderActivity = (state: Readonly<ChatViewState>): Dom.Node => {
  const { activityExpanded, selectedTask: task, workingSeconds } = state
  if (!task) {
    return Dom.div('ChatActivityHidden', [])
  }
  const activities = getLatestActivities(summarizeTask(task).activities)
  const hasWorked = task.status !== 'idle'
  if (!hasWorked && activities.length === 0 && !isRunning(task)) {
    return Dom.div('ChatActivityHidden', [])
  }
  const duration = formatWorkDuration(workingSeconds)
  const label = isRunning(task)
    ? `Working for ${duration}`
    : hasWorked
      ? `Worked for ${duration}`
      : `${activities.length} ${activities.length === 1 ? 'step' : 'steps'} completed`
  return Dom.div('ChatActivity', [
    Dom.button('toggle-activity', label, 'ChatActivityToggle', {
      ariaExpanded: activityExpanded,
    }),
    ...(activityExpanded
      ? activities.map((activity) =>
          Dom.div(`ChatActivityItem ChatActivity-${activity.status}`, [
            Dom.div('ChatActivityLabel', [Dom.textNode(activity.label)]),
            ...(activity.detail ? [Dom.div('ChatActivityDetail', [Dom.textNode(activity.detail)])] : []),
          ]),
        )
      : []),
  ])
}

const visibleChangedFileCount = 3

const renderChangedFile = (file: ChatChangedFile, index: number, expanded: boolean): Dom.Node => {
  return Dom.div(`ChatChangedFile ChatChangedFile-${file.status}${index > 0 ? ' ChatChangedFileFollowing' : ''}`, [
    Dom.div('ChatChangedFileName', [Dom.textNode(file.path)]),
    ...(expanded && file.diff ? [Dom.div('ChatFileDiff', [Dom.textNode(file.diff)])] : []),
    Dom.div('ChatChangedFileStats', [
      Dom.div('ChatChangedFileAdditions', [Dom.textNode(`+${file.additions || 0}`)]),
      Dom.div('ChatChangedFileDeletions', [Dom.textNode(`-${file.deletions || 0}`)]),
    ]),
  ])
}

const renderChanges = (state: Readonly<ChatViewState>): Dom.Node => {
  const { changesExpanded, selectedTask: task } = state
  if (!task) {
    return Dom.div('ChatChangesHidden', [])
  }
  const { changedFiles, checksPassed } = summarizeTask(task)
  if (changedFiles.length === 0) {
    return Dom.div('ChatChangesHidden', [])
  }
  const additions = changedFiles.reduce((total, file) => {
    return total + (file.additions || 0)
  }, 0)
  const deletions = changedFiles.reduce((total, file) => {
    return total + (file.deletions || 0)
  }, 0)
  const hiddenFileCount = Math.max(0, changedFiles.length - visibleChangedFileCount)
  const files = changesExpanded ? changedFiles : changedFiles.slice(0, visibleChangedFileCount)
  return Dom.div('ChatChanges', [
    Dom.div('ChatChangesHeader', [
      Dom.div('ChatChangesIcon', [Dom.textNode('+')]),
      Dom.div('ChatChangesSummary', [
        Dom.div('ChatChangesTitle', [Dom.textNode(`Edited ${changedFiles.length} ${changedFiles.length === 1 ? 'file' : 'files'}`)]),
        Dom.div('ChatChangesMeta', [
          Dom.div('ChatChangeAdditions', [Dom.textNode(`+${additions}`)]),
          Dom.div('ChatChangeDeletions', [Dom.textNode(`-${deletions}`)]),
          ...(checksPassed > 0 ? [Dom.div('ChatChecksPassed', [Dom.textNode(`✓ ${checksPassed} checks passed`)])] : []),
        ]),
      ]),
      Dom.div('ChatChangesActions', [
        Dom.button('toggle-changes', 'Review', 'ChatReviewButton', {
          ariaExpanded: changesExpanded,
        }),
      ]),
    ]),
    Dom.div(
      'ChatChangedFiles',
      files.map((file, index) => renderChangedFile(file, index, changesExpanded)),
    ),
    ...(!changesExpanded && hiddenFileCount > 0
      ? [Dom.button('toggle-changes', `Show ${hiddenFileCount} more ${hiddenFileCount === 1 ? 'file' : 'files'}  ⌄`, 'ChatShowMoreButton')]
      : []),
  ])
}

const renderDetailView = (state: Readonly<ChatViewState>, renderedMath: RenderedMath): Dom.Node => {
  const { copiedCodeId, copiedMessageId, errorMessage, focusMode, imagePreview, queuedMessages = [], selectedTask: task, sessionsVisible } = state
  if (!task) {
    return renderListView(state)
  }
  const summary = summarizeTask(task)
  const header = Dom.div('ChatDetailHeader', [
    Dom.button('back', 'Back', 'ChatBackButton'),
    Dom.div('ChatDetailTitleGroup', [
      Dom.heading(1, 'ChatDetailTitle', task.title, {
        name: 'chat-title',
        onContextMenu: 'handleContextMenu',
      }),
      Dom.button('title-menu', '', 'ChatTitleMenuButton', {
        ariaLabel: 'Open chat menu',
        onClick: 'handleTitleMenuClick',
        title: 'Chat menu',
      }),
    ]),
    ...renderFocusModeButton(state),
    Dom.button('toggle-sessions', 'Sessions', 'ChatSessionsToggleButton', {
      ariaExpanded: sessionsVisible,
    }),
    ...(focusMode ? [] : [Dom.button('new-task', 'New', 'ChatNewTaskButton')]),
  ])
  const renderedMessages = summary.messages.map((message) => renderMessage(message, copiedMessageId, copiedCodeId, renderedMath))
  const lastUserMessageIndex = summary.messages.findLastIndex((message) => message.type === 'user-message')
  const currentTurnStart = Math.max(0, lastUserMessageIndex)
  const previousMessages = renderedMessages.slice(0, currentTurnStart)
  const imageGenerationPlaceholder = renderImageGenerationPlaceholder(state)
  const latestTurnContent = [
    ...renderedMessages.slice(currentTurnStart, currentTurnStart + 1),
    renderActivity(state),
    ...renderedMessages.slice(currentTurnStart + 1),
    ...(task.streamingText ? [renderStreamingMessage(task.streamingText, renderedMath, task.id, copiedCodeId)] : []),
    ...(imageGenerationPlaceholder ? [imageGenerationPlaceholder] : []),
    ...renderErrorBanners(summary.errorMessage, errorMessage),
  ]
  const messageContent =
    focusMode && lastUserMessageIndex !== -1
      ? [...previousMessages, Dom.div('ChatTurnLatest', latestTurnContent)]
      : [...previousMessages, ...latestTurnContent]
  const changes = renderChanges(state)
  const composer = renderComposer(state)
  // Selecting message text must move host focus to this view. Otherwise a
  // previously focused editor keeps Ctrl+C and copies its own text.
  const messages = Dom.div(
    'ChatMessages',
    [
      Dom.div('ChatMessagesContent', [
        ...messageContent,
        ...queuedMessages
          .filter((item) => item.taskId === task.id)
          .map((item) =>
            Dom.div('ChatQueuedMessage', [
              renderMessage(item.event, copiedMessageId, copiedCodeId, renderedMath),
              Dom.div('ChatQueuedMessageLabel', [Dom.textNode('Queued')]),
            ]),
          ),
      ]),
    ],
    { onFocus: EventHandlers.handleFocus, tabIndex: -1 },
  )
  if (focusMode) {
    return Dom.div(
      getRootClassName(state, 'ChatDetailView'),
      [header, Dom.div('ChatConversationBody', [messages, changes, composer]), renderImagePreview(imagePreview)],
      {
        onClick: 'handleModelPickerOutsideClick',
        onDragOver: 'handleDragOver',
        onDrop: 'handleImageDrop',
        onKeyDown: 'handleKeyDown',
      },
    )
  }
  return Dom.div(getRootClassName(state, 'ChatDetailView'), [header, messages, changes, composer, renderImagePreview(imagePreview)], {
    onClick: 'handleModelPickerOutsideClick',
    onDragOver: 'handleDragOver',
    onDrop: 'handleImageDrop',
    onKeyDown: 'handleKeyDown',
  })
}

const renderAiNativeSessions = (state: Readonly<ChatViewState>): readonly Dom.Node[] => {
  const { focusedTaskId, fontFamily, fontSize, selectedTask, sessionsListVisible, sessionsWidth, taskOpenMode, tasks } = state
  if (!sessionsListVisible) {
    return []
  }
  const sessionsClassName = sessionsWidth === undefined ? 'ChatSessions' : `ChatSessions ${getSessionsWidthClass(sessionsWidth)}`
  return [
    Dom.div(sessionsClassName, [
      Dom.div('ChatTaskListHeader', [Dom.heading(1, 'ChatTitle', 'Sessions'), Dom.button('new-task', 'New chat', 'ChatNewTaskButton')]),
      renderTaskList(tasks, fontFamily, fontSize, taskOpenMode, focusedTaskId, selectedTask?.id, 'Chat sessions'),
    ]),
    [chatSessionsSashNode],
  ]
}

const renderDom = (state: Readonly<ChatViewState>, renderedMath: RenderedMath): readonly VirtualDomNode[] => {
  const { aiNativeTheme, errorMessage, focusMode, loginPending, loginRequired, selectedTask, sessionsVisible } = state
  if (loginRequired) {
    return Dom.div(
      `${getRootClassName(state, 'ChatLoggedOut')}${focusMode ? getAiNativeThemeClassName(aiNativeTheme) : ''}`,
      [
        ...renderFocusModeButton(state),
        Dom.div('ChatLoginContent', [
          Dom.heading(1, 'ChatLoginTitle', 'Log in to Chat 2'),
          [chatLoginDescriptionNode, ...Dom.textNode('Get help with code, edit your workspace, and verify changes.')],
          Dom.button('login', loginPending ? 'Logging in…' : 'Log in', 'ChatLoginButton', { disabled: loginPending }),
          ...(errorMessage && !loginPending ? [[chatLoginErrorNode, ...Dom.textNode(errorMessage)]] : []),
        ]),
      ],
      {
        onClick: 'handleModelPickerOutsideClick',
        onDragOver: 'handleDragOver',
        onDrop: 'handleImageDrop',
      },
    )
  }
  if (focusMode) {
    const conversation = selectedTask
      ? renderDetailView(state, renderedMath)
      : Dom.div(
          'ChatView ChatDetailView',
          [
            Dom.button('toggle-sessions', 'Sessions', 'ChatSessionsToggleButton ChatWelcomeSessionsToggleButton', { ariaExpanded: sessionsVisible }),
            Dom.div('ChatConversationBody', [
              Dom.div('ChatMessages', [
                Dom.div('ChatMessagesContent', [
                  Dom.heading(2, 'ChatEmptyTitle', 'What would you like to work on?'),
                  ...(errorMessage ? [Dom.div('ChatErrorBanner', [Dom.textNode(errorMessage)])] : []),
                ]),
              ]),
              renderChanges(state),
              renderComposer(state),
            ]),
          ],
          {
            onClick: 'handleModelPickerOutsideClick',
            onDragOver: 'handleDragOver',
            onDrop: 'handleImageDrop',
          },
        )
    return Dom.div(getAiNativeLayoutViewClassName(aiNativeTheme, sessionsVisible), [...renderAiNativeSessions(state), conversation], {
      onClick: 'handleModelPickerOutsideClick',
      onDragOver: 'handleDragOver',
      onDrop: 'handleImageDrop',
      onKeyDown: 'handleKeyDown',
    })
  }
  return selectedTask ? renderDetailView(state, renderedMath) : renderListView(state)
}

export const render = (state: Readonly<ChatViewState>, renderedMath: RenderedMath = new Map(), mathStylesheet = ''): readonly VirtualDomNode[] => {
  const nodes = applyLayoutClasses(state, renderDom(state, renderedMath))
  if (!mathStylesheet) {
    return nodes
  }
  const root = nodes[0]
  return [{ ...root, childCount: root.childCount + 1 }, styleNode, ...Dom.textNode(mathStylesheet), ...nodes.slice(1)]
}

export const renderCss = (state: Readonly<ChatViewState>): string => {
  const { assistantMessageFontFamily, fontFamily, fontSize, sessionsWidth, userMessageFontFamily } = state
  const taskListClass = getTaskListStyleClass(fontFamily, fontSize)
  const sessionsWidthCss = sessionsWidth === undefined ? '' : `.${getSessionsWidthClass(sessionsWidth)}{--ChatSessionsWidth:${sessionsWidth}px}`
  return `.${taskListClass}{--ChatTaskFontFamily:${fontFamily};--ChatTaskFontSize:${fontSize}}.ChatMessageAssistant .ChatMessageText{font-family:${assistantMessageFontFamily}}.ChatMessageUser .ChatMessageText{font-family:${userMessageFontFamily}}${sessionsWidthCss}`
}

const chatMessageTableNode: Readonly<VirtualDomNode> = {
  childCount: 2,
  className: 'ChatMessageTable',
  type: VirtualDomElements.Table,
}

const tHeadNode: Readonly<VirtualDomNode> = {
  childCount: 1,
  type: VirtualDomElements.THead,
}

const chatCodeBlockNode: Readonly<VirtualDomNode> = {
  childCount: 2,
  className: 'ChatCodeBlock',
  type: VirtualDomElements.Pre,
}

const chatImagePreviewOverlayNode: Readonly<VirtualDomNode> = {
  ariaLabel: UiStrings.imagePreview,
  ariaModal: true,
  childCount: 2,
  className: 'ChatImagePreviewOverlay',
  name: 'image-preview-overlay',
  onClick: EventHandlers.handleImagePreviewOverlayClick,
  role: dialogRole,
  tabIndex: -1,
  type: VirtualDomElements.Div,
}

const chatImageGenerationPlaceholderNode: Readonly<VirtualDomNode> = {
  ariaLabel: UiStrings.generatingImage,
  childCount: 0,
  className: 'ChatImageGenerationPlaceholder',
  role: AriaRoles.Status,
  type: VirtualDomElements.Div,
}

const chatSessionsSashNode: Readonly<VirtualDomNode> = {
  ariaLabel: UiStrings.resizeSessionsPanel,
  ariaOrientation: 'vertical',
  childCount: 0,
  className: 'ChatSessionsSash',
  name: 'sessions-sash',
  onDblClick: EventHandlers.handleSessionsSashDoubleClick,
  onPointerDown: EventHandlers.handleSessionsSashPointerDown,
  role: AriaRoles.Separator,
  tabIndex: -1,
  type: VirtualDomElements.Div,
}

const chatLoginDescriptionNode: Readonly<VirtualDomNode> = {
  childCount: 1,
  className: 'ChatLoginDescription',
  type: VirtualDomElements.P,
}

const chatLoginErrorNode: Readonly<VirtualDomNode> = {
  childCount: 1,
  className: 'ChatLoginError',
  role: AriaRoles.Alert,
  type: VirtualDomElements.Div,
}

const styleNode: Readonly<VirtualDomNode> = {
  childCount: 1,
  type: VirtualDomElements.Style,
}
