const { readFile, writeFile } = require('node:fs/promises')
const { join } = require('node:path')

const names = {
  today: 'Today', library: 'Library', bookshelf: 'Bookshelf', write: 'Writing',
  people: 'People', todos: 'To-do', search: 'Search', quotes: 'Quotes', maps: 'Maps',
  graph: 'Knowledge graph', topics: 'Topics', knowledge: 'Knowledge pages', review: 'Review',
  sources: 'Sources', vocabulary: 'Vocabulary', applications: 'Applications', explore: 'Explore',
}
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;')

async function writeGallery(directory) {
  const { screens, journeys } = JSON.parse(await readFile(join(directory, 'screens.json'), 'utf8'))
  const options = new Map()
  const sections = Object.entries(journeys).map(([route, journey]) => {
    const pictures = screens.filter(screen => screen.route === route && screen.image).map(screen => {
      const key = [screen.width, screen.height, screen.textScale, screen.theme].join('-')
      const label = screen.width + ' × ' + screen.height + ' · ' + screen.textScale * 100 + '% text · ' + screen.theme
      options.set(key, label)
      return '<figure data-size="' + escape(key) + '"><figcaption>' + escape(label) + '</figcaption>' +
        '<a href="' + escape(screen.image) + '"><img loading="lazy" width="' + screen.width + '" height="' + screen.height +
        '" src="' + escape(screen.image) + '" alt="' + escape(names[route] + ' at ' + label) + '"></a></figure>'
    })
    return '<section id="' + escape(route) + '"><h2>' + escape(names[route] || route) +
      '</h2><p>' + escape(journey.checked || journey.error) + '</p>' + pictures.join('') + '</section>'
  })
  const menu = Array.from(options, ([key, label]) => '<option value="' + escape(key) + '">' + escape(label) + '</option>').join('')
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Worldview · Screen walkthrough</title>
<style>*{box-sizing:border-box}body{margin:auto;max-width:86rem;padding:clamp(1rem,4vw,4rem);font:1rem/1.55 system-ui,sans-serif;color:#262b28;background:#f7f7f4}h1,h2{line-height:1.18;font-weight:550}h1{font-size:clamp(2rem,5vw,4rem);letter-spacing:-.055em;margin:.2em 0}h2{font-size:1.65rem;margin:0}p{max-width:72ch}nav{display:flex;gap:.4rem 1rem;flex-wrap:wrap}a{color:#205d4f;text-underline-offset:.2em}a:focus-visible,select:focus-visible{outline:3px solid #1a6784;outline-offset:3px}select{font:inherit;padding:.4em;max-width:100%}section{border-top:1px solid #c8cec8;margin-top:2.5rem;padding-top:1.5rem}figure{margin:0}figcaption{font-size:.85rem;color:#505951;margin-bottom:.55rem}img{display:block;height:auto;max-width:100%;border:1px solid #c8cec8}label{display:block;margin:1.2rem 0;font-weight:550}[hidden]{display:none}</style>
<main><h1>Worldview screen walkthrough</h1><p>These images come from the 0.1.3 desktop interface using a disposable workspace. Each screen includes the action exercised there. Select an image to open its full resolution.</p>
<nav aria-label="Screens">${Object.keys(journeys).map(route => '<a href="#' + escape(route) + '">' + escape(names[route] || route) + '</a>').join('')}</nav>
<label>Display <select id="display">${menu}</select></label>
${sections.join('')}<p><a href="writing.pdf">Open the printed Writing sample</a> · <a href="screens.json">Open the measurements</a></p></main>
<script>const display=document.getElementById('display');function selectSize(){for(const figure of document.querySelectorAll('figure'))figure.hidden=figure.dataset.size!==display.value}display.addEventListener('change',selectSize);selectSize()</script></html>`
  await writeFile(join(directory, 'index.html'), html)
}

module.exports = { writeGallery }
if (require.main === module) writeGallery(process.argv[2]).catch(error => { console.error(error); process.exitCode = 1 })
