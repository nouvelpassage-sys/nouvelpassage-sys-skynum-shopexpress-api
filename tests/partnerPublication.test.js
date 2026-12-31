import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {preparePartnerPublication,checkPartnerPublication} from '../src/productAssistant/partnerPublication.js';
import {NightContentQueue,NightContentWorker} from '../src/productAssistant/nightContentQueue.js';
import {createNightRuntime} from '../src/productAssistant/nightRuntime.js';

function fixture() {
  const accountId='17841459096366205', storyId='10000000000001', id=`instagram-story:${accountId}:${storyId}`;
  const sha256='a'.repeat(64), price=1690;
  const draft={id:'night-'+createHash('sha256').update(id).digest('hex').slice(0,24),sku:'BQ-100000',
    nameUk:'Букет',descriptionUk:'Гортензія',category:'Букети',price,sourceImageSha256:sha256,sourceGroupJobId:id,
    photoFileId:'instagram-original:'+sha256,photoStudio:{ready:true},processedPhotoFingerprint:{sha256:'b'.repeat(64)},
    photoUrl:'https://res.cloudinary.com/shop/image/upload/v1/flowers.png'};
  const job={id,status:'published',price,priceSource:'publication',prices:{salesbox:price},
    channels:{salesbox:{status:'verified',remoteId:'one'}},preparation:{status:'done',result:{ready:true,draft}},
    provenance:{kind:'instagram-story',accountId,storyId,sha256,priceVerified:true,priceText:'1690 грн',
      permalink:'https://www.instagram.com/stories/nouvel.amour.kyiv/123456/'}};
  const offer={id:'one',externalId:draft.id,internalId:draft.sku,name:draft.nameUk,description:draft.descriptionUk,
    price,originalURL:draft.photoUrl,available:true,availableStatus:'AVAILABLE'};
  return {job,draft,offer};
}

test('single markup, same photo, one logical route for Uklon, no partner success inferred',()=>{
  const {job,draft,offer}=fixture();
  const item=preparePartnerPublication(job);
  assert.equal(item.priceKop,202800);
  assert.equal(item.baseKop,169000);
  assert.equal(item.photoUrl,draft.photoUrl);
  assert.equal(item.channels.uklon.status,'awaiting-getorder');
  assert.equal(item.channels.loko.status,'awaiting-access');
  assert.equal(item.channels.getorder.status,'awaiting-access');
  job.partnerPublication=item;
  assert.deepEqual(checkPartnerPublication(job,[offer]),item);
  for(const patch of [{available:false},{price:1900},{internalId:'another'},{id:'other'},{originalURL:'other'}]){
    assert.equal(checkPartnerPublication(job,[{...offer,...patch}]).status,'review');
  }
  assert.equal(checkPartnerPublication(job,[offer,offer]).status,'review');
  job.partnerPublication.priceKop=243360;
  assert.equal(checkPartnerPublication(job,[offer]).reason,'staged-data-changed');
});

test('owner override and exact manual review take priority over old overlay only on same story',()=>{
  const {job,draft}=fixture();
  draft.price=job.price=job.prices.salesbox=1000;
  job.provenance.priceText='860 ₴';
  job.priceSource='owner';
  assert.equal(preparePartnerPublication(job).status,'review');
  job.priceReview={source:'owner-2026-12-31',at:'2026-12-31T00:00:00Z',sourcePublicId:'123456',price:1000};
  assert.equal(preparePartnerPublication(job).priceKop,120000);
  job.priceSource='publication';
  job.provenance.priceVerified=false;
  job.priceReview.source='instagram-original-verified';
  assert.equal(preparePartnerPublication(job).priceKop,120000);
  job.priceReview.sourcePublicId='wrong';
  assert.equal(preparePartnerPublication(job).status,'review');
});

test('no fallback, incorrect source, failed studio, uncertain or ambiguous story',()=>{
  for(const change of [j=>j.hold='duplicate',j=>j.priceSource='default-1500',j=>j.price=2000,
    j=>j.provenance.priceText='1690 грн 2000 грн',j=>j.provenance.priceVerified=false,
    j=>j.provenance.accountId='wrong',j=>j.channels.salesbox.status='uncertain',j=>j.status='draft',
    j=>j.preparation.result.draft.photoStudio.ready=false,j=>j.preparation.result.draft.photoUrl='http://bad.invalid/',
    j=>j.provenance.sha256='f'.repeat(64),j=>j.preparation.result.draft.sourceGroupJobId='wrong']){
    const {job}=fixture();change(job);
    assert.equal(preparePartnerPublication(job).status,'review');
  }
  assert.equal(preparePartnerPublication({id:'telegram'}),null);
});

test('a verified write or reconciled write persists a single handoff through restart',async t=>{
  for(const exists of [true,false]){
    const dataDir=await mkdtemp(join(tmpdir(),'partner-check-'));
    t.after(()=>rm(dataDir,{recursive:true,force:true}));
    const {job}=fixture();
    job.status='queued';job.channels=exists?{salesbox:{status:'uncertain'}}:{};
    const config={mode:'publish',chatId:'-123'};
    const {queue,worker}=createNightRuntime({config,dataDir,contentClient:{},imageStorage:{configured:true},
      photoStudio:{},salesBox:{canWrite:()=>true}});
    await queue.transaction(s=>{s.jobs[job.id]=job;});
    let writes=0;
    worker.adapters.salesbox={reconcile:async()=>exists||writes?{status:'verified',remoteId:'one'}:{status:'absent'},
      publish:async()=>{writes++;}};
    await worker.tick();
    const reopened=new NightContentQueue({dataDir,chatId:config.chatId});
    const saved=(await reopened.read()).jobs[job.id];
    assert.equal(saved.status,'published');
    assert.equal(saved.partnerPublication.priceKop,202800);
    assert.equal(writes,exists?0:1);
    await new NightContentWorker({queue:reopened,publicationAllowed:()=>true,prepare:async()=>assert.fail()}).tick();
    assert.deepEqual((await reopened.read()).jobs[job.id],saved);
  }
});

test('staging failures cannot erase a verified sales receipt',()=>{
  const {job}=fixture();
  new NightContentWorker({preparePartner:()=>{throw Error('unavailable');}}).markPublished(job);
  assert.equal(job.status,'published');
  assert.equal(job.channels.salesbox.status,'verified');
  assert.equal(job.partnerPublication.status,'review');
});
