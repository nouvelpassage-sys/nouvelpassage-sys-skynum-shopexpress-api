import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { explicitPrice } from './nightContentQueue.js';
import { fingerprintPhoto } from './nightPhotoFingerprint.js';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const account = '17841459096366205'; // Verified owner account: nouvel.amour.kyiv.

// Import acquired originals only. This does not fetch Stories or infer a price.
export async function importInstagramStory({ queue, story, bytes, reconcile }) {
  if (story.accountId !== account || !/^\d{10,25}$/.test(story.storyId ?? '')) throw new Error('Unverified Instagram source');
  const url = new URL(story.permalink);
  if (url.origin !== 'https://www.instagram.com' || !/^\/stories\/nouvel\.amour\.kyiv\/\d+\/?$/.test(url.pathname) || url.search || url.hash || url.username || url.password) throw new Error('Invalid story permalink');
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > 12*1024*1024) throw new Error('Invalid story image size');
  const fingerprint = fingerprintPhoto(bytes);
  const hash = sha(bytes), id = `instagram-story:${account}:${story.storyId}`;
  const price = story.priceVerified === true ? explicitPrice(story.priceText) : null;
  const previous = (await queue.read()).jobs[id];
  if (previous) {
    if (previous.provenance?.sha256 !== hash || previous.price !== price) throw new Error('Story changed; review existing job');
    return previous;
  }
  const fileId = `instagram-original:${hash}`;
  const preflight = await reconcile({id, preparation:{result:{draft:{id:`probe-${hash}`,sku:`probe-${hash}`,photoFileId:fileId,sourcePhotoFingerprint:fingerprint}}}});
  const reason = price === null ? 'story-price-needs-review' : preflight?.status !== 'absent' ? 'story-duplicate-check-needs-review' : null;
  const dir = join(queue.dir, 'instagram-originals');
  await mkdir(dir,{recursive:true});
  const path = join(dir, hash);
  try { await writeFile(path,bytes,{flag:'wx',mode:0o600}); } catch(error) { if(error.code!=='EEXIST') throw error; }
  if (!(await readFile(path)).equals(bytes)) throw new Error('Stored original checksum mismatch');
  const now = new Date().toISOString();
  const job = {id,status:reason?'draft':'queued',reason,createdAt:now,updatedAt:now,price,priceSource:price===null?null:'publication',prices:price===null?null:{salesbox:price},channels:{},
    provenance:{kind:'instagram-story',accountId:account,storyId:story.storyId,permalink:story.permalink,sha256:hash,priceText:story.priceText??'',priceVerified:story.priceVerified===true,preflight},
    messages:{original:{messageId:0,text:price===null?'':`${price} грн`,photo:{fileId,uniqueId:`sha256:${hash}`}}}};
  return queue.transaction(state=>{
    const existing = state.jobs[id];
    if(existing) {
      if(existing.provenance?.sha256!==hash || existing.price!==price) throw new Error('Concurrent source conflict');
      return existing;
    }
    if(Object.values(state.jobs).some(other=>other.provenance?.sha256===hash || Object.values(other.messages??{}).some(m=>m.photo?.uniqueId===`sha256:${hash}`))) {
      job.status='draft';job.reason='duplicate-story-photo';job.hold=job.reason;
    }
    state.jobs[id]=job;
    return job;
  });
}

export function withInstagramOriginals(telegram, dataDir) {
  return {getFileImage:async(fileId,options)=>{
    if(!String(fileId).startsWith('instagram-original:')) return telegram.getFileImage(fileId,options);
    const hash=fileId.slice('instagram-original:'.length);
    if(!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Invalid original identity');
    const bytes=await readFile(join(dataDir,'night-content','instagram-originals',hash));
    if(sha(bytes)!==hash) throw new Error('Instagram original checksum mismatch');
    fingerprintPhoto(bytes);
    const contentType=bytes[0]===137?'image/png':'image/jpeg';
    return {bytes,contentType,dataUrl:`data:${contentType};base64,${bytes.toString('base64')}`};
  }};
}
