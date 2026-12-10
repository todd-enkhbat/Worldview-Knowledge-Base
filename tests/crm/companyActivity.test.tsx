// @vitest-environment jsdom
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect,it,vi} from 'vitest'
import {CompanyActivity} from '../../src/crm/CompanyActivity.tsx'
import type {CrmDetail} from '../../src/crm/client.ts'
const mocks=vi.hoisted(()=>({command:vi.fn().mockResolvedValue({})}))
vi.mock('../../src/crm/client.ts',()=>({crmCommand:mocks.command,crmMessage:(error:Error)=>error.message}))
vi.mock('../../src/crm/CompanyEventPicker.tsx',()=>({CompanyEventPicker:()=> <div>Previous events</div>}))
vi.mock('../../src/crm/CrmDeleteButton.tsx',()=>({CrmDeleteButton:()=>null}))
vi.mock('../../src/crm/CrmRichText.tsx',()=>({CrmRichText:({value,onChange}:{value:string;onChange:(value:string)=>void})=><textarea aria-label="What happened?" value={value} onChange={event=>onChange(event.target.value)}/>,CrmRichTextView:()=>null}))
;(globalThis as {IS_REACT_ACT_ENVIRONMENT?:boolean}).IS_REACT_ACT_ENVIRONMENT=true
it('logs from one box, derives the title, and supplies today without requiring a date',async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host)
 const related={interactions:[],tasks:[]} as unknown as CrmDetail['related']
 try{
 await act(async()=>root.render(<CompanyActivity companyId="colossus" related={related} writer onChanged={()=>{}} kind="interactions"/>))
 expect(host.textContent).toContain('Previous events')
 await act(async()=>host.querySelector<HTMLButtonElement>('.crm-event-heading button')!.click())
 expect(host.querySelector('input[required]')).toBeNull()
 expect(host.querySelector('details')!.open).toBe(false)
 const input=host.querySelector('textarea')!
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(input,'**Coffee with the team**\n\nDiscussed next steps.');input.dispatchEvent(new Event('input',{bubbles:true}))})
 const before=Date.now()
 await act(async()=>host.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})))
 const command=mocks.command.mock.calls[0][0]
 expect(command.record).toMatchObject({title:'Coffee with the team',body:'**Coffee with the team**\n\nDiscussed next steps.',companyIds:['colossus'],status:'logged',type:'event'})
 expect(command.record.startAt).toBeGreaterThanOrEqual(before)
 expect(host.querySelector('textarea')).toBeNull()
 }finally{await act(async()=>root.unmount());host.remove()}
})
