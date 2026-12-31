import {createHash} from 'node:crypto';
import {requireThat as guard} from './policy.mjs';
import {previewPhoto} from './inventory.mjs';

export function productImage(url,channel) {
  if(url.protocol!=='https:' || url.port || url.username || url.password || url.hash) return false;
  if(channel==='uklon') return previewPhoto(url);
  if(channel==='loko') return url.hostname==='images.silpo.ua' && /^\/v2\/products\/40x40\/webp\/[\w.-]+$/.test(url.pathname);
  return channel==='getorder' && url.hostname==='media.getorder.biz' &&
    /^\/product(?:_override)?\/\d+\/image\/\d+\/300\/300\/[\w.-]+$/.test(url.pathname);
}

export function photoFile(item) {
  const buffer=Buffer.from(item.photo,'base64');
  guard(buffer.length<=10*1024*1024 && createHash('sha256').update(buffer).digest('hex')===item.photoSha256,'photo-review');
  const png=buffer.subarray(0,8).toString('hex')==='89504e470d0a1a0a';
  guard(png || buffer.subarray(0,3).toString('hex')==='ffd8ff','photo-review');
  return {buffer,name:png?'product.png':'product.jpg',mimeType:png?'image/png':'image/jpeg'};
}

// Decode the actual visible CDN thumbnails in an isolated, blank browser document.
// No service login, bot environment, redirect or arbitrary URL is used for image reads.
async function thumbnail(page,src,channel) {
  const url=new URL(src);
  guard(productImage(url,channel),'image-origin');
  const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(12000)});
  guard(r.ok && /^image\/(jpeg|webp|png)\b/i.test(r.headers.get('content-type')||''),'image-read');
  const chunks=[];
  let size=0;
  for await(const part of r.body) {
    size+=part.length;
    guard(size<=8*1024*1024,'image-read');
    chunks.push(part);
  }
  return samples(page,Buffer.concat(chunks).toString('base64'));
}

async function samples(page,base64) {
  return page.evaluate(async encoded=>{
    const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))]));
    if(Math.min(bitmap.width,bitmap.height)<32) throw Error();
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=24;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='white';
    ctx.fillRect(0,0,24,24);
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(bitmap,0,0,24,24);
    bitmap.close();
    return Array.from(ctx.getImageData(0,0,24,24).data);
  },base64);
}

export function distance(a,b) {
  guard(a.length===24*24*4 && b.length===a.length,'image-read');
  let diff=0,weight=0;
  for(let i=0;i<a.length;i+=4) {
    if(Math.min(a[i],a[i+1],a[i+2],b[i],b[i+1],b[i+2])>235) continue;
    for(let j=i;j<i+3;j++) diff+=Math.abs(a[j]-b[j]);
    weight+=3;
  }
  guard(weight>30,'photo-review');
  return diff/weight;
}

// GetOrder centers the whole square on white at the editor's selected zoom.
// Compare only full, centered versions. Never crop, rotate or stretch the subject.
export function framedDistance(expected,actual) {
  let best=distance(expected,actual);
  for(let size=12;size<24;size+=2) {
    const margin=(24-size)/2;
    const framed=new Uint8ClampedArray(expected.length).fill(255);
    for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
      const src=(Math.floor((y+0.5)*24/size)*24+Math.floor((x+0.5)*24/size))*4;
      const dst=((y+margin)*24+x+margin)*4;
      for(let c=0;c<3;c++) framed[dst+c]=expected[src+c];
    }
    best=Math.min(best,distance(framed,actual));
  }
  return best;
}

export async function checkPictures(blank,channel,item,rows,existing=false) {
  const expected=await samples(blank,item.photo);
  let sources=[...new Set(rows.map(r=>r.src))];
  if(existing==='probe') {
    guard(sources.every(src=>productImage(new URL(src),channel)),'image-origin');
    const matches=rows.filter(r=>r.title===item.title && r.price===item.priceKop);
    guard(matches.length>0,'wrong-item');
    sources=[matches[0].src];
  }
  guard(sources.length>0,'photo-review');
  for(let start=0;start<sources.length;start+=5) {
    const values=await Promise.all(sources.slice(start,start+5).map(src=>thumbnail(blank,src,channel)));
    for(const pixels of values) {
      const delta=channel==='loko'?distance(expected,pixels):framedDistance(expected,pixels);
      if(existing) guard(delta<55,'photo-review');
      else guard(delta>21,'similar-photo');
    }
  }
}
