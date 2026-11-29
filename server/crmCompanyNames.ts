/** Similarity proposes candidates for review; it never authorizes an automatic merge or update. */
export function companyNameKey(value: string) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/(?:\s+(?:incorporated|inc|corporation|corp|limited|ltd|llc|plc|gmbh))+$/, '')
}
export function companyNameSimilarity(a: string, b: string) {
  const first = companyNameKey(a), second = companyNameKey(b)
  if (!first || !second) return 0
  if (first === second) return 1
  const x = first.replace(/ /g, ''), y = second.replace(/ /g, '')
  if (x === y) return 1
  let previous = Array.from({ length: y.length + 1 }, (_, i) => i)
  for (let i = 1; i <= x.length; i++) {
    const row = [i]
    for (let j = 1; j <= y.length; j++) row[j] = Math.min(row[j - 1] + 1, previous[j] + 1, previous[j - 1] + Number(x[i - 1] !== y[j - 1]))
    previous = row
  }
  const score = 1 - previous[y.length] / Math.max(x.length, y.length)
  return Math.min(first.length, second.length) >= 5 && (first.startsWith(second + ' ') || second.startsWith(first + ' ')) ? Math.max(score, .8) : score
}
