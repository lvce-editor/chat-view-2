import {
  text,
  VirtualDomElements,
  type VirtualDomNode,
} from '@lvce-editor/virtual-dom-worker'
import * as EventHandlers from '../EventHandlers/EventHandlers.ts'
import * as UiStrings from '../UiStrings/UiStrings.ts'

export type Node = readonly VirtualDomNode[]

const headingTypes = [
  VirtualDomElements.H1,
  VirtualDomElements.H2,
  VirtualDomElements.H3,
  VirtualDomElements.H4,
  VirtualDomElements.H5,
  VirtualDomElements.H6,
]

export const textNode = (value: string): Node => [text(value)]

export const div = (
  className: string,
  children: readonly Node[],
  options: Readonly<{
    onClick?: string
    onDragOver?: string
    onDrop?: string
    onFocus?: string
    onKeyDown?: string
    name?: string
    tabIndex?: number
  }> = {},
): Node => {
  return [
    {
      className,
      ...(options.onClick && { onClick: options.onClick }),
      ...(options.onDragOver && { onDragOver: options.onDragOver }),
      ...(options.onDrop && { onDrop: options.onDrop }),
      ...(options.onFocus && { onFocus: options.onFocus }),
      ...(options.onKeyDown && { onKeyDown: options.onKeyDown }),
      ...(options.name && { name: options.name }),
      ...(options.tabIndex !== undefined && { tabIndex: options.tabIndex }),
      childCount: children.length,
      type: VirtualDomElements.Div,
    },
    ...children.flat(),
  ]
}

export const link = (href: string, label: string, className: string): Node => {
  return [
    {
      childCount: 1,
      className,
      href,
      rel: 'noopener noreferrer',
      target: '_blank',
      title: href,
      type: VirtualDomElements.A,
    },
    ...textNode(label),
  ]
}

export const button = (
  name: string,
  label: string,
  className: string,
  options: Readonly<{
    ariaLabel?: string
    ariaExpanded?: boolean
    ariaPressed?: boolean
    disabled?: boolean
    onClick?: string
    onMouseDown?: string
    title?: string
  }> = {},
): Node => {
  return [
    {
      buttonType: 'button',
      className,
      ...(options.ariaLabel && { ariaLabel: options.ariaLabel }),
      ...(typeof options.ariaExpanded === 'boolean' && {
        ariaExpanded: options.ariaExpanded,
      }),
      ...(typeof options.ariaPressed === 'boolean' && {
        ariaPressed: options.ariaPressed,
      }),
      ...(options.disabled && { disabled: true }),
      name,
      onClick: options.onClick || 'handleClick',
      ...(options.onMouseDown && { onMouseDown: options.onMouseDown }),
      ...(options.title && { title: options.title }),
      childCount: 1,
      type: VirtualDomElements.Button,
    },
    ...textNode(label),
  ]
}

export const iconButton = (
  name: string,
  className: string,
  iconClassName: string,
  ariaLabel: string,
  title = ariaLabel,
): Node => {
  return [
    {
      ariaLabel,
      buttonType: 'button',
      childCount: 1,
      className,
      name,
      onClick: EventHandlers.handleClick,
      title,
      type: VirtualDomElements.Button,
    },
    ...div(iconClassName, []),
  ]
}

export const form = (
  name: string,
  className: string,
  children: readonly Node[],
): Node => {
  return [
    {
      childCount: children.length,
      className,
      name,
      onSubmit: EventHandlers.handleSubmit,
      type: VirtualDomElements.Form,
    },
    ...children.flat(),
  ]
}

export const heading = (
  level: 1 | 2 | 3 | 4 | 5 | 6,
  className: string,
  value: string | readonly Node[],
  options: Readonly<{ name?: string; onContextMenu?: string }> = {},
): Node => {
  const type = headingTypes[level - 1]
  const children = typeof value === 'string' ? [textNode(value)] : value
  return [
    {
      className,
      ...(options.name && { name: options.name }),
      ...(options.onContextMenu && { onContextMenu: options.onContextMenu }),
      childCount: children.length,
      type,
    },
    ...children.flat(),
  ]
}

export const textArea = (
  value: string,
  placeholder: string,
  options: Readonly<{ onPaste?: string; preserveValue?: boolean }> = {},
): Node => {
  // Default text seeds recreated controls without replaying stale live values.
  const children = options.preserveValue ? textNode(value) : []
  return [
    {
      ariaLabel: UiStrings.message,
      className: 'ChatComposerInput',
      name: 'composer',
      onBlur: EventHandlers.handleBlur,
      onFocus: EventHandlers.handleFocus,
      onInput: EventHandlers.handleInput,
      ...(options.onPaste && { onPaste: options.onPaste }),
      placeholder,
      rows: 1,
      spellcheck: false,
      ...(!options.preserveValue && { value }),
      childCount: children.length,
      type: VirtualDomElements.TextArea,
    },
    ...children,
  ]
}
