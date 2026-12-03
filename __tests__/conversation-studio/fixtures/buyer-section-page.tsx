import { createElement, Fragment, isValidElement, type ElementType, type ReactNode } from 'react'
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl'
import {
  BuyerSectionEditor,
  BuyerSectionHandoff,
  BuyingQuestionField,
} from '@/components/dashboard/StudioBuyerSection'
import {
  StudioFindingReview,
  StudioHandoff,
  StudioImprovementForm,
} from '@/components/dashboard/StudioImprovementForm'

import { ImprovementSource, StudioImprovementStart } from '@/components/dashboard/StudioImprovementStart'

import { StudioSearchResults } from '@/components/dashboard/StudioSearchResults'

const components = {
  StudioSearchResults,
  ImprovementSource,
  StudioImprovementStart,
  BuyerSectionEditor,
  BuyerSectionHandoff,
  BuyingQuestionField,
  StudioFindingReview,
  StudioHandoff,
  StudioImprovementForm,
  Fragment,
}
type NodeData =
  | string
  | number
  | null
  | NodeData[]
  | {
      tag: string
      key: string | null
      props: Record<string, unknown>
      action: boolean
      children: NodeData
    }
export type FixturePage = { tree: NodeData; locale: string; messages: AbstractIntlMessages }
type OwnerAction = (previous: string, data: FormData) => Promise<string>

// The page has already run on the server. Only pass through its HTML nodes, props,
// known client-component references and bound server-action slots.
export function encodePage(node: ReactNode): NodeData {
  if (node == null || typeof node === 'boolean') return null
  if (typeof node === 'string' || typeof node === 'number') return node
  if (Array.isArray(node)) return node.map(encodePage)
  if (!isValidElement<Record<string, unknown>>(node)) throw new Error('Unexpected server-rendered child')
  const tag =
    typeof node.type === 'string'
      ? node.type
      : Object.entries(components).find(([, value]) => value === node.type)?.[0]
  if (!tag) throw new Error(`Unexpected client component: ${String(node.type)}`)
  const { children, action, ...props } = node.props
  return {
    tag,
    key: node.key,
    props,
    action: typeof action === 'function',
    children: encodePage(children as ReactNode),
  }
}

function decodePage(node: NodeData, submit: OwnerAction, index = 0): ReactNode {
  if (node === null || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.map((child, i) => decodePage(child, submit, i))
  const tag: ElementType = components[node.tag as keyof typeof components] ?? node.tag
  const props = { ...node.props, key: node.key ?? index, ...(node.action ? { action: submit } : {}) }
  if (node.children === null) return createElement(tag, props)
  return createElement(tag, props, decodePage(node.children, submit))
}

export function OwnerPage({ data, submit }: { data: FixturePage; submit: OwnerAction }) {
  return (
    <NextIntlClientProvider locale={data.locale} messages={data.messages} timeZone="UTC">
      {decodePage(data.tree, submit)}
    </NextIntlClientProvider>
  )
}
