import { companyNameSimilarity } from './crmCompanyNames.ts'
import { findCompanyMatches, selectedCompanyMatch } from './crmCompanyMatches.ts'
import { selectedWikidataProfile } from './crmProfileDiscovery.ts'
import { CrmProfileMedia } from './crmProfileMedia.ts'
import { findCompanyArtwork } from './companyArtwork.ts'
import type { CrmAffiliation, CrmCompany, CrmPerson } from '../src/crm/types.ts'
import { createHash } from 'node:crypto'
import { CrmProfileCapture } from './crmProfileCapture.ts'
import { companyPageNames, profileFromHtml } from './crmProfileExtract.ts'
import { fetchProfileResource, publicProfileUrl } from './crmProfileMedia.ts'
import { CrmError } from './crmStore.ts'
import { entityUrl } from './crmProfileCapture.ts'
import type { WorldDb } from './worldDb.ts'
import type { CapturedProfileData } from '../src/crm/profileCaptureTypes.ts'
import { normalizeEmail, normalizePhone } from '../src/crm/model.ts'

const keyName = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase().replace(/\s+/g, ' ')
const empty = (value: unknown) => value == null || value === '' || Array.isArray(value) && !value.length
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value) ?? '').digest('hex')
const socialHost = /(?:^|\.)(?:linkedin\.com|facebook\.com|instagram\.com|x\.com|twitter\.com|folk\.app|whatsapp\.com)$/i
const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
const host = (href: string) => new URL(href).hostname.replace(/^www\./, '').toLowerCase()

export function readerEnrichmentEvidence(record: Record<string, unknown>) {
  const entries = object(record.readerEnrichment) ? record.readerEnrichment : {}
  return Object.fromEntries(Object.entries(entries).flatMap(([field, raw]) => {
    if (!object(raw) || raw.digest !== digest(record[field]) || typeof raw.url !== 'string' || typeof raw.provider !== 'string') return []
    return [[field, { url: raw.url, provider: raw.provider }]]
  }))
}

/** Only facts declared by the matching organization's own structured profile. */
function publicCompanyFacts(html: string, url: string, name: string) {
  const candidates: Record<string, unknown>[] = []
  function visit(value: unknown, depth = 0) {
    if (depth > 5) return
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 30)) visit(item, depth + 1)
      return
    }
    if (!object(value)) return
    const types = [value['@type']].flat().map(type => String(type).replace(/^https?:\/\/schema\.org\//i, ''))
    const official = publicProfileUrl(value.url, url)
    if (types.some(type => ['Organization','Corporation','EducationalOrganization','CollegeOrUniversity','School','LocalBusiness'].includes(type)) &&
        typeof value.name === 'string' && keyName(value.name) === keyName(name) && official && host(official) === host(url)) candidates.push(value)
    visit(value['@graph'], depth + 1)
    visit(value.mainEntity, depth + 1)
  }
  for (const [, script] of [...html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].slice(0, 12)) {
    if (script.length <= 65536) try { visit(JSON.parse(script)) } catch { /* Structured data is optional. */ }
  }
  if (candidates.length !== 1) return {}
  const declared = candidates[0]
  const date = typeof declared.foundingDate === 'string' ? declared.foundingDate.match(/^(\d{4})(?:-\d\d(?:-\d\d)?)?$/)?.[1] : undefined
  const number = object(declared.numberOfEmployees) ? declared.numberOfEmployees : { value: declared.numberOfEmployees }
  const employee = (value: unknown) => typeof value === 'string' && /^\d{1,9}$/.test(value) || typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 1e9 ? String(value) : ''
  const min = employee(number.minValue), max = employee(number.maxValue)
  const employeeRange = employee(number.value) || (min && max && Number(min) <= Number(max) ? min + '–' + max : '')
  const addresses = [declared.address].flat().slice(0, 8).map(address => {
    if (typeof address === 'string') return address.trim().slice(0, 500)
    if (!object(address)) return ''
    return ['streetAddress','addressLocality','addressRegion','postalCode','addressCountry'].map(key => address[key]).filter((value): value is string => typeof value === 'string' && !!value.trim()).join(', ').slice(0, 500)
  }).filter(Boolean)
  return { ...(date && Number(date) > 0 ? { foundationYear: Number(date) } : {}), employeeRange, addresses }
}

export async function enrichReaderRecord(db: WorldDb, blobDir: string, type: 'company' | 'person', id: string, requestId: unknown, now: number, current: () => void, changed: () => void, options: { visibleProfile?: unknown; selectionToken?: unknown; matchQuery?: unknown; fetch?: typeof fetch } = {}) {
  if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(requestId)) throw new CrmError('Start a new enrichment request.')
  const collection = type === 'company' ? 'companies' : 'people'
  let initial = db.crm.get(collection, id)
  if (!initial || initial.archivedAt !== null || initial.mergedIntoId) throw new CrmError('This saved profile is unavailable.', 409)
  if (options.matchQuery !== undefined) {
    if (type !== 'company' || typeof options.matchQuery !== 'string') throw new CrmError('Enter a company name to search.')
    return { fields: [] as string[], sources: [], status: 'needs-match', ...await findCompanyMatches(db, initial as CrmCompany, current, options.fetch, options.matchQuery) }
  }
  if (type !== 'company' && options.selectionToken !== undefined) throw new CrmError('Choose a company record for this match.')
  const chosen = options.selectionToken !== undefined ? selectedCompanyMatch(db, initial as CrmCompany, options.selectionToken) : undefined
  const name = String(type === 'company' ? initial.name : initial.fullName || [initial.firstName, initial.lastName].filter(Boolean).join(' '))
  const patch: Record<string, unknown> = {}, evidence: Record<string, { provider: string; url: string; at: number; digest: string }> = {}
  let portrait: { url: string; source: string } | undefined
  const sources: Array<{ provider: string; status: string; url?: string }> = []

  const capture = new CrmProfileCapture({ db, store: db.crm, blobDir })
  const original = initial
  let openDraftId: string | undefined
  if (options.visibleProfile !== undefined) {
    const page = options.visibleProfile
    if (type !== 'person' || !object(page) || !object(page.profile) || page.profile.entityType !== 'person' ||
        typeof page.profile.name !== 'string' || keyName(page.profile.name) !== keyName(name) || typeof page.url !== 'string') {
      throw new CrmError('The open profile does not match this contact. Reopen the contact in Reader.', 409)
    }
    const key = entityUrl(page.url, 'person')
    const urls = [...initial.urls, ...initial.sourceRefs.filter(ref => ref.provider === 'profile-capture').map(ref => ref.url || ref.externalId)]
    if (!key || !urls.some(url => entityUrl(url, 'person') === key)) throw new CrmError('The open profile belongs to a different contact.', 409)
    const draft = await capture.stage({ ...page, requestId: requestId + ':visible' }, { authorize: current })
    current()
    if (draft.targetId !== id || draft.status === 'dismissed' || draft.matches.length !== 1 || draft.matches[0].id !== id) {
      throw new CrmError('Review the matching contact in People before enriching from this profile.', 409)
    }
    if (draft.status === 'pending') {
      // Attach the verified original. The common enrichment pass fills missing
      // fields with evidence and reconciles affiliations from this same source.
      await capture.apply(draft.id, { requestId: requestId + ':attach', targetId: id, expectedRecordRevision: initial.revision, fields: ['urls'] }, { authorize: current })
      changed()
    }
    current()
    const attached = db.crm.get(collection, id)
    if (!attached || attached.archivedAt !== null || attached.mergedIntoId) throw new CrmError('The contact changed. Reopen it before enriching.', 409)
    initial = attached
    openDraftId = draft.id
  }
  const verifiedRoles: CrmAffiliation[] = []

  function applyProfile(profile: CapturedProfileData, url: string, provider: string, extra: Record<string, unknown> = {}) {
    if (profile.entityType !== type || (chosen ? companyNameSimilarity(chosen.name, profile.name) !== 1 : keyName(name) !== keyName(profile.name))) return false
    const photo = profile.images?.find(image => image.isProfile && keyName(image.subjectName || '') === keyName(profile.name))
    if (photo && !portrait) portrait = { url: photo.url, source: url }
    const additions: Record<string, unknown> = {
      ...extra, description: profile.description, location: profile.location,
      emails: strings(profile.emails).map(normalizeEmail).filter(item => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item) && (type === 'company' || !/^(?:info|contact|sales|support|hello|office|careers|jobs|press|team|admin)@/.test(item))).slice(0, 24),
      phones: strings(profile.phones).filter(item => /\d{7}/.test(normalizePhone(item))).slice(0, 24),
      urls: [...new Set(strings(profile.urls).flatMap(url => publicProfileUrl(url) || []))].slice(0, 24),
      ...(type === 'company' ? { industry: profile.industry, tagline: profile.headline } : { jobTitle: profile.affiliations?.find(row => row.kind === 'employment' && row.current)?.role || profile.headline }),
    }
    if (type === 'person' && empty(initial?.companyIds)) {
      const organizations = profile.affiliations?.filter(row => row.kind === 'employment' && row.current) ?? []
      const companies = organizations.flatMap(row => {
        const link = row.organizationUrl && entityUrl(row.organizationUrl, 'company')
        const matches = db.crm.rows('companies', false).filter(company =>
          link ? company.urls.some(href => entityUrl(href, 'company') === link) : keyName(company.name) === keyName(row.organization))
        return matches.length === 1 ? [matches[0].id] : []
      })
      additions.companyIds = [...new Set(companies)]
    }
    for (const [field, raw] of Object.entries(additions)) {
      const value = typeof raw === 'string' ? raw.trim() : raw
      if (!empty(initial?.[field]) || !empty(patch[field]) || empty(value)) continue
      patch[field] = value
      evidence[field] = { provider, url, at: now, digest: digest(value) }
    }
    return true
  }

  if (chosen?.source === 'Wikidata') {
    const catalog = await selectedWikidataProfile(chosen.sourceUrl, chosen.website, chosen.name, type, options.fetch)
    current()
    applyProfile(catalog.profile, catalog.url, 'Wikidata')
    sources.push({ provider: 'Wikidata', status: 'Selected company verified', url: catalog.url })
  }
  let retained = 0
  const captureIds = [...new Set([openDraftId, ...strings(initial.profileCaptureIds).reverse()].filter((key): key is string => !!key))]
  for (const id of captureIds.slice(0, 8)) {
    let draft
    try { draft = capture.detail(id) } catch { continue }
    if (draft.targetId !== initial.id || draft.status !== 'accepted') continue
    const provider = id === openDraftId ? 'Open profile' : 'Saved profile'
    if (applyProfile(draft.profile, draft.source.url, provider)) {
      retained++
      if (type === 'person' && (!openDraftId || id === openDraftId)) {
        const existing = (initial as CrmPerson).affiliations ?? []
        for (const row of draft.profile.affiliations) {
          const same = [...existing, ...verifiedRoles].some(saved => saved.id === row.id ||
            saved.kind === row.kind && keyName(saved.organization) === keyName(row.organization) &&
            (row.kind === 'education' ? (!row.degree || saved.degree === row.degree) : saved.current === row.current && (!row.role || saved.role === row.role)) &&
            (!row.startDate || !saved.startDate || saved.startDate === row.startDate))
          if (!same) verifiedRoles.push(row)
        }
      }
    }
  }
  if (openDraftId) sources.push({ provider: 'Open profile', status: 'Checked', url: (options.visibleProfile as { url: string }).url })
  if (verifiedRoles.length) {
    patch.affiliations = [...((initial as CrmPerson).affiliations ?? []), ...verifiedRoles]
    patch.companyIds ??= (initial as CrmPerson).companyIds
  }
  sources.push({ provider: 'Saved profile', status: retained ? 'Checked' : 'No confirmed capture' })
  const stored = [...strings(initial.urls), ...(type === 'company' && typeof initial.domain === 'string' && initial.domain ? [initial.domain.includes('://') ? initial.domain : 'https://' + initial.domain] : [])]
  const site = chosen?.website || stored.map(value => publicProfileUrl(/^https?:\/\//i.test(value) ? value : 'https://' + value)).find(url => url && !socialHost.test(host(url)))
  const searchable = ['description', 'location', 'emails', 'phones', 'urls', ...(type === 'company' ? ['industry', 'tagline', 'foundationYear', 'employeeRange', 'addresses'] : ['jobTitle', 'companyIds'])]
  if (site && (chosen || empty(initial[type === 'company' ? 'logoAssetId' : 'avatarAssetId']) || searchable.some(field => empty(initial[field]) && empty(patch[field])))) {
    try {
      const result = await fetchProfileResource(site, { current, ...(options.fetch ? { fetch: options.fetch } : {}) })
      current()
      const html = new TextDecoder().decode(result.bytes)
      let profile: CapturedProfileData
      const expected = chosen?.name || name
      try { profile = profileFromHtml(html, result.url, type === 'company' ? expected : undefined, type === 'company' ? { url: site, labels: { en: expected } } : undefined).profile }
      catch (cause) {
        const declared = chosen && companyPageNames(html).find(label => companyNameSimilarity(label, chosen.name) === 1)
        if (!declared) throw cause
        profile = profileFromHtml(html, result.url, declared, { url: site, labels: { en: declared } }).profile
      }
      if (type === 'company') {
        profile.emails = [...new Set([...(profile.emails || []), ...Array.from(html.matchAll(/href=["']mailto:([^"'?<>\s]+)(?:\?[^"']*)?["']/gi), hit => hit[1])])]
        profile.phones = [...new Set([...(profile.phones || []), ...Array.from(html.matchAll(/href=["']tel:(\+[^"'<>]+)["']/gi), hit => hit[1])])]
      }
      const matched = host(site) === host(result.url) && /html/i.test(result.contentType) && applyProfile(profile, result.url, 'Public website', type === 'company' ? publicCompanyFacts(html, result.url, profile.name) : {})
      if (matched && type === 'company' && empty(initial.domain)) { patch.domain = host(result.url); evidence.domain = { provider: 'Public website', url: result.url, at: now, digest: digest(patch.domain) } }
      sources.push({ provider: 'Public website', status: matched ? 'Verified' : 'Could not verify the profile', url: result.url })
    } catch {
      current()
      sources.push({ provider: 'Public website', status: 'Unavailable' })
    }
  } else sources.push({ provider: 'Public website', status: site ? 'Fields already filled' : 'No official website saved' })

  if (chosen) {
    if (!sources.some(source => source.provider === 'Public website' && source.status === 'Verified' || source.provider === 'Wikidata' && source.status === 'Selected company verified')) throw new CrmError('The selected website could not be verified. Search again or check the website in Sources.', 422)
    const urls = [...new Set([...strings(initial.urls), ...strings(patch.urls), chosen.website])]
    if (JSON.stringify(urls) !== JSON.stringify(initial.urls)) { patch.urls = urls; evidence.urls = { provider: chosen.source, url: chosen.sourceUrl, at: now, digest: digest(urls) } }
    if (empty(initial.domain)) { patch.domain = host(chosen.website); evidence.domain = { provider: chosen.source, url: chosen.sourceUrl, at: now, digest: digest(patch.domain) } }
  }
  current()
  const latest = db.crm.get(collection, id)
  if (!latest || latest.archivedAt !== null || latest.mergedIntoId || latest.revision !== initial.revision) throw new CrmError('The record changed during enrichment. Try again from the latest details.', 409)
  const fields = Object.keys(patch).filter(field => digest(patch[field]) !== digest(initial[field]))
  if (fields.length) {
    const result = db.crm.command({
      requestId: 'reader-enrich:' + requestId, operation: 'update', collection, id,
      expectedRecordRevision: latest.revision,
      patch: { ...patch, readerEnrichment: { ...(object(latest.readerEnrichment) ? latest.readerEnrichment : {}), ...evidence } },
    }, 'reader-enrichment')
    if (!result.replayed) changed()
  }
  if (!fields.includes('urls') && digest(original.urls) !== digest(initial.urls)) fields.push('urls')
  const media = new CrmProfileMedia({ db, store: db.crm, blobDir })
  if (empty(initial[type === 'company' ? 'logoAssetId' : 'avatarAssetId'])) {
    try {
      if (!portrait && type === 'company' && site && sources.some(source => source.provider === 'Public website' && source.status === 'Verified')) {
        const artwork = await findCompanyArtwork({ ...initial, domain: host(site) } as CrmCompany, current)
        if (artwork?.icons[0]) portrait = { url: artwork.icons[0], source: artwork.site }
      }
      if (portrait) {
        const status = await media.saveProfileImage(type, id, portrait.url, portrait.source, requestId + ':portrait', current)
        if (status === 'saved') { fields.push(type === 'company' ? 'logoAssetId' : 'avatarAssetId'); changed() }
        sources.push({ provider: 'Profile picture', status: status === 'saved' ? 'Saved from source' : status === 'kept' ? 'Existing picture kept' : 'No usable image' })
      } else sources.push({ provider: 'Profile picture', status: 'No verified picture found. Upload one or capture its source profile.' })
    } catch { current(); sources.push({ provider: 'Profile picture', status: 'Image unavailable. You can upload a picture.' }) }
  }
  if (type === 'company' && !chosen && (!site || !sources.some(source => source.provider === 'Public website' && ['Verified', 'Fields already filled'].includes(source.status)))) {
    const lookup = await findCompanyMatches(db, db.crm.get('companies', id)! as CrmCompany, current, options.fetch)
    return { fields, sources, status: 'needs-match', ...lookup }
  }
  const labels: Record<string, string> = { affiliations: 'affiliations', companyIds: 'company links', emails: 'email addresses', phones: 'phone numbers', urls: 'profile links', jobTitle: 'job title', avatarAssetId: 'profile photo', logoAssetId: 'company logo' }
  const affiliations = [...new Set(verifiedRoles.filter(row => row.current || row.kind === 'education').map(row => row.organization))]
  const otherFields = fields.filter(field => !affiliations.length || !['affiliations','companyIds'].includes(field))
  const updates = [affiliations.length ? 'Added ' + affiliations.join(', ') + ' to affiliations.' : '', otherFields.length ? 'Updated ' + otherFields.map(field => labels[field] ?? field).join(', ') + '.' : ''].filter(Boolean)
  const message = fields.length ? updates.join(' ') :
    openDraftId ? 'Checked the open profile. No new verified details to add.' :
    !retained && !site ? 'Open this person’s profile in Reader or add their website to enrich this contact.' :
    sources.some(source => source.status === 'Unavailable') ? 'The website was unavailable. Try Enrich again.' :
    'No new verified details in the available sources.'
  return { fields, sources, message, status: fields.length ? 'updated' : 'unchanged' }
}
