import {expect,it,vi} from 'vitest'
import {scrollWithinReader} from '../../src/reading/readerScroll.ts'
it('centers the passage by scrolling only its pane',()=>{
 const target={getBoundingClientRect:()=>({top:700,height:100}),scrollIntoView:vi.fn()}
 const scrollTo=vi.fn()
 const container={contains:()=>true,getBoundingClientRect:()=>({top:100}),scrollTop:50,clientHeight:400,scrollTo}
 scrollWithinReader(container as unknown as HTMLElement,target as unknown as Element)
 expect(scrollTo).toHaveBeenCalledWith({top:500,behavior:'instant'})
 expect(target.scrollIntoView).not.toHaveBeenCalled()
})
it('ignores missing or unrelated targets',()=>{
 const scrollTo=vi.fn(),container={contains:()=>false,scrollTo}
 scrollWithinReader(container as unknown as HTMLElement,{} as Element)
 expect(scrollTo).not.toHaveBeenCalled()
})
