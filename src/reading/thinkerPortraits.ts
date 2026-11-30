// Public-domain originals, bundled so opening a profile works offline.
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
export function thinkerPortrait(name: string) {
  const key = name.trim().toLowerCase()
  const entry = portraits[key === 'michel de nostredame' ? 'nostradamus' : key]
  return Array.isArray(entry) ? {image:'/portraits/'+entry[0]+'.jpg',source:'https://commons.wikimedia.org/wiki/File:'+entry[1]} : undefined
}

export const philosophyEntries = new Map([
  ['thomas more',{slug:'thomas-more',summary:'English humanist, lawyer and author of Utopia (1516).'}],
  ['frantz fanon',{slug:'frantz-fanon',summary:'Martinican psychiatrist and theorist of colonialism, author of Black Skin, White Masks.'}],
  ['wilhelm von humboldt',{slug:'wilhelm-humboldt',summary:'German philosopher and linguist whose work connected language, education and human development.'}],
])
