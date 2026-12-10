import { useEffect, useRef, useState } from 'react'
import { Camera, CircleNotch } from '@phosphor-icons/react'
import { retainCrmPortrait } from './commentMedia.ts'
import { crmCommand, crmMessage } from './client.ts'
import { OrganizationMark } from './CompanyProfile.tsx'
import type { CrmCompany } from './types.ts'

interface CompanyPortraitEditorProps {
  company: CrmCompany
  disabled: boolean
  onChanged: () => void
  compact?: boolean
}

export function CompanyPortraitEditor({ company, disabled, onChanged, compact = false }: CompanyPortraitEditorProps) {
  const file = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController | null>(null)
  const [stage, setStage] = useState(''), [error, setError] = useState('')
  const label = company.logoAssetId ? 'Change company picture' : 'Add company picture'
  useEffect(() => {
    setStage('')
    setError('')
    return () => { request.current?.abort(); request.current = null }
  }, [company.id])

  async function upload(chosen?: File) {
    if (!chosen || disabled || request.current) return
    const operation = new AbortController()
    request.current = operation
    setStage('Reading picture…')
    setError('')
    try {
      const image = await retainCrmPortrait(chosen, { shouldWrite: () => !operation.signal.aborted })
      if (operation.signal.aborted) return
      setStage('Saving picture…')
      await crmCommand({ operation: 'update', collection: 'companies', id: company.id, expectedRecordRevision: company.revision, patch: { logoAssetId: image.assetId } })
      if (!operation.signal.aborted) onChanged()
    } catch (cause) {
      if (!operation.signal.aborted) setError(crmMessage(cause))
    } finally {
      if (request.current === operation) {
        request.current = null
        setStage('')
      }
    }
  }

  return <div className={`crm-company-picture${compact ? ' is-compact' : ''}`}>
    {!compact && <OrganizationMark company={company} name={company.name} size={44} />}
    <button type="button" className="crm-button" aria-label={label} title={label} aria-busy={!!stage} disabled={disabled || !!stage} onClick={() => file.current?.click()}>
      {compact ? <>
        <OrganizationMark company={company} name={company.name} size={40} />
        {stage ? <CircleNotch size={16} className="crm-portrait-progress" aria-hidden="true" /> : <Camera size={16} aria-hidden="true" />}
      </> : stage || label}
    </button>
    <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif,image/avif" aria-label="Company picture file" onChange={event => {
      const chosen = event.target.files?.[0]
      event.target.value = ''
      void upload(chosen)
    }} />
    <span className="knowledge-sr-only" role="status">{stage}</span>
    {error && <small role="alert">{error}</small>}
  </div>
}
