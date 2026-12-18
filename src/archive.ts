import { Archive } from 'libarchive.js/main.js'
Archive.init({ workerUrl: '/vendor/libarchive/worker-bundle.js' })
function naturalCompare(a:string,b:string){return a.localeCompare(b,undefined,{numeric:true,sensitivity:'base'})}
function collectImages(node:any,prefix=''):Array<{name:string;file:any}> {
  const found:Array<{name:string;file:any}>=[]
  if(!node||typeof node!=='object')return found
  for(const [name,value] of Object.entries(node)){
    const path=prefix?`${prefix}/${name}`:name
    if(/\.(jpe?g|png|webp|gif|avif)$/i.test(name)&&value&&typeof (value as any).arrayBuffer==='function')found.push({name:path,file:value})
    else if(value&&typeof value==='object'&&!(value instanceof File))found.push(...collectImages(value,path))
  }
  return found
}
export async function unpackComic(blob:Blob,filename:string):Promise<string[]> {
  const archive=await Archive.open(new File([blob],filename))
  const tree=await archive.extractFiles()
  const images=collectImages(tree).sort((a,b)=>naturalCompare(a.name,b.name))
  if(!images.length)throw new Error('No supported page images were found in this comic.')
  const urls:string[]=[]
  for(const item of images){const data=await item.file.arrayBuffer();urls.push(URL.createObjectURL(new Blob([data],{type:mime(item.name)})))}
  return urls
}
function mime(name:string){const ext=name.split('.').pop()?.toLowerCase();return ext==='png'?'image/png':ext==='webp'?'image/webp':ext==='gif'?'image/gif':ext==='avif'?'image/avif':'image/jpeg'}