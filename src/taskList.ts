import { wrappingInputRule } from '@tiptap/core'
import { TaskItem, TaskList } from '@tiptap/extension-list'

export const taskListExtensions = [
  TaskList,
  TaskItem.extend({
    addInputRules() {
      return [wrappingInputRule({ find: /^\[([ xX]?)\]$/, type: this.type,
        getAttributes: ([, marker]) => ({ checked: marker.toLowerCase() === 'x' }) })]
    },
  }).configure({ nested: true }),
]
