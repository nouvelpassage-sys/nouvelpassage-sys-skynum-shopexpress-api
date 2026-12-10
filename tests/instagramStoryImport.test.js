import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import jpeg from 'jpeg-js';
import {NightContentQueue} from '../src/productAssistant/nightContentQueue.js';
import {importInstagramStory,withInstagramOriginals} from '../src/productAssistant/instagramStoryImport.js';
const pixels=Buffer.alloc(64*64*4);
for(let y=0;y<64;y++)for(let x=0;x<64;x++){const i=(y*64+x)*4;pixels[i]=x*4;pixels[i+1]=y*4;pixels[i+2]=(x+y)*2;pixels[i+3]=255;}
const bytes=jpeg.encode({width:64,height:64,data:pixels},80).data;
const story={accountId:'17841459096366205',storyId:'18138088858759316',permalink:'https://www.instagram.com/stories/nouvel.amour.kyiv/4049076551201117709',priceText:'1865 ₴',priceVerified:true};
const reconcile=async()=>({status:'absent',checkedOffers:143});
test('durable story intake preserves explicit price, restart identity and original bytes',async()=>{
 const dataDir=await mkdtemp(join(tmpdir(),'ig-import-'));const queue=new NightContentQueue({dataDir,chatId:'-123'});
 try {
  const job=await importInstagramStory({queue,story,bytes,reconcile});assert.equal(job.price,1865);assert.equal(job.status,'queued');
  const fresh=new NightContentQueue({dataDir,chatId:'-123'});
  assert.equal((await importInstagramStory({queue:fresh,story,bytes,reconcile:()=>{throw Error('must not retry')}})).id,job.id);
  const source=withInstagramOriginals({getFileImage:async id=>({telegram:id})},dataDir);
  assert.deepEqual(await source.getFileImage('ordinary-telegram-file'),{telegram:'ordinary-telegram-file'});
  assert.deepEqual((await source.getFileImage(job.messages.original.photo.fileId)).bytes,bytes);
  await assert.rejects(source.getFileImage('instagram-original:../../secret'));
  await assert.rejects(importInstagramStory({queue,story:{...story,priceText:'2000 грн'},bytes,reconcile}));
  const dupe=await importInstagramStory({queue,story:{...story,storyId:'18138088858759317'},bytes,reconcile});assert.equal(dupe.status,'draft');assert.equal(dupe.reason,'duplicate-story-photo');
  await writeFile(join(queue.dir,'instagram-originals',job.provenance.sha256),'corrupt');
  await assert.rejects(source.getFileImage(job.messages.original.photo.fileId));
 }finally{await rm(dataDir,{recursive:true,force:true});}
});
test('missing/conflicting/unverified prices and unresolved catalog checks never become queued',async()=>{
 for(const patch of [{priceText:''},{priceText:'1865 грн 2000 грн'},{priceVerified:false},{}]) {
  const dataDir=await mkdtemp(join(tmpdir(),'ig-hold-'));const queue=new NightContentQueue({dataDir,chatId:'-123'});
  try{const job=await importInstagramStory({queue,story:{...story,...patch},bytes,reconcile:async()=>({status:'review'})});assert.equal(job.status,'draft');if(Object.keys(patch).length)assert.equal(job.price,null);}
  finally{await rm(dataDir,{recursive:true,force:true});}
 }
});
test('foreign accounts and invalid image bytes are rejected before catalog/API calls',async()=>{
 const dataDir=await mkdtemp(join(tmpdir(),'ig-invalid-'));const queue=new NightContentQueue({dataDir,chatId:'-123'});
 try{for(const input of [{story:{...story,accountId:'123'},bytes},{story,bytes:Buffer.from('not an image')}])await assert.rejects(importInstagramStory({queue,...input,reconcile:()=>{assert.fail('API called')}}));}
 finally{await rm(dataDir,{recursive:true,force:true});}
});
