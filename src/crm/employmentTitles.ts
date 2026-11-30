// Compare only unambiguous abbreviations. Qualifiers such as interim, former,
// regional, and deputy remain part of the role.
const expansions: Record<string,string> = {
  ceo:'chief executive officer', cto:'chief technology officer', cfo:'chief financial officer',
  coo:'chief operating officer', vp:'vice president', svp:'senior vice president', evp:'executive vice president',
}

export function employmentTitleKey(title: string) {
  return title.normalize('NFKC').toLowerCase().replace(/\b(?:[a-z]\.){2,}[a-z]?\.?/g, value => value.replaceAll('.', ''))
    .replace(/\bco[-‐‑– ]?founder\b/g, 'cofounder').replace(/\b(?:ceo|cto|cfo|coo|vp|svp|evp)\b/g, word => expansions[word])
    .split(/\s*(?:&|\band\b|,)\s*/).map(part => part.trim().replace(/\s+/g,' ')).filter(Boolean).sort().join(' & ')
}

export function preferredEmploymentTitles(titles: string[]) {
  const preferred = new Map<string,string>()
  for (const title of titles) {
    const key = employmentTitleKey(title)
    if (key && (preferred.get(key)?.length ?? 0) < title.trim().length) preferred.set(key,title.trim())
  }
  return [...preferred.values()]
}
