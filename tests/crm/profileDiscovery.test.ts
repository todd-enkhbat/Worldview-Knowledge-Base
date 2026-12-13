import { expect, it, vi } from 'vitest'
import { discoverProfileWebsite, discoverThinkerPortrait } from '../../server/crmProfileDiscovery.ts'

const claim = (value: unknown, rank = 'normal') => ({ rank, mainsnak: { datavalue: { value } } })
it('returns current official sites with disambiguating source links and keeps people distinct from companies', async () => {
  const search = { search: [{ label: 'Example', id: 'Q1', description: 'A venture capital firm' }, { label: 'Example', id: 'Q2', description: 'Canadian musician' }, { label: 'Example Holdings', id: 'Q3', description: 'Another company' }] }
  const entities = { Q1: { claims: { P31: [claim({ id: 'Q4830453' })], P856: [claim('https://new.example.org'), claim('https://old.example.org', 'deprecated'), claim('https://127.0.0.1')] } }, Q2: { claims: { P31: [claim({ id: 'Q5' })], P856: [claim('https://musician.example.org')] } } }
  const request = vi.fn<typeof fetch>(async url => Response.json(new URL(String(url)).searchParams.get('action') === 'wbsearchentities' ? search : { entities }))
  const result = await discoverProfileWebsite({ entityType: 'company', name: 'Example' }, request)
  expect(result.suggestions).toEqual([{ name: 'Example', description: 'A venture capital firm', url: 'https://new.example.org/', sourceUrl: 'https://www.wikidata.org/wiki/Q1', source: 'Wikidata' }])
  expect(new URL(String(request.mock.calls[1][0])).searchParams.get('ids')).toBe('Q1|Q2')
  expect((await discoverProfileWebsite({ entityType: 'person', name: 'Example' }, request)).suggestions[0].url).toBe('https://musician.example.org/')
})
it('distinguishes upstream errors from no result and never treats a similar name as exact', async () => {
  const request = vi.fn<typeof fetch>(async () => Response.json({ search: [{ id: 'Q3', label: 'Example Holdings' }] }))
  expect((await discoverProfileWebsite({ entityType: 'company', name: 'Example' }, request)).suggestions).toEqual([])
  expect(request).toHaveBeenCalledTimes(1)
  await expect(discoverProfileWebsite({ entityType: 'person', name: 'Example' }, async () => Response.json({ error: { code: 'ratelimited' } }))).rejects.toThrow('Wikidata')
})

it('re-verifies website ownership and saves company headquarters separately from people and expired claims', async () => {
  const { selectedWikidataProfile } = await import('../../server/crmProfileDiscovery.ts')
  const description = { en: { value: 'A venture capital firm' } }
  const entity = { labels: { en: { value: 'Example Capital' } }, aliases: { en: [{ value: 'Example' }] }, descriptions: description, claims: {
    P856: [claim('https://example.org')], P31: [claim({ id: 'Q4830453' })], P4264: [claim('example-capital')],
    P159: [{ ...claim({ id: 'Q3' }), qualifiers: { P582: [{}] } }, claim({ id: 'Q2' })], P452: [claim({ id: 'Q4' })],
  } }
  const request = vi.fn<typeof fetch>(async url => {
    const params = new URL(String(url)).searchParams
    return Response.json({ entities: params.get('ids') === 'Q1' ? { Q1: entity } : { Q2: { labels: { en: { value: 'Austin' } } }, Q4: { labels: { en: { value: 'Venture capital' } } } } })
  })
  const profile = await selectedWikidataProfile('https://www.wikidata.org/wiki/Q1', 'https://example.org', 'Example', 'company', request)
  expect(profile.profile).toMatchObject({ name: 'Example', urls: ['https://example.org/', 'https://www.linkedin.com/company/example-capital'], location: 'Austin', industry: 'Venture capital' })
  await expect(selectedWikidataProfile(profile.url, 'https://other.example.org', 'Example', 'company', request)).rejects.toThrow('no longer matches')
  await expect(selectedWikidataProfile(profile.url, 'https://example.org', 'Example', 'person', request)).rejects.toThrow('no longer matches')
})

it('coalesces http and www variants on the same item and keeps two same-named organizations distinct', async () => {
  const entity = { claims: { P31: [claim({ id: 'Q4830453' })], P856: [claim('https://www.example.org/en/'), claim('http://example.org/'), claim('https://www.example.org/'), claim('https://example.org/?lang=es'), claim('https://another.example.org/')] } }
  const request = vi.fn<typeof fetch>(async raw => Response.json(new URL(String(raw)).searchParams.get('action') === 'wbsearchentities'
    ? { search: [{ label: 'Example', id: 'Q1' }, { label: 'Example', id: 'Q2' }] }
    : { entities: { Q1: entity, Q2: entity } }))
  const { suggestions } = await discoverProfileWebsite({ name: 'Example', entityType: 'company' }, request)
  expect(suggestions.map(item => [item.sourceUrl.split('/').at(-1), item.url])).toEqual([
    ['Q1', 'https://www.example.org/'], ['Q1', 'https://another.example.org/'],
    ['Q2', 'https://www.example.org/'], ['Q2', 'https://another.example.org/'],
  ])
})

it('resolves a literary figure by type and leaves two matching characters unresolved', async () => {
  const search = [{ id: 'Q1', label: 'Vale', description: 'fictional character from a novel' },
    { id: 'Q2', label: 'Vale', description: 'film about a fictional character' }]
  const claims = (type: string) => ({ claims: { P31: [claim({ id: type })] } })
  const entities = { Q1: claims('Q3658341'), Q2: claims('Q11424') }
  const request: typeof fetch = async url => Response.json(new URL(String(url)).searchParams.get('action') === 'wbsearchentities' ? { search } : { entities })
  expect(await discoverThinkerPortrait('Vale', request)).toMatchObject({ wikidataId: 'Q1' })
  entities.Q2 = claims('Q95074')
  expect(await discoverThinkerPortrait('Vale', request)).toBeNull()
})

it('retains verified identity aliases even when no portrait is available', async () => {
  const request = vi.fn<typeof fetch>(async url => {
    const params = new URL(String(url)).searchParams
    return Response.json(params.get('action') === 'wbsearchentities'
      ? { search: [{id:'Q8011',label:'Avicenna',match:{text:'Ibn Sina'},description:'Persian philosopher and physician'}] }
      : { entities: {Q8011: {labels:{en:{value:'Avicenna'}},aliases:{en:[{value:'Ibn Sina'},{value:'Ibn Sīnā'}]},claims:{P31:[claim({id:'Q5'})]}}} })
  })
  expect(await discoverThinkerPortrait('Ibn Sina',request)).toMatchObject({wikidataId:'Q8011',canonicalName:'Avicenna',aliases:['Ibn Sina','Ibn Sīnā']})
})

const hempel = 'Carl Gustav Hempel'
const photoUrl = 'https://upload.wikimedia.org/wikipedia/en/b/ba/Carl_Gustav_Hempel.jpg'
function encyclopediaLookup(source: string, id = 'Q61885', missingCommons = false) {
  return vi.fn<typeof fetch>(async raw => {
    const url = new URL(String(raw))
    if (url.searchParams.get('action') === 'wbsearchentities')
      return Response.json({search:[{id:'Q61885',label:hempel,description:'German philosopher'}]})
    if (url.searchParams.get('action') === 'wbgetentities') {
      expect(url.searchParams.get('ids')).toBe('Q61885')
      expect(url.searchParams.get('sitefilter')).toBe('enwiki')
      return Response.json({entities:{Q61885:{
        labels:{en:{value:hempel}},descriptions:{en:{value:'German philosopher'}},
        claims:{P31:[claim({id:'Q5'})],P18:missingCommons ? [claim('Old.jpg')] : []},
        sitelinks:{enwiki:{title:hempel}}
      }}})
    }
    if (url.href === 'https://en.wikipedia.org/api/rest_v1/page/summary/Carl_Gustav_Hempel') {
      return Response.json({type:'standard',namespace:{id:0},wikibase_item:id,thumbnail:{source}})
    }
    if (url.pathname.includes('250px-Old.jpg')) return new Response(null,{status:404})
    const sharp = (await import('sharp')).default
    const image = await sharp({create:{width:24,height:36,channels:3,background:'gray'}}).jpeg().toBuffer()
    return new Response(new Uint8Array(image))
  })
}

it('fills a missing Commons portrait from the linked biography and preserves its source', async () => {
  const request = encyclopediaLookup(photoUrl+'?utm_source=example')
  const result = await discoverThinkerPortrait(hempel,request,'Q61885')
  expect(result).toMatchObject({wikidataId:'Q61885',portrait:expect.stringMatching(/^data:image\/webp;base64,/),
    source:'https://en.wikipedia.org/wiki/File:Carl_Gustav_Hempel.jpg'})
  expect(request).toHaveBeenCalledTimes(3)
  expect(request).toHaveBeenLastCalledWith(photoUrl,expect.objectContaining({redirect:'error'}))
})

it('can recover a 404 for the regular image using the linked article thumbnail', async () => {
  const request = encyclopediaLookup('https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Carl_Hempel.jpg/330px-Carl_Hempel.jpg','Q61885',true)
  expect(await discoverThinkerPortrait(hempel,request)).toMatchObject({source:'https://commons.wikimedia.org/wiki/File:Carl_Hempel.jpg'})
})

it.each([
  [photoUrl,'Q123'],
  [photoUrl.replace('upload.wikimedia.org','upload.wikimedia.org.example.com'),'Q61885'],
  [photoUrl.replace('Carl_Gustav_Hempel','Book_cover_Hempel'),'Q61885'],
  [photoUrl.replace('Hempel','Someone'),'Q61885'],
])('rejects unrelated or untrusted photos without losing the identity (%s, %s)', async (url,id) => {
  const request = encyclopediaLookup(url,id)
  const match = await discoverThinkerPortrait(hempel,request,'Q61885')
  expect(match).toMatchObject({wikidataId:'Q61885'})
  expect(match).not.toHaveProperty('portrait')
  expect(request).toHaveBeenCalledTimes(2)
})

it('does not use the portrait when a stored ID conflicts with the name', async () => {
  const request = encyclopediaLookup(photoUrl)
  expect(await discoverThinkerPortrait('Nelson Goodman',request,'Q61885')).toBeNull()
  expect(request).toHaveBeenCalledTimes(1)
})
