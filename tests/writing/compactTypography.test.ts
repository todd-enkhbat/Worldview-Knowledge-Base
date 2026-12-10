import { expect, it } from 'vitest'
import { defaultWritingAppearance, validateWritingDocument } from '../../src/writing/model.ts'
import { newWritingDraft } from '../../src/writing/store.ts'
it('starts new documents at 13px with tight leading and retains smaller saved settings', () => {
 const doc = newWritingDraft({title:'Compact note'})
 expect(doc.appearance).toMatchObject({fontSize:13,lineHeight:1.25})
 expect(validateWritingDocument({...doc,appearance:{...defaultWritingAppearance(),fontSize:10,lineHeight:1}}).appearance).toMatchObject({fontSize:10,lineHeight:1})
 expect(validateWritingDocument({...doc,appearance:{...doc.appearance,fontSize:20,lineHeight:1.8}}).appearance.fontSize).toBe(20)
})
