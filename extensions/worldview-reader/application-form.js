/* global chrome */
// Self-contained: runs in the chosen tab/frame, never fills or submits its form.
export function readApplicationForm(options = {}) {
  const key = '__worldviewApplicationObserver'
  if (options.stop) {
    if (window[key]?.nonce === options.stop) window[key].stop()
    return
  }
  const currentUrl = () => location.href.split('#', 1)[0]
  const pageUrl = currentUrl()
  if (options.expectedUrl && options.expectedUrl !== pageUrl) return null
  if (options.embedded && (window === window.top || window.parent !== window.top)) return null
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim()
  const sensitive = /pass(?:word|code)|security code|social security|credit card|debit card|cardholder|card number|cvv|verification code|routing number|bank account|one.time.code|cc[-_ ]|tax id/i
  const text = node => node?.innerText || node?.textContent || ''
  const visible = node => {
    for (let p = node; p; p = p.parentElement) {
      const style = getComputedStyle(p)
      if (p.hidden || p.matches('script,style,[aria-hidden="true"]') || style.display === 'none' || style.visibility === 'hidden') return false
    }
    return !!node.getClientRects().length
  }
  // Chrome injects this function by value, so its DOM helpers must travel with it.
  const controls = 'input,textarea,select,button,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="radio"],[role="checkbox"],[role="button"]'
  const labels = 'label,legend,[role="heading"],h2,h3,h4'
  const labelText = node => {
    const copy = node.cloneNode(true)
    copy.querySelectorAll(controls + ',[hidden],[aria-hidden="true"]').forEach(child => child.remove())
    return clean(text(copy))
  }
  const referencedText = (node, attribute) => (node.getAttribute(attribute) || '').split(/\s+/)
    .map(id => document.getElementById(id)).filter(Boolean).map(labelText).filter(Boolean).join(' ')
  const accessibleName = node => referencedText(node, 'aria-labelledby') || node.getAttribute('aria-label') ||
    Array.from(node.labels || [], labelText).join(' ').trim()

  // Some forms put the label, a short hint, and the editor next to one another
  // without an id/for association. Stop at any other control or question block.
  function localPrompt(anchor, field = anchor) {
    const hints = []
    for (let item = anchor; item && !item.matches('form,main,body,section'); item = item.parentElement) {
      for (let prev = item.previousElementSibling; prev; prev = prev.previousElementSibling) {
        if (!visible(prev)) continue
        if (prev.matches(controls) || prev.querySelector(controls)) return {}
        const label = prev.matches(labels) ? prev : prev.querySelector(labels)
        if (label) {
          if (!visible(label) || (label.htmlFor && label.htmlFor !== field.id)) return {}
          return {question: labelText(label), hint: hints.reverse().join('\n')}
        }
        if (!prev.matches('p,small,span') || !item.parentElement.closest('form,fieldset,[role="group"],[role="radiogroup"]')) break
        hints.push(clean(text(prev)))
      }
      if (item.matches('fieldset,[role="group"],[role="radiogroup"]')) break
    }
    return {}
  }

  const answers = []
  function add(question, answer, hint = '', choices = []) {
    if (!question || sensitive.test(question + ' ' + hint) || answers.length >= 180) return
    const row = {question: [clean(question), hint].filter(Boolean).join('\n').slice(0, 8000), answer: String(answer || '').slice(0, 100000)}
    if (choices.length) row.options = choices.slice(0, 180).map(choice => choice.slice(0, 1000))
    answers.push(row)
    return row
  }
  const groupSelector = 'fieldset,[role="group"],[role="radiogroup"]'
  const groupPrompt = group => {
    const label = [...group.children].find(node => node.matches(labels) && !node.querySelector(controls) && visible(node))
    return accessibleName(group) || (label && labelText(label)) || localPrompt(group).question
  }
  const optionSelector = 'button[type="button"],[aria-pressed],[role="radio"],[role="checkbox"]'
  const handledChoices = new Set()
  const nativeGroups = new Map()
  const fellowship = /^(?:www\.)?thinkingaboutthinking\.org$/.test(location.hostname)
  function readChoiceGroup(field) {
    if (handledChoices.has(field)) return
    const group = field.closest(groupSelector) || field.parentElement
    if (!group) return
    const options = [...group.querySelectorAll(optionSelector)].filter(option => !option.matches('input,select,textarea') &&
      (option.closest(groupSelector) || option.parentElement) === group && visible(option))
    if (!options.length) return
    options.forEach(option => handledChoices.add(option))
    // Plain action buttons do not represent answers. The fellowship uses only
    // painted swatches/pills; limit that visual convention to its labeled groups.
    const semantic = options.some(option => option.matches('[aria-pressed],[aria-checked],[role="radio"],[role="checkbox"]'))
    if (!semantic && !(fellowship && options.length > 1 && group.closest('form'))) return
    const question = groupPrompt(group) || (options.length === 1 ? accessibleName(field) : '')
    if (!question) return
    const names = options.map(option => {
      const caption = fellowship && option.lastElementChild?.firstElementChild
      return clean(accessibleName(option) || text(caption || option) || option.value)
    })
    const selected = options.flatMap((option, index) => {
      if (semantic) return ['aria-pressed','aria-checked'].some(attr => option.getAttribute(attr) === 'true') ? [names[index]] : []
      const swatch = option.firstElementChild
      const color = swatch && !clean(text(swatch)) ? swatch.style.backgroundColor : option.style.backgroundColor
      return color && color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)' ? [names[index]] : []
    })
    add(question, selected.join('\n'), '', names)
  }

  const types = new Set(['textarea','text','email','tel','number','date','time','month','week','datetime-local','url','select-one','select-multiple','search','file'])
  for (const field of document.querySelectorAll(controls + ',[aria-pressed]')) {
    const type = field.type || ''
    const uploadLabel = type === 'file' && Array.from(field.labels || []).find(visible)
    if (field.matches(':disabled,[aria-disabled="true"]') || field.closest('[inert],[aria-hidden="true"]') ||
        (!visible(field) && !uploadLabel)) continue
    if (sensitive.test([field.name,field.id,field.autocomplete,field.placeholder,field.getAttribute('aria-label')].join(' '))) continue

    if (type === 'radio' || type === 'checkbox') {
      const group = field.closest(groupSelector)
      const option = clean(accessibleName(field) || field.value)
      const question = clean((group && groupPrompt(group)) || field.name || accessibleName(field))
      if (!question || !option || sensitive.test(question + ' ' + option)) continue
      const owner = group || field.form || document
      if (!nativeGroups.has(owner)) nativeGroups.set(owner, new Map())
      const groups = nativeGroups.get(owner)
      const key = field.name || (group ? question : field)
      if (!groups.has(key)) groups.set(key, add(question, ''))
      const row = groups.get(key)
      if (row) {
        row.options ||= []
        if (row.options.length < 180) row.options.push(option.slice(0, 1000))
        if (field.checked) row.answer = [row.answer, option].filter(Boolean).join('\n').slice(0, 100000)
      }
      continue
    }
    if (field.matches(optionSelector)) { readChoiceGroup(field); continue }
    const editableSelector = '[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"],[role="textbox"]'
    const editable = !field.matches('input,select,textarea') && field.matches(editableSelector)
    if ((!editable && !types.has(type)) || (editable && field.parentElement?.closest(editableSelector))) continue
    if (editable && field.querySelector('input,textarea,select')) continue
    const local = localPrompt(uploadLabel || field, field)
    if (sensitive.test(local.question || '')) continue
    const name = accessibleName(field)
    const question = clean((uploadLabel && local.question) || name || local.question || field.placeholder || field.name)
    const hint = referencedText(field, 'aria-describedby') || local.hint || ''
    if (type === 'file') {
      add(question, Array.from(field.files || [], file => file.name).join('\n'), hint)
    } else if (field.tagName === 'SELECT') {
      add(question, Array.from(field.selectedOptions).filter(o => o.value).map(o => o.text).join('\n'), hint,
        Array.from(field.options).filter(o => o.value).map(o => o.text))
    } else {
      add(question, editable ? text(field) : field.value, hint)
    }
  }
  const title = clean(document.querySelector('meta[property="og:title"]')?.content || document.title)
  const site = clean(document.querySelector('meta[property="og:site_name"]')?.content)
  const heading = clean(text(document.querySelector('h1')))
  const opportunity = (heading || title).replace(/\s*(?:[|–—-]\s*)?(?:apply(?: now)?|application(?: form)?)\s*$/i,'').trim() || title
  const provider = /(^|\.)(?:tally\.so|typeform\.com|office\.com|google\.com)$/.test(location.hostname)
  const organization = !provider && site && !/^(?:tally|typeform|google forms|microsoft forms)$/i.test(site) ? site : opportunity
  const pageText = text(document.querySelector('main,[role="main"]') || document.body).slice(0,24000)
  const confirmation = /\b(?:your (?:application|submission|response|form) (?:has been |was |is )?(?:successfully )?(?:submitted|received|recorded)|(?:thank you|thanks) for (?:applying|submitting|completing (?:the|this|your) form|your (?:application|submission|response))|application submitted successfully)\b/i
  const acknowledgement = [...document.querySelectorAll('h1,h2,h3,[role="status"],[role="alert"]')].find(node=>visible(node)&&clean(text(node)).length<1000&&confirmation.test(text(node)))
  const providerThanks = provider && !answers.length && [...document.querySelectorAll('h1,h2,[role=heading]')].find(node=>visible(node)&&/^(?:thank you|thanks)[!.]?$/i.test(clean(text(node))))
  const submitted = !!acknowledgement || !!providerThanks || !answers.length && confirmation.test(pageText)
  const submissionEvidence = submitted ? clean(text(acknowledgement || providerThanks) || pageText).slice(0,2000) : ''
  const embeddedForms = options.embedded ? [] : [...document.querySelectorAll('iframe[src],iframe[data-tally-src]')].filter(visible).flatMap(frame=>{
    for (const attr of ['src', 'data-tally-src']) {
      const value = frame.getAttribute(attr)
      if (!value) continue
      try {
        const u = new URL(value, location.href)
        if (u.protocol !== 'https:' || u.username || u.password || u.port) continue
        const isForm = u.hostname === 'tally.so' && /^\/(?:embed|r)\/[^/]+\/?$/.test(u.pathname)
          || /(^|\.)typeform\.com$/.test(u.hostname) && /^\/to\/[^/]+\/?$/.test(u.pathname)
          || u.hostname === 'docs.google.com' && /^\/forms\/.*\/viewform\/?$/.test(u.pathname)
          || u.hostname === 'forms.office.com' && /^(?:\/Pages\/ResponsePage\.aspx|\/[er]\/[^/]+)\/?$/i.test(u.pathname)
        if (isForm) { u.hash=''; return [{url:u.href,title:frame.title || ''}] }
      } catch { /* Ignore malformed iframe URLs. */ }
    }
    return []
  }).slice(0,5)
  const result={organization,opportunity,source:location.origin+location.pathname,answers,pageText,embeddedForms,submitted,
    ...(submitted ? {submissionEvidence} : {})}
  // Armed only after this application has been saved locally. A click alone is
  // not a submission: wait for a visible acknowledgement after the submit intent.
  if (options.watch && answers.length && !submitted && typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
    const {nonce,applicationId,source} = options.watch
    window[key]?.stop?.()
    let pending=null, observed=null, sending=false, timer, retry
    const stop = () => {
      observer.disconnect(); clearTimeout(timer); clearTimeout(retry); clearInterval(locationCheck)
      document.removeEventListener('submit',intent,true); document.removeEventListener('click',intent,true)
      window.removeEventListener('pagehide',stop); window.removeEventListener('popstate',checkLocation)
      if (window[key]?.nonce === nonce) delete window[key]
    }
    const checkLocation = () => { if (currentUrl() !== pageUrl) stop() }
    const deliver = async () => {
      if (sending || !observed || window[key]?.nonce !== nonce) return
      sending=true
      try {
        const result=await chrome.runtime.sendMessage({type:'application-submitted',nonce,applicationId,source,form:observed})
        if (result?.ok || result?.stopped) { stop(); return }
      } catch { /* The background worker can restart between confirmation and delivery. */ }
      finally { sending=false }
      if (window[key]?.nonce === nonce) retry=setTimeout(deliver,3000)
    }
    const observe = () => {
      checkLocation()
      if (window[key]?.nonce !== nonce || !pending || observed) return
      const current=readApplicationForm()
      if (!current.submitted) return
      observed={answers:pending.answers,submitted:true,appliedAt:Date.now(),submissionEvidence:current.submissionEvidence}
      void deliver()
    }
    const intent = event => {
      const button=event.target.closest?.('button,input[type="submit"],[role="button"]')
      if (event.type!=='submit' && (!button || button.type!=='submit' || !/^(?:submit|send|apply)(?:\b|$)/i.test(clean(text(button) || button.value)))) return
      const snapshot=readApplicationForm()
      if (snapshot.submitted || !snapshot.answers.length) return
      pending=snapshot; clearTimeout(timer); timer=setTimeout(()=>{pending=null},120000)
    }
    const observer=new MutationObserver(observe)
    observer.observe(document.body,{childList:true,subtree:true,characterData:true})
    document.addEventListener('submit',intent,true); document.addEventListener('click',intent,true)
    window.addEventListener('pagehide',stop,{once:true}); window.addEventListener('popstate',checkLocation)
    const locationCheck=setInterval(checkLocation,1000)
    window[key]={nonce,stop}
    result.armed=true
  }
  return result
}

/** Combine the outer opportunity identity with readable same-tab form frames. */
export function mergeApplicationForms(outer, frames) {
  const answers=outer.answers.map(answer=>({...answer}))
  for(const form of frames) for(const answer of form.answers) {
    const old=answers.find(row=>row.question===answer.question)
    if(!old) answers.push(answer)
    else if(answer.answer) old.answer=answer.answer
  }
  const confirmation=frames.find(form=>form?.submitted)
  return {...outer,answers:answers.slice(0,180),...(confirmation ? {submitted:true,appliedAt:confirmation.appliedAt,submissionEvidence:confirmation.submissionEvidence} : {})}
}

/** Visit only visible provider embeds declared by this specific top document. */
export async function readEmbeddedApplicationForms(tabId, outer, watch) {
  if (!outer.embeddedForms.length || !chrome.webNavigation) return []
  const frameList = await chrome.webNavigation.getAllFrames({tabId}).catch(() => []) || []
  const approved = new Set(outer.embeddedForms.map(frame=>frame.url))
  const verified = frameList.filter(row=>row.parentDocumentId === outer.documentId && row.parentFrameId === 0 && row.documentLifecycle === 'active' && approved.has(row.url.split('#',1)[0]))
  const results = await Promise.allSettled(verified.map(frame=>chrome.scripting.executeScript({
    target:{tabId,documentIds:[frame.documentId]},func:readApplicationForm,
    args:[{expectedUrl:frame.url.split('#',1)[0],embedded:true,...(watch ? {watch} : {})}],
  })))
  return results.flatMap((entry,index)=>{
    if (entry.status !== 'fulfilled') return []
    const row=entry.value[0], frame=verified[index]
    if (!row?.result || row.documentId!==frame.documentId || row.frameId!==frame.frameId) return []
    return [{...row,url:frame.url.split('#',1)[0]}]
  })
}
