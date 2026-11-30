// Public-domain originals, bundled so opening a profile works offline.
const portraits: Record<string, [string,string]> = {
  'edmund husserl': ['edmund-husserl','Edmund_Husserl_1910s.jpg'],
  'hannah arendt': ['hannah-arendt','Hannah_Arendt_1924.jpg'],
  'adam smith': ['adam-smith','Adam_Smith_The_Muir_portrait.jpg'],
  'karl marx': ['karl-marx','Karl_marx_nypl.jpg']
}
export function thinkerPortrait(name: string) {
  const entry = portraits[name.trim().toLowerCase()]
  return Array.isArray(entry) ? {image:'/portraits/'+entry[0]+'.jpg',source:'https://commons.wikimedia.org/wiki/File:'+entry[1]} : undefined
}
