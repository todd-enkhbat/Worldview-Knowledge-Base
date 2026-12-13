import { portraitCollection } from './portraitCollection.ts'

const byName = new Map(portraitCollection.flatMap(item=>item.names.map(name=>[name.toLowerCase(),item] as const)))
export function portraitInfo(name:string, wikidataId?:string) {
  const entry=byName.get(name.trim().normalize('NFC').toLowerCase())
  if (entry && (!wikidataId || entry.id===wikidataId)) return entry
}

// Offline depictions of the two figures from the Epic of Gilgamesh.
export const epicFigures = {
  enkidu: { name: 'Enkidu', id: 'Q463220', description: 'Companion of Gilgamesh in the Epic of Gilgamesh.', file: "Enkidu, Gilgamesh's friend. From Ur, Iraq, 2027-1763 BCE. Iraq Museum.jpg", credit: 'Osama Shukir Muhammed Amin', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' },
  gilgamesh: { name: 'Gilgamesh', id: 'Q159709', description: 'King of Uruk and protagonist of the Epic of Gilgamesh. The Louvre relief is traditionally associated with Gilgamesh.', file: 'Hérosmaîtrisantunlion.jpg', credit: 'Urban', license: 'CC BY-SA 3.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/' },
}
export const epicNames = Object.values(epicFigures).map(figure => figure.name)
export function epicFigure(name: string) {
  return Object.hasOwn(epicFigures, name.trim().toLowerCase()) ? epicFigures[name.trim().toLowerCase() as keyof typeof epicFigures] : undefined
}
// Bundled historical portraits.
const portraits: Record<string, [string,string]> = {
  'edmund husserl': ['edmund-husserl','Edmund_Husserl_1910s.jpg'],
  'hannah arendt': ['hannah-arendt','Hannah_Arendt_1924.jpg'],
  'wilhelm von humboldt': ['wilhelm-von-humboldt',"Sir_Thomas_Lawrence_%281769-1830%29_-_Charles_William%2C_Baron_von_Humboldt_%281767-1835%29_-_RCIN_404936_-_Royal_Collection.jpg"],
  'frantz fanon': ['frantz-fanon',"Photograph_of_Frantz_Fanon_from_Black_Skin_White_Masks_%281967%29_dust_jacket.webp"],
  'nostradamus': ['nostradamus',"Nostradamus_by_Cesar.jpg"],
  'thomas more': ['thomas-more',"Hans_Holbein%2C_the_Younger_-_Sir_Thomas_More_-_Google_Art_Project.jpg"],
  'adam smith': ['adam-smith','Adam_Smith_The_Muir_portrait.jpg'],
  'karl marx': ['karl-marx','Karl_marx_nypl.jpg']
}
export function thinkerPortrait(name: string, wikidataId?:string) {
  const portrait=portraitInfo(name,wikidataId)
  if(portrait) return {image:'/portraits/'+portrait.asset,source:'https://commons.wikimedia.org/wiki/File:'+encodeURIComponent(portrait.file)}
  const key = name.trim().toLowerCase()
  const figure = epicFigure(key)
  if (figure) return {image:'/portraits/'+key+'.jpg',source:'https://commons.wikimedia.org/wiki/File:'+encodeURIComponent(figure.file.replaceAll(' ','_'))}
  const entry = portraits[key === 'michel de nostredame' ? 'nostradamus' : key]
  return Array.isArray(entry) ? {image:'/portraits/'+entry[0]+'.jpg',source:'https://commons.wikimedia.org/wiki/File:'+entry[1]} : undefined
}

export const philosophyEntries = new Map([
  ['thomas more',{slug:'thomas-more',summary:'English humanist, lawyer and author of Utopia (1516).'}],
  ['frantz fanon',{slug:'frantz-fanon',summary:'Martinican psychiatrist and theorist of colonialism, author of Black Skin, White Masks.'}],
  ['wilhelm von humboldt',{slug:'wilhelm-humboldt',summary:'German philosopher and linguist whose work connected language, education and human development.'}],
])
