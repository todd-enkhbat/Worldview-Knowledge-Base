// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WebsiteEnrichment } from '../../src/crm/WebsiteEnrichment.tsx'
const mocks = vi.hoisted(() => ({ post:vi.fn(), changed:vi.fn() }))
vi.mock('../../src/crm/client.ts', () => ({ crmPost:mocks.post, crmMessage:(error:Error)=>error.message, crmGet:vi.fn(), notifyCrmChanged:mocks.changed }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root:Root, host:HTMLDivElement
beforeEach(() => { mocks.post.mockReset();mocks.changed.mockClear();host=document.createElement('div');document.body.append(host);root=createRoot(host) })
afterEach(async () => { await act(async () => root.unmount());host.remove() })
it('shows uncertain company choices before updating and submits only the chosen server token', async () => {
  const onSaved = vi.fn(), record = {id:'berkshire'}
  mocks.post.mockResolvedValueOnce({status:'needs-match',message:'Which company did you mean?',fields:[],sources:[],matches:[{token:'review-token',name:'Berkshire Hathaway Inc.',domain:'berkshirehathaway.com',website:'https://www.berkshirehathaway.com/',source:'Wikidata',sourceUrl:'https://www.wikidata.org/wiki/Q1',description:'American holding company',reason:'Matching company name',logoUrl:''}]}).mockResolvedValueOnce({status:'updated',fields:['domain','industry'],sources:[],record})
  await act(async()=>root.render(<WebsiteEnrichment type="company" name="Berkshire Hathaway" targetId="berkshire" disabled={false} onSaved={onSaved}/>))
  await act(async()=>[...host.querySelectorAll('button')].find(button=>button.textContent==='Enrich')!.click())
  expect(host.textContent).toContain('Which company did you mean?')
  expect(host.textContent).toContain('berkshirehathaway.com')
  expect(host.textContent).not.toContain('No new verified details')
  expect(onSaved).not.toHaveBeenCalled();expect(mocks.changed).not.toHaveBeenCalled()
  await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Enrich with Berkshire Hathaway Inc."]')!.click())
  expect(mocks.post.mock.calls[1][1]).toMatchObject({selectionToken:'review-token'})
  expect(mocks.post.mock.calls[1][1]).not.toHaveProperty('url')
  expect(onSaved).toHaveBeenCalledWith(record);expect(host.textContent).toContain('2 fields updated')
  expect(host.querySelector('[aria-label="Choose company match"]')).toBeNull()
})
