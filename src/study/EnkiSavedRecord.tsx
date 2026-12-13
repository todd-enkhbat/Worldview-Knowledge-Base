import actionMenuStyles from '../../extensions/worldview-reader/action-menu.css?inline'
import richTextStyles from '../crm/richText.css?inline'
import { useEffect, useRef } from 'react'
import { mountOrganizationEditor, type ReaderRecord } from '../../extensions/worldview-reader/organization-ui.js'
import readerStyles from '../../extensions/worldview-reader/popup.css?inline'
import type { ProfileBridge } from './EnkiPerson.tsx'

const styles = readerStyles.slice(readerStyles.search(/#organization-editor\s*\{/))

export function EnkiSavedRecord({ bridge, previewId, entityType }: {
  bridge: ProfileBridge; previewId: string; entityType: 'person' | 'company'
}) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!host.current || !bridge.organization) return
    const suggestedCompanies = new Map<string, { id: string; logoAssetId?: string | null }>()
    let model: ReaderRecord | undefined
    const savedImage = async (assetId: string) => {
      if (!/^crm-avatar-[a-f0-9]{64}$/.test(assetId)) throw Error('Invalid saved image.')
      const response = await fetch('/api/blobs/' + encodeURIComponent(assetId), {
        headers: { 'x-wv-client': 'enki-record' }, signal: AbortSignal.timeout(8000),
      })
      if (!response.ok) throw Error('The saved image could not be loaded.')
      const blob = await response.blob()
      if (!blob || !['image/png', 'image/jpeg', 'image/webp'].includes(blob.type)) throw Error('No supported image.')
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(Error('The image could not be read.'))
        reader.readAsDataURL(blob)
      })
    }
    const request = async (fields: Record<string, unknown>): Promise<ReaderRecord> => {
      if (fields.action === 'people-portraits' && Array.isArray(fields.personIds)) {
        const ids = new Set(fields.personIds)
        const portraits: Record<string, string> = Object.create(null)
        await Promise.all((model?.people ?? []).filter(person => ids.has(person.id)).map(async person => {
          if (person.avatarAssetId) {
            const image = await savedImage(person.avatarAssetId).catch(() => null)
            if (image) portraits[person.id] = image
          }
        }))
        return { record: {}, portraits }
      }
      if (fields.action === 'organization-logo') {
        const company = model?.connections?.find(company => company.id === fields.companyId) ?? suggestedCompanies.get(String(fields.companyId))
        if (!company?.logoAssetId) throw Error('No saved logo.')
        return { record: {}, logo: await savedImage(company.logoAssetId) }
      }
      const updated = await bridge.organization!(previewId, fields)
      if (Array.isArray(updated.suggestions)) for (const company of updated.suggestions) { if (company && typeof company.id === 'string' && typeof company.logoAssetId === 'string') suggestedCompanies.set(company.id, company) }
      if ('record' in updated) model = updated
      return updated
    }
    const open = (type: 'person' | 'company', id: string) => {
      if (bridge.openLinkedRecord) void bridge.openLinkedRecord(previewId, type, id)
    }
    return mountOrganizationEditor(host.current, {
      actionHost: host.current.closest('.enki-profile')?.querySelector<HTMLElement>('.enki-record-actions'),
      async searchMentions(query, signal) {
        const groups = await Promise.all((['people', 'companies'] as const).map(async collection => {
          const response = await fetch('/api/crm/' + collection + '?limit=8&q=' + encodeURIComponent(query), { signal, headers: { 'x-wv-client': 'enki-record' } })
          if (!response.ok) throw Error('CRM search unavailable')
          const { rows } = await response.json()
          return rows.map((row: { id: string; fullName: string; name: string }) => ({
            kind: collection === 'people' ? 'Person' : 'Company', label: collection === 'people' ? row.fullName : row.name,
            href: location.origin + '/#/people?' + (collection === 'people' ? 'person=' : 'tab=companies&company=') + encodeURIComponent(row.id),
          }))
        }))
        return groups.flat()
      },
      request, entityType, personLink: id => open('person', id), companyLink: id => open('company', id), onChange() {},
    })
  }, [bridge, previewId, entityType])
  return <div className="enki-saved-record">
    <style>{styles + richTextStyles + actionMenuStyles}</style>
    <div id="organization-editor" ref={host} />
  </div>
}
