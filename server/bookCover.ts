import { fetchProfileResource } from './crmProfileMedia.ts'
import sharp from 'sharp'

/** Publisher pages and direct images share the existing public-network fetch boundary. */
export async function coverFromPage(url: string) {
  const page=await fetchProfileResource(url,{maxBytes:5*1024*1024})
  let resource=page
  if (/html/i.test(page.contentType)) {
    const html=new TextDecoder().decode(page.bytes)
    const candidates:string[]=[]
    for(const match of html.matchAll(/<meta\b[^>]*>/gi)) {
      const attrs=Object.fromEntries([...match[0].matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g)].map(x=>[x[1].toLowerCase(),x[2]]))
      if(/^(og:image(?::secure_url)?|twitter:image)$/i.test(attrs.property||attrs.name||'')&&attrs.content)candidates.push(attrs.content)
    }
    for(const match of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
      try {
        const visit=(item:unknown,depth=0):void=>{
          if(depth>12||!item||typeof item!=='object')return
          if(Array.isArray(item)){item.forEach(x=>visit(x,depth+1));return}
          const row=item as Record<string,unknown>
          if(String(row['@type']).includes('Book')||String(row['@type']).includes('Product')) {
            const images=Array.isArray(row.image)?row.image:[row.image]
            for(const image of images)if(typeof image==='string')candidates.unshift(image)
          }
          if(row['@graph'])visit(row['@graph'],depth+1)
        };visit(JSON.parse(match[1]))
      } catch { /* Other structured data is optional. */ }
    }
    let found=false
    for(const candidate of [...new Set(candidates)].slice(0,5)) {
      try {resource=await fetchProfileResource(new URL(candidate.replace(/&amp;/g,'&'),page.url).href,{maxBytes:12*1024*1024});found=true;break} catch { /* Try the next declared cover. */ }
    }
    if(!found)throw Error('This page does not expose a cover image. Paste a direct image link or upload the cover.')
  }
  const image=sharp(resource.bytes,{limitInputPixels:40_000_000})
  const meta=await image.metadata()
  if(!['jpeg','png','webp','gif','avif'].includes(meta.format||'')||!meta.width||!meta.height||meta.width<80||meta.height<100)throw Error('This link did not provide a usable book cover.')
  return image.resize({width:1200,height:1800,fit:'inside',withoutEnlargement:true}).png().toBuffer()
}
