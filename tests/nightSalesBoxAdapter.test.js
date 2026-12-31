import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { fingerprintPhoto } from '../src/productAssistant/nightPhotoFingerprint.js';
import { createNightSalesBoxAdapter } from '../src/productAssistant/nightSalesBoxAdapter.js';
const night=()=>new Date('2026-11-21T21:30:00Z');
const pixels=Buffer.from(Array.from({length:64*64*4},(_,i)=>i%256));
const image=jpeg.encode({data:pixels,width:64,height:64},80).data;
async function setup(t,offers=[]) {
  const dir=await mkdtemp(join(tmpdir(),'night-adapter-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const draft={id:'night-1',sku:'sku-1',price:3000,nameUk:'Belle Nuit',descriptionUk:'Опис',photoUrl:'https://res.cloudinary.com/shop/source.jpg',sourcePhotoFingerprint:fingerprintPhoto(image)};
  const job={id:'job-1',price:3000,status:'queued',updatedAt:'v1',channels:{salesbox:{status:'writing'}},preparation:{result:{draft}}};
  let writes=0,downloads=0; const saved=[];
  const options={
    now:night,queue:{dir,read:async()=>({jobs:{[job.id]:job}})},
    store:{list:async()=>[],save:async(d)=>saved.push(d),update:async(id,patch)=>saved.push({id,...patch})},
    client:{verifyOfferCompleteness:async()=>({verified:true,issues:[]}),canWrite:()=>true,getOffers:async({page})=>({success:true,data:page===1?offers:[]}),createOfferFromDraft:async()=>{writes++;return{dryRun:false};}},
    fetchImpl:async()=>{downloads++; return new Response(image);}
  };
  return {draft,job,options,saved,counts:()=>({writes,downloads}),adapter:createNightSalesBoxAdapter(options)};
}
test('similar manually added photo blocks creation and fingerprint cache avoids downloads',async(t)=>{
  const fixture=await setup(t,[{id:'manual',originalURL:'https://res.cloudinary.com/shop/manual.jpg'}]);
  assert.equal((await fixture.adapter.reconcile(fixture.job)).reason,'similar-existing-photo');
  await fixture.adapter.reconcile(fixture.job);
  assert.deepEqual(fixture.counts(),{writes:0,downloads:1});
});
test('missing or unverified catalog image origin never establishes absence',async(t)=>{
  const fixture=await setup(t,[{id:'manual',originalURL:'http://localhost/private'}]);
  assert.equal((await fixture.adapter.reconcile(fixture.job)).reason,'catalog-photo-review-incomplete');
  assert.equal(fixture.counts().downloads,0);
});
test('source edit and daytime are checked immediately before write',async(t)=>{
  const fixture=await setup(t);
  const snapshot=structuredClone(fixture.job);
  fixture.job.hold='source-changed';
  await assert.rejects(fixture.adapter.publish(snapshot,3000));
  delete fixture.job.hold;
  const day=createNightSalesBoxAdapter({...fixture.options,now:()=>new Date('2026-11-21T10:00:00Z')});
  await assert.rejects(day.publish(snapshot,3000));
  assert.equal(fixture.counts().writes,0);
});
test('write acknowledgement is pending until persisted catalog fields are verified',async(t)=>{
  const fixture=await setup(t);
  await fixture.adapter.publish(fixture.job,3000);
  assert.equal(fixture.saved.at(-1).status,'publication-pending');
  const offer={id:'remote',externalId:fixture.draft.id,price:3000,name:fixture.draft.nameUk,description:fixture.draft.descriptionUk,originalURL:fixture.draft.photoUrl,available:true,availableStatus:'AVAILABLE'};
  fixture.options.client.getOffers=async({page})=>({success:true,data:page===1?[offer]:[]});
  assert.equal((await fixture.adapter.reconcile(fixture.job)).status,'verified');
  assert.equal(fixture.saved.at(-1).status,'published');
});

test('only explicitly approved offer IDs bypass unavailable photo comparison',async(t)=>{
  const {writeFile}=await import('node:fs/promises');
  const approved='11111111-1111-1111-1111-111111111111';
  const fixture=await setup(t,[{id:approved,originalURL:'https://res.cloudinary.com/missing.jpg'}]);
  fixture.options.fetchImpl=async()=>new Response('missing',{status:404});
  const adapter=createNightSalesBoxAdapter(fixture.options);
  assert.equal((await adapter.reconcile(fixture.job)).status,'review');
  await writeFile(join(fixture.options.queue.dir,'photo-review-exclusions.json'),JSON.stringify({version:1,approvedAt:'2026-11-21',offerIds:[approved]}));
  const result=await adapter.reconcile(fixture.job);
  assert.equal(result.status,'absent');
  assert.equal(result.excludedPhotos,1);
  fixture.options.client.getOffers=async({page})=>({success:true,data:page===1?[{id:'22222222-2222-2222-2222-222222222222',originalURL:'https://res.cloudinary.com/new-missing.jpg'}]:[]});
  assert.equal((await adapter.reconcile(fixture.job)).status,'review');
});

for (const failure of ['missing', 'unavailable']) {
  test(`incomplete ${failure} card cannot be marked published or recreated`, async (t) => {
    const fixture = await setup(t);
    const d=fixture.draft;
    fixture.options.client.getOffers=async({page})=>({success:true,data:page===1?[{id:'remote',externalId:d.id,price:d.price,name:d.nameUk,description:d.descriptionUk,originalURL:d.photoUrl,available:true,availableStatus:'AVAILABLE'}]:[]});
    fixture.options.client.verifyOfferCompleteness=async()=>{if(failure==='unavailable')throw new Error('network');return {verified:false,issues:['seo']};};
    const result=await fixture.adapter.reconcile(fixture.job);
    assert.equal(result.status,'review');
    assert.equal(result.remoteId,'remote');
    assert.equal(fixture.saved.length,0);
    assert.equal(fixture.counts().writes,0);
  });
}

test('all-day publication preserves source and price guards',async(t)=>{
 const { publicationAllowed }=await import('../src/productAssistant/nightRuntime.js');
 const f=await setup(t);
 const adapter=createNightSalesBoxAdapter({...f.options,now:()=>new Date('2026-11-21T10:00:00Z'),publicationAllowed});
 await assert.rejects(adapter.publish(f.job,999));
 f.job.hold='review'; await assert.rejects(adapter.publish(f.job,3000)); delete f.job.hold;
 await adapter.publish(f.job,3000);
 assert.equal(f.counts().writes,1);
});

const storePath = '/nouvelflowersnow/original/services/aabbcc-1122.jpg';
const cdn = 'https://dls6xvbx9xm06.cloudfront.net';
const aroma = 'https://www.nouvelamour-aroma.com.ua/wp-content/uploads/2026/12/';

test('current shop origins participate in duplicate checks and cache reads', async t => {
  for (const url of [cdn + storePath, 'https://photos.salesbox.me' + storePath, aroma + 'product.png-1.jpeg']) {
    const f = await setup(t, [{id:'manual', originalURL:url}]);
    for (let i=0; i<2; i++) assert.equal((await f.adapter.reconcile(f.job)).reason,'similar-existing-photo');
    assert.equal(f.counts().downloads,1);
  }
});

test('new image origins are restricted to exact secure store paths, without redirects', async t => {
  for (const url of ['https://other.cloudfront.net'+storePath, cdn+'.example.org'+storePath,
    cdn.replace('https:', 'http:')+storePath, cdn+':8443'+storePath, cdn.replace('//','//user@')+storePath,
    cdn+'/other/original/services/a.jpg', cdn+storePath+'?redirect=x', aroma+'../../../private.jpg',
    'https://photos.salesbox.me/unrelated.png', aroma+'file.php']) {
    const f = await setup(t, [{id:'manual',originalURL:url}]);
    assert.equal((await f.adapter.reconcile(f.job)).reason,'catalog-photo-review-incomplete');
    assert.equal(f.counts().downloads,0);
  }
  const f = await setup(t, [{id:'manual',originalURL:cdn+storePath}]);
  let options;
  const adapter = createNightSalesBoxAdapter({...f.options,fetchImpl:async (url,opts)=>{
    options=opts;
    return Response.redirect('https://example.org/other.jpg');
  }});
  assert.equal((await adapter.reconcile(f.job)).status,'review');
  assert.equal(options.redirect,'error');
});

test('one retry on a transient photo read, no write or optimistic absence on failure', async t => {
  for (const recover of [true,false]) {
    const f = await setup(t, [{id:'manual',originalURL:cdn+storePath}]);
    let calls=0;
    const adapter=createNightSalesBoxAdapter({...f.options,fetchImpl:async()=>{
      calls++;
      if(calls===1) return new Response('temporary',{status:503});
      if(!recover) throw new Error('offline');
      return new Response(image);
    }});
    assert.equal((await adapter.reconcile(f.job)).reason,recover?'similar-existing-photo':'catalog-photo-review-incomplete');
    assert.equal(calls,2);
    assert.equal(f.counts().writes,0);
  }
});

test('WebP fingerprint compares the same pixels, rejects oversized, animated or corrupt data',async t=>{
  const {fingerprintCatalogPhoto}=await import('../src/productAssistant/nightPhotoFingerprint.js');
  const {PNG}=await import('pngjs');
  // Synthetic 64x64 RGB gradient, encoded losslessly.
  const webp=Buffer.from('UklGRioAAABXRUJQVlA4TB0AAAAvP8APAM1UIKL/AQVpGzDd8W98Ajb/ExCpyxruOwA=','base64');
  const data=Buffer.from(pixels.map((v,i)=>i%4===3?255:v));
  const png=PNG.sync.write({width:64,height:64,data});
  const remote=await fingerprintCatalogPhoto(webp);
  assert.equal(remote.phash,fingerprintPhoto(png).phash);
  assert.notEqual(remote.sha256,fingerprintPhoto(png).sha256);
  const f=await setup(t,[{id:'aroma',originalURL:aroma+'candle.webp'}]);
  f.draft.sourcePhotoFingerprint=fingerprintPhoto(png);
  const adapter=createNightSalesBoxAdapter({...f.options,fetchImpl:async()=>new Response(webp)});
  assert.equal((await adapter.reconcile(f.job)).reason,'similar-existing-photo');
  const big=Buffer.from(webp);
  big.writeUInt32LE(0xfffffff,21);
  await assert.rejects(fingerprintCatalogPhoto(big),/resolution/);
  const animated=Buffer.from(webp);
  animated.write('ANIM',12);
  await assert.rejects(fingerprintCatalogPhoto(animated),/animated/);
  await assert.rejects(fingerprintCatalogPhoto(webp.subarray(0,27)));
});
