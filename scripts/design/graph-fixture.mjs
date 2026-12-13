// Matches the size of the spatial view used in the design review. Synthetic data only.
import { emptyReading, decodeReading } from '../../src/reading/model.ts'
import { validateWritingDocument } from '../../src/writing/model.ts'
export function seedGraph(db) {
  const writing = db.getKv('writing.v1')
  if (writing?.docs?.length !== 1 || writing.docs[0].id !== 'custom-paper' || db.getKv('reading.v1')) throw Error('Use a fresh design fixture')
  const titles = ['The Bible', 'The Qur’an', 'Stoic philosophy', 'Plato', 'Aristotle', 'Mary Wollstonecraft', 'John Locke', 'Immanuel Kant', 'Simone Weil', 'David Hume', 'Hannah Arendt', 'Justice', 'Karl Marx', 'Beauty', 'Virtue', 'The Republic', 'Wisdom', 'Socrates', 'Epistemology', 'Charles Darwin']
  const date = Date.UTC(2026, 0, 15)
  // The demo library also contributes two author profiles.
  const topics = Array.from({ length: 481 }, (_, i) => ({
    id: 't' + i, name: titles[i] || 'Research topic ' + (i + 1), createdAt: date + i * 32100000,
  }))
  const connections = topics.slice(56,434).map(({ id, createdAt }, i) => ({
    id: 'c' + i, createdAt, relation: 'related',
    from: { kind: 'topic', id }, to: { kind: 'topic', id: topics[i % 45].id },
  }))
  db.putKv('reading.v1', decodeReading({ ...emptyReading(), topics, connections }))
  const content = topics.slice(0,56).map(({id, name, createdAt}) => ({
    type: 'paragraph', content: [{ type: 'text', text: name + ' — questions of human nature, ethics and political life.',
      marks: [{ type: 'writingConcept', attrs: { id:'p' + id, topicId: id, relation: 'concept', createdAt, updatedAt: createdAt } }] }],
  }))
  const doc = validateWritingDocument({ ...writing.docs[0], title: 'Philosophers List', content: { type: 'doc', content } })
  db.putKv('writing.v1', { ...writing, docs: [doc] })
}
