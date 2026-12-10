import type { Sense } from './model.ts'

export type Definition = {
  term?: string
  language: string
  name: string
  senses: Sense[]
  source: string
  related?: string[]
}

export type DictionaryResult = {
  definitions: Definition[]
  suggestions: string[]
  onlineUnavailable?: boolean
}
