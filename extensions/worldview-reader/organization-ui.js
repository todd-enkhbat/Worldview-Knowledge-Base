import { bindActionMenu, createActionTrigger } from './action-menu.js'
import { mountCrmEditor, renderCrmText, resolveCrmNoteMentions } from './rich-text.js'
import { renderReaderEvents } from './reader-events-ui.js'

const personFields = [
  ['fullName','Name'], ['firstName','First name'], ['lastName','Last name'], ['jobTitle','Job title'], ['status','Status'],
  ['emails','Email addresses','list'], ['phones','Phone numbers','list'], ['location','Location'], ['addresses','Addresses','list'],
  ['urls','Websites & profiles','list'], ['description','Description','long'], ['tags','Tags','list'],
]
const fields = [
  ['name', 'Name'], ['status', 'Status'], ['organizationType', 'Organization type', 'type'],
  ['emails', 'Email addresses', 'list'], ['phones', 'Phone numbers', 'list'],
  ['location', 'Location'], ['addresses', 'Addresses', 'list'],
  ['urls', 'Websites & profiles', 'list'], ['domain', 'Website domain'], ['description', 'Description', 'long'], ['tagline', 'Tagline'],
  ['industry', 'Industry'], ['employeeRange', 'Employee range'], ['foundationYear', 'Foundation year', 'number'],
  ['fundingRaised', 'Funding raised', 'number'], ['lastFundingDate', 'Last funding date', 'date'], ['tags', 'Tags', 'list'],
]
const displayDate = value => value ? new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium' }) : ''
const pretty = value => typeof value === 'string' || typeof value === 'number' ? String(value) :
  value && typeof value === 'object' ? String(value.label ?? value.name ?? value.value ?? value.address ?? value.formattedAddress ?? '') : ''
const inputValue = (value, kind) => {
  if (kind === 'list') return (Array.isArray(value) ? value : [value]).map(pretty).filter(Boolean).join('\n')
  if (kind === 'date') {
    const date = typeof value === 'number' ? value : Date.parse(pretty(value))
    return Number.isFinite(date) ? new Date(date).toISOString().slice(0, 10) : ''
  }
  return pretty(value)
}

export function mountOrganizationEditor(host, { request, searchMentions, personLink, companyLink, onChange, actionHost, entityType = 'company' }) {
  const eventState = { attached: new Set() }
  const editors = new Map(), menuBindings = new Map()
  const rowMenu = (target, title, items, pane = 'Details') => {
    const trigger = createActionTrigger(target.ownerDocument)
    target.append(trigger)
    const dispose = bindActionMenu({ target, trigger, label: title, items })
    menuBindings.set(pane, [...(menuBindings.get(pane) || []), dispose])
    return trigger
  }
  const registerEditor = (title, editor) => { const values = editors.get(title) || []; values.push(editor); editors.set(title, values) }
  const clearEditors = title => { for (const dispose of menuBindings.get(title) || []) dispose(); menuBindings.delete(title); for (const editor of editors.get(title) || []) editor.destroy(); editors.delete(title) }
  const person = entityType === 'person'
  const sections = ['Details', person ? 'Connections' : 'People', 'Interactions', 'Notes', 'Tasks', 'History']
  const doc = host.ownerDocument
  const node = (tag, text = '') => {
    const item = doc.createElement(tag)
    item.textContent = text
    return item
  }
  const button = (title, click) => {
    const item = node('button', title)
    item.type = 'button'
    if (click) item.addEventListener('click', click)
    return item
  }
  const organizationIdentity = (name, detail, logo, open, company) => {
    const row = node(open ? 'button' : 'div')
    if (open) {
      row.type = 'button'
      row.addEventListener('click', open)
    }
    row.className = 'reader-company-identity'
    const mark = node('span', name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase())
    mark.className = 'reader-company-mark'
    mark.setAttribute('aria-hidden', 'true')
    try {
      const url = new URL(logo)
      if (url.protocol === 'https:' && !url.username && !url.password) {
        const image = node('img')
        image.alt = ''
        image.loading = 'lazy'
        image.referrerPolicy = 'no-referrer'
        image.addEventListener('error', () => image.remove())
        image.src = url.href
        mark.append(image)
      }
    } catch { /* Initials keep organizations recognizable without an image. */ }
    if (company?.logoAssetId) {
      void request({ action: 'organization-logo', companyId: company.id }).then(result => {
        if (!live || !/^data:image\/(png|jpeg|webp);base64,/.test(result.logo || '')) return
        const image = node('img')
        image.alt = ''
        image.src = result.logo
        image.addEventListener('error', () => image.remove())
        mark.replaceChildren(image)
      }).catch(() => {})
    }
    const copy = node('span')
    copy.className = 'reader-company-copy'
    copy.append(node('strong', name))
    if (detail) copy.append(node('small', detail))
    row.append(mark, copy)
    return row
  }
  const options = (select, values) => {
    for (const [value, label] of values) {
      const option = node('option', label)
      option.value = value
      select.append(option)
    }
  }
  const field = (form, label, kind = 'text') => {
    const wrap = node('label', label)
    const control = node(kind === 'long' || kind === 'list' ? 'textarea' : kind === 'select' ? 'select' : 'input')
    if (control.tagName === 'INPUT') control.type = kind
    if (control.tagName === 'TEXTAREA') control.rows = kind === 'list' ? 2 : 3
    wrap.append(control)
    form.append(wrap)
    return control
  }
  const submit = (form, title, callback) => {
    const control = button(title)
    control.type = 'submit'
    form.append(control)
    form.addEventListener('submit', event => { event.preventDefault(); void callback() })
    return control
  }
  const addMeta = (where, text) => { if (text) where.append(node('small', text)) }
  const pending = new Map()
  let model, active = 'Details', busy = false, live = true, editing = false, inlineActive = null
  const status = node('p')
  status.setAttribute('role', 'status'); status.className = 'reader-record-status'
  const toolbar = node('div')
  toolbar.className = 'reader-record-tools'
  const profileUpdate = actionHost?.querySelector('.enki-text-action, #update-profile')
  profileUpdate?.classList.add('reader-profile-update')
  const enrichContact = person ? button('Enrich', () => void run({ action: 'enrich' }, '', active)) : null
  if (enrichContact) {
    enrichContact.className = 'reader-enrich-contact'
    enrichContact.title = 'Fill missing contact details from available sources'
    enrichContact.disabled = true
    if (actionHost) actionHost.prepend(enrichContact)
    else toolbar.append(enrichContact)
  }
  const deleteRecord = createActionTrigger(doc)
  const deleteOrRestore = () => {
    if (!model || busy || inlineActive || editing) { status.textContent = 'Save or cancel your edits first.'; return }
    const remove = () => run({ action: model.deleted ? 'restore-record' : 'trash-record', revision: model.record.revision }, model.deleted ? 'Restored.' : 'Moved to CRM Trash. You can restore it here.', active)
    const count = (model.notes?.length || 0) + (model.interactions?.length || 0) + (model.people?.length || 0) + (model.tasks?.length || 0)
    if (!model.deleted && count > 10) {
      status.replaceChildren(node('span', 'This record has ' + count + ' linked items. Move it to Trash? Connected records and history stay saved. '), button('Cancel', () => { status.textContent = '' }), button('Move to Trash', () => void remove()))
    } else void remove()
  }
  const disposeRecordMenu = bindActionMenu({ target: host.closest('.enki-profile') || host, trigger: deleteRecord, label: person ? 'Contact actions' : 'Company actions', items: () => [
    ...(profileUpdate ? [{ label: 'Update from profile', disabled: busy || profileUpdate.disabled, run: () => profileUpdate.click() }] : []),
    ...(!person ? [{ label: 'Fill missing details', disabled: !model || busy || !!model.deleted, run: () => void run({ action: 'enrich' }, '', active) }] : []),
    { label: 'Edit details', disabled: !model || busy || !!model.deleted, run: () => { select('Details'); toolbar.querySelector('.reader-edit-details')?.click() } },
    { label: model?.deleted ? 'Restore from Trash' : person ? 'Delete contact' : 'Delete company', danger: !model?.deleted, disabled: !model || busy, run: deleteOrRestore },
  ] })
  deleteRecord.disabled = true
  toolbar.append(deleteRecord)
  const nav = node('nav')
  nav.className = 'organization-tabs'
  nav.setAttribute('aria-label', 'Organization sections')
  const panels = new Map()
  const tabs = sections.map(title => {
    const tab = button(title, () => select(title))
    const panel = node('section')
    panel.setAttribute('aria-label', title)
    panels.set(title, panel)
    nav.append(tab)
    return [title, tab]
  })
  host.replaceChildren(...(actionHost ? [] : [toolbar]), nav, status, ...panels.values())
  if (actionHost) actionHost.append(toolbar)

  function select(title) {
    if (inlineActive && title !== active) { status.textContent = 'Save or cancel your field edit first.'; inlineActive.querySelector('input,textarea')?.focus(); return }
    if (title !== active && !busy) status.textContent = ''
    active = title
    const edit = toolbar.querySelector('.reader-edit-details')
    if (edit) edit.hidden = title !== 'Details'
    for (const [key, tab] of tabs) {
      tab.setAttribute('aria-pressed', String(key === title))
      panels.get(key).hidden = key !== title
    }
    if (!panels.get(title).children.length && model) render(title)
  }

  async function run(payload, message, pane = active) {
    if (busy) return
    if (['remove-affiliation', 'delete-activity', 'trash-record'].includes(payload?.action) && (inlineActive || editing)) { status.textContent = 'Save or cancel your edits before deleting.'; return }
    if (payload?.action === 'review-education' && (inlineActive || editing)) {
      status.textContent = 'Save or cancel your edits before reviewing this school.'
      return
    }
    if (payload?.action === 'enrich' && (inlineActive || panels.get('Details').querySelector('.organization-details-form')?.dataset.dirty === 'true')) {
      select('Details')
      status.textContent = 'Save your edits before enriching this record.'
      return
    }
    busy = true
    if (enrichContact) {
      enrichContact.disabled = true
      if (payload?.action === 'enrich') enrichContact.textContent = 'Enriching…'
    }
    status.textContent = payload?.action === 'enrich' ? (person ? 'Checking profile details…' : 'Checking company sources…') : payload ? 'Saving…' : 'Opening saved record…'
    const panel = panels.get(pane)
    for (const editor of editors.get(pane) || []) editor.setDisabled(true)
    const controls = [...(payload?.action === 'enrich' ? host : panel).querySelectorAll('input,textarea,button,select')].filter(control => !control.disabled)
    for (const control of controls) control.disabled = true
    try {
      const key = payload && JSON.stringify(payload)
      if (key && !pending.has(key)) pending.set(key, crypto.randomUUID())
      const focusKey = inlineActive?.dataset.inlineKey
      const updated = await request(key ? { ...payload, requestId: pending.get(key) } : {})
      if (key) pending.delete(key)
      if (!live) return
      inlineActive = null
      model = updated
      // Older servers can return a retained banner and its generated company link.
      if (person && updated.affiliations) {
        const banner = role => !role.organizationUrl && /^(?:cover|background|profile) (?:image|photo|picture)$/i.test(role.organization.trim()) &&
          (role.evidence?.some(entry => entry.sourceRef?.provider === 'profile-capture') || /profile-displaybackgroundimage/i.test(role.organizationLogoUrl || ''))
        const roles = updated.affiliations.filter(role => !banner(role))
        const ids = new Set(updated.affiliations.filter(banner).map(role => role.organizationId).filter(Boolean))
        if (ids.size || roles.length !== updated.affiliations.length) model = { ...updated, affiliations: roles, connections: (updated.connections || []).filter(company => !ids.has(company.id) || roles.some(role => role.organizationId === company.id)) }
      }
      nav.hidden = !!model.deleted
      deleteRecord.setAttribute('aria-label', person ? 'Contact actions' : 'Company actions')
      if (payload?.action === 'link-event') eventState.attached.add(payload.eventId)
      for (const [title, tab] of tabs) {
        const key = title.toLowerCase()
        const count = model[key]?.length
        tab.textContent = typeof count === 'number' && title !== 'History' ? title + ' ' + count : title
        tab.setAttribute('aria-label', title)
      }
      onChange(model)
      const detailPanel = panels.get('Details')
      const savedForm = ['group', 'field'].includes(payload?.action) ? detailPanel.querySelector('.reader-details-editor') : null
      if (payload?.action === 'enrich') {
        const receipt = updated.enrichment
        const detailsForm = detailPanel.querySelector('.organization-details-form')
        if (detailsForm?.dataset.dirty === 'true' && receipt?.fields?.length) {
          detailPanel.prepend(node('p', 'The record updated while you were editing. Save or reopen Reader to review the latest details.'))
        } else if (detailsForm?.dataset.dirty !== 'true') render('Details')
        const summary = receipt?.message || (receipt?.fields?.length ? 'Filled ' + receipt.fields.length + ' missing ' + (receipt.fields.length === 1 ? 'field.' : 'fields.') : 'No new verified details in the available sources.')
        status.textContent = summary.replace('in Sources', 'in Edit details')
        if (receipt?.matches?.length) {
          const choices = node('section')
          choices.className = 'reader-company-matches'
          choices.setAttribute('aria-label', 'Choose company match')
          for (const match of receipt.matches) {
            const row = node('article'), identity = organizationIdentity(match.name, match.domain, match.logoUrl)
            row.append(identity)
            if (match.description) row.append(node('p', match.description))
            row.append(node('small', match.reason))
            const link = node('a', 'Source: ' + match.source)
            try { const href = new URL(match.sourceUrl); if (['http:', 'https:'].includes(href.protocol) && !href.username && !href.password) { link.href = href.href; link.target = '_blank'; link.rel = 'noreferrer'; row.append(link) } } catch { /* Keep an invalid source inert. */ }
            row.append(button('Use this company', () => void run({ action: 'enrich', selectionToken: match.token }, 'Company enriched.', 'Details')))
            choices.append(row)
          }
          detailPanel.prepend(choices)
          select('Details')
        }
      } else {
        const focusWasInPanel = panel.contains(doc.activeElement)
        render(pane)
        if (focusWasInPanel && pane === 'Interactions') panel.querySelector('.reader-event-search').focus()
        if (savedForm?.querySelector('form')?.dataset.dirty === 'true') detailPanel.querySelector('.reader-details-editor').replaceWith(savedForm)
        status.textContent = message
        if (model.undo) status.append(' ', button('Undo', () => void run(model.undo, 'Removal undone.', pane)))
        if (payload?.action === 'review-education') panel.querySelector('.crm-school-review summary, [data-inline-key="add-education"] button')?.focus()
        if (focusKey) [...panel.querySelectorAll('[data-inline-key]')].find(item => item.dataset.inlineKey === focusKey)?.querySelector('button')?.focus()
      }
    } catch (error) {
      if (!live) return
      status.textContent = error.message
      if (!model) panel.replaceChildren(button('Retry', () => void run(undefined, '', pane)))
    } finally {
      busy = false
      deleteRecord.disabled = !model
      for (const control of controls) control.disabled = false
      if (enrichContact) {
        enrichContact.textContent = 'Enrich'
        enrichContact.hidden = !!model?.deleted
        enrichContact.disabled = !model || !!model.deleted
      }
      for (const editor of editors.get(pane) || []) editor.setDisabled(false)
    }
  }

  function inlineEditor(key, label, value, kind, payload, triggerContent) {
    const wrap = node('div')
    wrap.className = 'reader-inline-field'
    wrap.dataset.inlineKey = key
    const emptyLabel = { 'Email addresses': 'email', 'Phone numbers': 'phone', 'Websites & profiles': 'website or profile' }[label] || label.toLowerCase()
    const trigger = button(value || 'Add ' + emptyLabel, () => {
      if (busy || editing) { status.textContent = 'Finish editing details first.'; return }
      if (inlineActive) { inlineActive.querySelector('input,textarea')?.focus(); return }
      const form = node('form')
      form.className = 'reader-inline-form'
      const input = field(form, label, kind === 'long' ? 'long' : kind === 'number' || kind === 'date' || kind === 'email' || kind === 'tel' ? kind : 'text')
      input.name = key
      input.autocomplete = kind === 'email' ? 'email' : kind === 'tel' ? 'tel' : 'off'
      if (kind === 'email') input.spellcheck = false
      input.value = value
      let picked = null
      if (kind === 'organization') {
        const choices = node('div')
        choices.className = 'reader-company-suggestions'
        choices.id = 'company-options-' + key
        choices.setAttribute('role', 'listbox')
        choices.setAttribute('aria-label', 'Company suggestions')
        input.setAttribute('role', 'combobox')
        input.setAttribute('aria-autocomplete', 'list')
        input.setAttribute('aria-controls', choices.id)
        input.setAttribute('aria-expanded', 'false')
        const hint = node('small')
        hint.setAttribute('role', 'status')
        form.append(choices, hint)
        let sequence = 0, timer, selectedIndex = -1, rows = []
        const choose = row => {
          picked = row; input.value = row.name; sequence++; clearTimeout(timer)
          choices.replaceChildren(); hint.textContent = row.source === 'CRM' ? 'Existing company selected.' : 'Website selected. This company will be added when you save.'
          input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); input.focus()
        }
        const renderChoices = result => {
          rows = result.suggestions || []; selectedIndex = -1
          choices.replaceChildren(...rows.map((row, index) => {
            const option = button('', () => choose(row))
            option.id = choices.id + '-' + index; option.setAttribute('role', 'option'); option.setAttribute('aria-selected', 'false')
            option.append(organizationIdentity(row.name, [row.domain || row.website || 'Website not saved', row.source === 'CRM' ? 'In your CRM' : 'Online · ' + row.source].filter(Boolean).join(' · '), row.logoUrl, null, row))
            option.addEventListener('mousedown', event => event.preventDefault())
            return option
          }))
          input.setAttribute('aria-expanded', String(rows.length > 0))
          hint.textContent = result.message || (rows.length ? 'Choose a company, or keep your own name.' : 'No matching companies. You can enter a name or website.')
        }
        const search = () => {
          const current = ++sequence, query = input.value.trim()
          let onlineStarted = false
          picked = null; clearTimeout(timer); choices.replaceChildren(); input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant')
          const active = () => live && form.isConnected && sequence === current
          hint.textContent = query.length < 2 ? 'Type at least two characters to search companies.' : 'Searching companies…'
          if (query.length < 2) return
          void request({ action: 'company-suggestions', query }).then(result => { if (active() && !onlineStarted) renderChoices(result) }).catch(error => { if (active()) hint.textContent = error.message })
          timer = setTimeout(() => {
            if (!active()) return
            onlineStarted = true
            const deadline = setTimeout(() => { if (active()) { sequence++; hint.textContent = 'Online search took too long. Saved matches still work; try typing again.' } }, 9000)
            void request({ action: 'company-suggestions', query, online: true }).then(result => { if (active()) renderChoices(result) }).catch(error => { if (active()) hint.textContent = error.message }).finally(() => clearTimeout(deadline))
          }, 280)
        }
        input.addEventListener('input', search)
        input.addEventListener('keydown', event => {
          if (event.key === 'Escape' && choices.children.length) { event.preventDefault(); event.stopPropagation(); sequence++; choices.replaceChildren(); input.setAttribute('aria-expanded', 'false'); return }
          if (!rows.length || !choices.children.length) return
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault(); event.stopPropagation(); selectedIndex = selectedIndex < 0 ? (event.key === 'ArrowDown' ? 0 : rows.length - 1) : (selectedIndex + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length
            Array.from(choices.children).forEach((option, index) => option.setAttribute('aria-selected', String(index === selectedIndex)))
            input.setAttribute('aria-activedescendant', choices.children[selectedIndex].id)
          } else if (event.key === 'Enter' && selectedIndex >= 0) { event.preventDefault(); event.stopPropagation(); choose(rows[selectedIndex]) }
        })
      }
      const actions = node('div')
      actions.className = 'reader-inline-actions'
      const save = button('Save')
      save.type = 'submit'
      save.className = 'primary'
      const cancel = button('Cancel', () => {
        if (busy) return
        inlineActive = null
        form.remove()
        trigger.hidden = false
        trigger.focus()
        status.textContent = ''
      })
      actions.append(save, cancel)
      form.append(actions)
      form.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel.click() }
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); form.requestSubmit() }
      })
      form.addEventListener('submit', event => {
        event.preventDefault()
        if (busy) return
        if (input.value === value && !picked) { cancel.click(); return }
        const revision = model.record.revision
        void run({ ...payload(input.value.trim()), ...(picked ? { organizationId: picked.id, organizationUrl: picked.website } : kind === 'organization' && /^(?:https?:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s]*)?$/i.test(input.value.trim()) ? { organizationUrl: input.value.trim() } : {}), revision }, label + ' saved.', 'Details')
      })
      trigger.hidden = true
      wrap.append(form)
      inlineActive = wrap
      input.focus()
    })
    trigger.className = 'reader-inline-value' + (!value ? ' reader-inline-empty' : '')
    trigger.setAttribute('aria-label', (value ? 'Edit ' : 'Add ') + label.toLowerCase())
    trigger.title = 'Click to edit ' + label.toLowerCase()
    if (triggerContent) trigger.replaceChildren(triggerContent)
    wrap.append(trigger)
    return wrap
  }

  function renderDetails(panel) {
    if (person) {
      const cards = node('div')
      cards.className = 'reader-affiliation-cards'
      for (const [title, roles] of [
        ['Current companies', (model.affiliations || []).filter(role => role.kind === 'employment' && role.current)],
        ['Schools', (model.affiliations || []).filter(role => role.kind === 'education')],
      ]) {
        const card = node('article')
        card.append(node('h3', title))
        const list = node('ul')
        for (const role of roles) {
          const organization = (model.connections || []).find(company => company.id === role.organizationId || company.name.toLowerCase() === role.organization.toLowerCase())
          const item = node('li')
          item.append(inlineEditor('affiliation-' + role.id, title === 'Schools' ? 'School' : 'Company', role.organization, 'organization',
            organization => ({ action: 'affiliation', affiliationId: role.id, kind: role.kind, organization }),
            organizationIdentity(role.organization, role.role || role.degree, organization?.logoUrl || role.organizationLogoUrl, null, organization)))
          rowMenu(item, 'Actions for ' + role.organization, [
            ...(organization ? [{ label: 'Open company', run: () => companyLink(organization.id) }] : []),
            { label: title === 'Schools' ? 'Edit school' : 'Edit company', run: () => item.querySelector('.reader-inline-value')?.click() },
            { label: 'Remove from contact', danger: true, run: () => void run({ action: 'remove-affiliation', affiliationId: role.id, revision: model.record.revision }, (title === 'Schools' ? 'School' : 'Company') + ' removed from this contact.', 'Details') },
          ])
          list.append(item)
        }
        if (roles.length) card.append(list)
        const kind = title === 'Schools' ? 'education' : 'employment'
        card.append(inlineEditor('add-' + kind, title === 'Schools' ? 'School' : 'Company', '', 'organization',
          organization => ({ action: 'affiliation', kind, organization })))
        if (kind === 'education') for (const clue of model.educationSuggestions || []) {
          const review = node('section')
          review.className = 'crm-school-review'
          const source = node('details')
          source.append(node('summary', clue.sourceLabel), node('blockquote', clue.excerpt))
          if (/^https?:\/\//i.test(clue.url || '')) {
            const link = node('a', 'Open source profile')
            link.href = clue.url
            link.target = '_blank'
            link.rel = 'noreferrer'
            source.append(link)
          }
          const actions = node('div')
          for (const [decision, label] of [['confirm', 'Confirm school'], ['dismiss', 'Dismiss']]) {
            actions.append(button(label, () => void run({ action: 'review-education', decision, suggestionId: clue.id, revision: model.record.revision }, decision === 'confirm' ? 'School added.' : 'School suggestion dismissed.', 'Details')))
          }
          review.append(node('small', 'Suggested school'), node('strong', clue.organization), source, actions)
          card.append(review)
        }
        cards.append(card)
      }
      panel.append(cards)
    }

    const form = node('form')
    form.className = 'organization-details-form'
    const toggle = button(editing ? 'Done editing' : 'Edit details', () => {
      if (inlineActive) { inlineActive.querySelector('input,textarea')?.focus(); status.textContent = 'Save or cancel your field edit first.'; return }
      editing = form.hidden
      form.hidden = !editing
      toggle.textContent = editing ? 'Done editing' : 'Edit details'
      toggle.setAttribute('aria-expanded', String(editing))
      if (editing) form.querySelector('input')?.focus()
    })
    toggle.className = 'reader-edit-details'
    toggle.setAttribute('aria-expanded', String(editing))
    form.id = 'reader-details-form'
    toggle.setAttribute('aria-controls', form.id)
    form.hidden = !editing
    const revision = model.record.revision
    const inputs = new Map()
    form.addEventListener('input', () => { form.dataset.dirty = 'true' })
    for (const [key, label, kind] of person ? personFields : fields) {
      const evidence = model.evidence?.[key]
      const control = field(form, label, kind === 'type' ? 'select' : kind)
      if (kind === 'type') options(control, [['', 'Choose a type'], ['company','Company'], ['nonprofit','Nonprofit'], ['school','School'], ['university','University'], ['community','Community'], ['other','Other']])
      if (kind === 'number') { control.min = key === 'foundationYear' ? '1' : '0'; control.step = key === 'fundingRaised' ? 'any' : '1' }
      control.value = inputValue(model.record[key], kind)
      if (evidence) {
        const source = node('a', '✧ ' + evidence.provider)
        try {
          const url = new URL(evidence.url)
          if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) {
            source.href = url.href
            source.target = '_blank'
            source.rel = 'noopener noreferrer'
            source.className = 'reader-field-evidence'
            source.setAttribute('aria-label', label + ' enriched from ' + evidence.provider)
            control.parentElement.append(source)
          }
        } catch { /* A missing source link does not block editing. */ }
      }
      if (['emails', 'phones', 'urls'].includes(key)) {
        control.hidden = true
        const rows = node('div'); rows.className = 'reader-channel-fields'
        const add = value => {
          const row = node('div'); row.className = 'reader-channel-row'
          const input = node('input'); input.type = key === 'emails' ? 'email' : key === 'phones' ? 'tel' : 'url'
          input.setAttribute('aria-label', label); input.value = value
          input.placeholder = key === 'emails' ? 'name@company.com' : key === 'phones' ? '+1 212 555 0123' : 'https://company.com'
          if (key === 'phones') input.title = 'Include + and country code.'
          const sync = () => { control.value = [...rows.querySelectorAll('input')].map(item => item.value).filter(Boolean).join('\n'); form.dataset.dirty = 'true' }
          input.addEventListener('input', sync)
          input.addEventListener('blur', () => { if (key === 'urls' && input.value && !/^https?:\/\//i.test(input.value)) input.value = 'https://' + input.value; sync() })
          row.append(input, button('Remove', () => { row.remove(); sync() })); rows.append(row)
        }
        const values = Array.isArray(model.record[key]) ? model.record[key] : []
        for (const value of values.length ? values : ['']) add(value)
        control.parentElement.append(rows, button('Add another', () => add('')))
      }
      inputs.set(key, { control, baseline: control.value, kind })
    }
    if (!person) inputs.get('name').control.required = true
    const save = submit(form, 'Save details', () => {
      const patch = {}
      for (const [key, {control, baseline, kind}] of inputs) {
        if (control.value === baseline || kind === 'type' && !control.value) continue
        const text = control.value.trim()
        patch[key] = kind === 'list' ? text.split('\n').map(line => line.trim()).filter(Boolean) : kind === 'number' ? text ? Number(text) : null : text
      }
      if (Object.keys(patch).length) return run({ action: 'edit', revision, patch }, 'Details saved.', 'Details')
      status.textContent = 'Details are up to date.'
    })
    save.className = 'primary organization-save'
    form.prepend(save)
    const groupManager = node('details')
    groupManager.append(node('summary', 'Manage groups'))
    for (const member of model.memberships) {
      const group = model.groups.find(item => item.id === member.id)
      if (!group) continue
      const row = node('div')
      row.className = 'organization-row'
      row.append(node('span', group.name), button('Remove ' + group.name, () => void run({ action: 'group', groupId: group.id, remove: true }, 'Group removed.', 'Details')))
      addMeta(row, [displayDate(member.createdAt), pretty(member.createdBy)].filter(Boolean).join(' · '))
      groupManager.append(row)
    }
    if (model.groups.some(group => !model.memberships.some(member => member.id === group.id))) {
      const form = node('form'), select = field(form, 'Add to group', 'select')
      options(select, model.groups.filter(group => !model.memberships.some(member => member.id === group.id)).map(group => [group.id, group.name]))
      submit(form, 'Add group', () => run({ action: 'group', groupId: select.value }, 'Group added.', 'Details'))
      groupManager.append(form)
    }
    const latest = [model.interactions[0]?.title, model.notes[0]?.body, model.tasks.find(task => !task.completedAt)?.title].filter(Boolean)
    if (latest.length) {
      const recap = node('details')
      recap.append(node('summary', 'Recent activity'))
      for (const entry of latest) recap.append(node('p', entry))
      panel.append(recap)
    }
    const editor = node('div')
    editor.className = 'reader-details-editor'
    toolbar.querySelector('.reader-edit-details')?.remove()
    toolbar.append(toggle, deleteRecord)
    editor.append(form)
    panel.append(editor)
    if (!editing) {
      const summary = node('dl')
      summary.className = 'reader-record-facts'
      for (const [key, label, kind] of person ? personFields : fields) {
        if (['name','fullName','firstName','lastName'].includes(key)) continue
        const value = inputValue(model.record[key], kind)
        if (!value && !['emails','phones'].includes(key)) continue
        const info = node('dd')
        if (kind === 'list') {
          const values = Array.isArray(model.record[key]) ? model.record[key] : []
          values.forEach((entry, index) => {
            const row = node('div')
            row.className = 'reader-removable-value'
            row.append(inlineEditor(key + '-' + index, label, pretty(entry),
              key === 'emails' ? 'email' : key === 'phones' ? 'tel' : 'text', text => ({ action: 'edit', patch: { [key]: values.flatMap((item, n) => n === index ? text ? [text] : [] : [item]) } })))
            rowMenu(row, 'Actions for ' + pretty(entry), [
              { label: 'Edit', run: () => row.querySelector('.reader-inline-value')?.click() },
              { label: 'Remove', danger: true, run: () => void run({ action: 'edit', revision: model.record.revision, patch: { [key]: values.filter((_, n) => n !== index) } }, 'Removed ' + pretty(entry) + '.', 'Details') },
            ])
            info.append(row)
          })
          info.append(inlineEditor(key + '-add', label, '', key === 'emails' ? 'email' : key === 'phones' ? 'tel' : 'text',
            text => ({ action: 'edit', patch: { [key]: [...values, ...(text ? [text] : [])] } })))
        } else info.append(inlineEditor(key, label, value, kind, text => ({ action: 'edit', patch: { [key]: kind === 'number' ? text ? Number(text) : null : text } })))
        if (model.evidence?.[key]) {
          const marker = node('small', '✧ ' + model.evidence[key].provider)
          info.append(marker)
        }
        summary.append(node('dt', label), info)
      }
      if (summary.children.length) editor.append(summary)
      toggle.addEventListener('click', () => { summary.hidden = editing })
    }
    for (const custom of model.fields) {
      if (custom.type === 'person') continue
      const form = node('form')
      const kinds = { text: 'text', number: 'number', date: 'date', url: 'url', checkbox: 'checkbox', singleSelect: 'select', multiSelect: 'select' }
      const kind = kinds[custom.type]
      if (!kind) continue
      const control = field(form, custom.name, kind)
      if (kind === 'select') {
        control.multiple = custom.type === 'multiSelect'
        if (!control.multiple) options(control, [['', 'None']])
        options(control, (custom.options || []).map(option => [option.id, option.label]))
        if (control.multiple) for (const option of control.options) option.selected = Array.isArray(custom.value) && custom.value.includes(option.value)
        else control.value = custom.value || ''
      } else if (kind === 'checkbox') control.checked = custom.value === true
      else control.value = typeof custom.value === 'number' && kind === 'date' ? inputValue(custom.value, kind) : pretty(custom.value)
      submit(form, 'Save ' + custom.name, () => {
        const value = control.multiple ? [...control.selectedOptions].map(option => option.value) : kind === 'checkbox' ? control.checked :
          !control.value ? null : kind === 'number' ? Number(control.value) : kind === 'date' ? Date.parse(control.value) : control.value
        return run({ action: 'field', fieldId: custom.id, revision: custom.revision, value }, custom.name + ' saved.', 'Details')
      })
      panel.append(form)
    }
    if (model.groups.length) panel.append(groupManager)
    addMeta(panel, ['Created ' + displayDate(model.record.createdAt), pretty(model.record.createdBy)].filter(Boolean).join(' · '))
  }

  function renderPeople(panel) {
    const header = node('div'), finder = node('div'), list = node('ul')
    header.className = 'reader-roster-heading'
    list.className = 'reader-roster'
    list.setAttribute('aria-label', 'Linked people')
    const toggle = button('Link person', () => {
      finder.hidden = !finder.hidden
      toggle.setAttribute('aria-expanded', String(!finder.hidden))
      if (finder.hidden) { query.value = ''; resetSearch(); toggle.focus() }
      else query.focus()
    })
    toggle.setAttribute('aria-expanded', 'false')
    header.append(node('h3', 'Linked people'), toggle)
    const query = node('input'), results = node('div')
    query.type = 'search'
    query.placeholder = 'Search CRM contacts…'
    query.setAttribute('aria-label', 'Search CRM contacts')
    query.maxLength = 120
    const feedback = node('small')
    feedback.setAttribute('role', 'status')
    finder.className = 'reader-roster-finder'
    finder.hidden = true
    finder.append(query, feedback, results)
    panel.append(header, finder, list)

    const marks = new Map()
    function contactRow(person, link) {
      const row = button('', link ? () => void run({ action: 'link-person', personId: person.id }, person.name + ' linked.', 'People') : () => personLink(person.id))
      row.className = 'reader-roster-person'
      row.setAttribute('aria-label', (link ? 'Link ' : 'Open ') + person.name)
      const words = person.name.trim().split(/\s+/)
      const initials = [words[0], ...(words.length > 1 ? words.slice(-1) : [])].map(word => Array.from(word)[0]).join('').toUpperCase()
      const mark = node('span', initials), copy = node('span'), cue = node('span', link ? '+' : '›')
      mark.className = 'reader-roster-portrait'
      mark.setAttribute('aria-hidden', 'true')
      copy.className = 'reader-roster-copy'
      copy.append(node('strong', person.name))
      if (person.jobTitle) copy.append(node('small', person.jobTitle))
      cue.className = 'reader-roster-cue'
      cue.setAttribute('aria-hidden', 'true')
      row.append(mark, copy, cue)
      if (!link && person.avatarAssetId) marks.set(person.id, mark)
      return row
    }
    for (const person of model.people) {
      const item = node('li')
      item.append(contactRow(person, false))
      list.append(item)
    }
    if (!model.people.length) panel.append(node('p', 'No linked people yet.'))
    async function loadPortraits() {
      const ids = [...marks.keys()]
      for (let index = 0; live && list.isConnected && index < ids.length; index += 8) {
        const batch = ids.slice(index, index + 8)
        const { portraits } = await request({ action: 'people-portraits', personIds: batch })
        if (!live || !list.isConnected) return
        for (const id of batch) {
          if (!/^data:image\/(png|jpeg|webp);base64,/.test(portraits?.[id] || '')) continue
          const image = node('img')
          image.alt = ''
          image.onload = () => marks.get(id).replaceChildren(image)
          image.src = portraits[id]
        }
      }
    }
    void loadPortraits().catch(() => {})
    let timer, generation = 0
    function resetSearch() {
      clearTimeout(timer)
      generation++
      results.replaceChildren()
      feedback.textContent = ''
    }
    query.addEventListener('input', () => {
      resetSearch()
      const term = query.value.trim(), sequence = generation
      if (term.length < 2) return
      timer = setTimeout(async () => {
        if (!live || !finder.isConnected) return
        try {
          const { people } = await request({ action: 'find-people', query: term })
          if (!live || !finder.isConnected || sequence !== generation) return
          const choices = people.filter(person => !model.people.some(linked => linked.id === person.id))
          results.replaceChildren(...choices.map(person => contactRow(person, true)))
          feedback.textContent = choices.length ? '' : 'No unlinked contacts match.'
        } catch (error) { if (sequence === generation) feedback.textContent = error.message }
      }, 180)
    })
    finder.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); toggle.click() }
      if (event.key === 'ArrowDown' && event.target === query) { event.preventDefault(); results.querySelector('button')?.focus() }
    })
  }

  function renderActivity(panel, title) {
    const notes = title === 'Notes', tasks = title === 'Tasks'
    if (title === 'Interactions') {
      renderReaderEvents(panel, { request, entityType, state: eventState, onEditor: editor => registerEditor(title, editor), save: (payload, message) => run(payload, message, title) })
      const heading = node('h3', 'Interaction history')
      heading.className = 'reader-interaction-history'
      panel.append(heading)
    } else {
      const form = node('form')
      const subject = notes ? null : field(form, 'Task')
      if (subject) subject.required = true
      const caption = node('label', notes ? 'New note' : 'Context (optional)'), editorHost = node('div')
      form.append(caption, editorHost)
      const body = mountCrmEditor(editorHost, { label: notes ? 'New note' : 'Task context', searchMentions })
      registerEditor(title, body)
      const date = tasks ? field(form, 'Due date', 'date') : null
      const save = submit(form, notes ? 'Add note' : 'Add task', async () => {
        if (save.disabled || busy) return
        const draft = body.value
        save.disabled = true
        try {
          const resolved = notes && searchMentions ? await resolveCrmNoteMentions(draft, searchMentions) : draft
          if (!live || body.value !== draft) return
          await run({
            action: notes ? 'note' : 'task', title: subject?.value, body: resolved, bodyFormat: 'markdown',
            date: date?.value ? new Date(date.value + 'T12:00:00').getTime() : null,
          }, notes ? 'Note added.' : 'Task added.', title)
        } catch {
          status.textContent = 'Could not check CRM mentions. Your draft is still here. Try again.'
        } finally { save.disabled = false }
      })
      panel.append(form)
    }
    const rows = model[title.toLowerCase()]
    if (!rows.length) panel.append(node('p', 'No ' + title.toLowerCase() + ' yet.'))
    for (const row of rows) {
      const article = node('article')
      article.className = 'organization-row'
      if (row.title) article.append(node('strong', row.title))
      if (row.body) { const content = node('div'); renderCrmText(content, row.body); article.append(content) }
      addMeta(article, [row.authorName || (row.completedAt ? 'Completed' : row.status === 'scheduled' ? 'Scheduled' : row.type), displayDate(row.createdAt || row.dueAt || row.startAt)].filter(Boolean).join(' · '))
      if (tasks) article.append(button(row.completedAt ? 'Reopen ' + row.title : 'Complete ' + row.title,
        () => void run({ action: 'complete-task', taskId: row.id, revision: row.revision }, row.completedAt ? 'Task reopened.' : 'Task completed.', title)))
      rowMenu(article, (notes ? 'Note' : tasks ? 'Task' : 'Interaction') + ' actions', [
        { label: notes ? 'Delete note' : tasks ? 'Delete task' : 'Delete interaction', danger: true, run: () => void run({ action: 'delete-activity', collection: title.toLowerCase(), activityId: row.id, revision: row.revision }, 'Moved to CRM Trash.', title) },
      ], title)
      panel.append(article)
    }
  }

  function render(title) {
    const panel = panels.get(title)
    clearEditors(title)
    panel.replaceChildren()
    if (model.deleted) { panel.append(node('p', 'This record is in CRM Trash. Restore it above to continue editing.')); return }
    if (title === 'Details') renderDetails(panel)
    else if (title === 'People') renderPeople(panel)
    else if (title === 'Connections') {
      for (const organization of model.connections ?? []) {
        const row = node('div')
        row.className = 'organization-row'
        row.append(organizationIdentity(organization.name, organization.type, organization.logoUrl, () => companyLink(organization.id), organization))
        panel.append(row)
      }
      for (const role of model.affiliations ?? []) {
        if ((model.connections || []).some(company => company.name.toLowerCase() === role.organization.toLowerCase())) continue
        const row = node('div')
        row.className = 'organization-row'
        row.append(organizationIdentity(role.organization, [role.role || role.degree, role.startDate, role.endDate].filter(Boolean).join(' · '), role.organizationLogoUrl))
        panel.append(row)
      }
      if (!panel.children.length) panel.append(node('p', 'No affiliations saved.'))
    } else if (title === 'History') {
      for (const entry of model.history ?? []) {
        const row = node('div')
        row.className = 'organization-row'
        row.append(node('strong', entry.actor === 'reader-enrichment' ? 'Enriched fields' : entry.operation.replaceAll('_',' ')))
        addMeta(row, displayDate(entry.createdAt))
        panel.append(row)
      }
      if (!panel.children.length) panel.append(node('p', 'No changes recorded yet.'))
    } else renderActivity(panel, title)
  }

  select('Details')
  void run(undefined, '')
  return () => { live = false; enrichContact?.remove(); profileUpdate?.classList.remove('reader-profile-update'); disposeRecordMenu(); for (const disposes of menuBindings.values()) for (const dispose of disposes) dispose(); for (const title of editors.keys()) clearEditors(title); toolbar.remove(); host.replaceChildren() }
}
