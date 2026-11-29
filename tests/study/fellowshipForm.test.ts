import { createRequire } from 'node:module'
import { expect, it } from 'vitest'
import { applyStudy, decodeStudy, type ApplicationInput } from '../../src/study/model.ts'

const require = createRequire(import.meta.url)
const { JSDOM } = require('jsdom')
const { readApplicationForm } = require('../../electron/application-capture.cjs')

// Field structure from the public Thinking About Thinking form. Test answers are synthetic.
function field(prompt: string, widget: string, help = '') {
  return `<div><label>${prompt}</label>${help ? '<p>' + help + '</p>' : ''}${widget}</div>`
}
function programme(option: string, selected = false) {
  return `<button type="button" style="background:white"><span style="background:${selected ? '#2b3a5c' : 'transparent'}"></span><span><span>${option}</span><span>Programme description</span></span></button>`
}
const fellowship = `<form>
  <input name="companyWebsite" aria-hidden="true" value="hidden">
  ${field('Full name', '<input required>')}
  ${field('Email address', '<input type="email">')}
  <div>${field('LinkedIn profile', '<input placeholder="https://linkedin.com/in/…">')}${field('Twitter / X handle', '<input placeholder="@example">', 'Optional.')}</div>
  ${field('Instagram handle', '<input placeholder="@yourhandle">', 'Optional.')}
  ${field('Affiliation', '<input>', 'Include your institution.')}
  <div>${field('Role', '<input placeholder="Your role">')}${field('Location', '<input placeholder="City">')}</div>
  ${field('Programme', '<div>' + [programme('Student'), programme('Researcher', true), programme('Community')].join('') + '</div>')}
  ${field('Why apply?<span>*</span>', '<textarea required></textarea>', 'Describe your motivation.')}
  ${field('How would you share our events?<span>*</span>', '<textarea></textarea>')}
  ${field('Which communities could collaborate?', '<textarea></textarea>', 'Optional.')}
  ${field('Referral', '<input>', 'A person or publication.')}
  ${field('Preferred contact method', '<div><button type="button" style="background:#2b3a5c">Email</button><button type="button" style="background:transparent">WhatsApp</button><button type="button" style="background:transparent">Other</button></div>')}
  ${field('Headshot', '<label>Upload a headshot<input type="file" accept="image/*" style="display:none"></label>', 'JPG or PNG.')}
  <button type="submit">Submit application</button></form>`

function formPage(html: string, url: string) {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only' })
  dom.window.HTMLElement.prototype.getClientRects = () => [{}]
  return {
    doc: dom.window.document as Document,
    read: () => dom.window.eval('(' + readApplicationForm.toString() + ')()') as ApplicationInput,
    close: () => dom.window.close()
  }
}

it('reads all 15 fellowship fields in order and saves live essays, choices, an optional blank and the upload filename', () => {
  const page = formPage(fellowship, 'https://www.thinkingaboutthinking.org/apply')
  try {
    const essays = page.doc.querySelectorAll('textarea')
    essays[0].value = 'First paragraph.\n\nSecond paragraph.'
    essays[1].value = 'Host a reading group.'
    Object.defineProperty(page.doc.querySelector('input[type=file]'), 'files', { value: [{ name: 'portrait.jpg' }] })
    const capture = page.read()
    expect(capture.answers.map(row => row.question.split('\n')[0])).toEqual([
      'Full name', 'Email address', 'LinkedIn profile', 'Twitter / X handle', 'Instagram handle', 'Affiliation',
      'Role', 'Location', 'Programme', 'Why apply?*', 'How would you share our events?*', 'Which communities could collaborate?',
      'Referral', 'Preferred contact method', 'Headshot'
    ])
    expect(capture.answers.slice(8)).toEqual([
      { question: 'Programme', answer: 'Researcher', options: ['Student', 'Researcher', 'Community'] },
      { question: 'Why apply?*\nDescribe your motivation.', answer: essays[0].value },
      { question: 'How would you share our events?*', answer: essays[1].value },
      { question: 'Which communities could collaborate?\nOptional.', answer: '' },
      { question: 'Referral\nA person or publication.', answer: '' },
      { question: 'Preferred contact method', answer: 'Email', options: ['Email', 'WhatsApp', 'Other'] },
      { question: 'Headshot\nJPG or PNG.', answer: 'portrait.jpg' }
    ])
    const state = decodeStudy(undefined)
    applyStudy(state, 'application', { ...capture, opportunity: 'Fellowship', step: 'Application' })
    expect(decodeStudy(JSON.parse(JSON.stringify(state))).applications[0].revisions[0].answers).toEqual(capture.answers)

    page.doc.querySelectorAll<HTMLElement>('button[type=button], button > span:first-child').forEach(el => { el.style.background = 'transparent' })
    expect(page.read().answers.filter(row => row.options).map(row => row.answer)).toEqual(['', ''])
  } finally { page.close() }
})

it('reads semantic choices and rich editors without mixing nearby questions, commands or private fields', () => {
  const page = formPage(`<form>
    <fieldset><legend>Topics</legend><label><input type="checkbox" name="topics" checked>Space</label><label><input type="checkbox" name="topics">Art</label></fieldset>
    <div role="radiogroup" aria-label="Track"><button type="button" role="radio" aria-checked="false">A</button><button type="button" role="radio" aria-checked="true">B</button></div>
    <label for="language">Language</label><select id="language"><option value="">Choose</option><option selected>English</option></select>
    <div><label>Essay</label><div><div contenteditable="true" role="textbox">Draft text</div></div></div>
    <div><label>Verification code</label><input value="123456"></div>
    <div hidden><label>Other prompt</label><textarea>Hidden</textarea></div>
    <div><label for="other">Unrelated</label><textarea></textarea></div>
    <div><label>Navigation</label><div><button type="button">Back</button><button type="button">Next</button></div></div>
  </form>`, 'https://example.org/apply')
  try {
    expect(page.read().answers).toEqual([
      { question: 'Topics', answer: 'Space', options: ['Space', 'Art'] },
      { question: 'Track', answer: 'B', options: ['A', 'B'] },
      { question: 'Language', answer: 'English', options: ['English'] },
      { question: 'Essay', answer: 'Draft text' }
    ])
  } finally { page.close() }
})
