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

import {checkPhoto,createPartnerPreflight} from '../scripts/partner-browser/preflight.mjs';
import {readFile, readdir} from 'node:fs/promises';

test('preflight requires the original stored image bytes and rejects redirects or new origins',async()=>{
  const {job}=fixture();
  const item=preparePartnerPublication(job);
  const bytes=Buffer.from('studio-output');
  item.photoSha256=createHash('sha256').update(bytes).digest('hex');
  const get=async (url,options)=>{
    assert.equal(url.href,item.photoUrl);
    assert.equal(options.redirect,'error');
    return new Response(bytes,{headers:{'content-type':'image/png'}});
  };
  assert.equal(await checkPhoto(item,get),true);
  assert.equal(await checkPhoto({...item,photoSha256:'0'.repeat(64)},get),false);
  assert.equal(await checkPhoto(item,async()=>new Response(bytes)),false);
  assert.equal(await checkPhoto({...item,photoUrl:'https://untrusted.example/a'},get),false);
});

async function preflightFixture(t) {
  const dir=await mkdtemp(join(tmpdir(),'nouvel-reader-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const {job,offer}=fixture();
  job.partnerPublication=preparePartnerPublication(job);
  const state={version:1,jobs:{[job.id]:job}};
  const log=[],calls=[];
  let time=1;
  const opts={queue:{dir,read:async()=>state},
    env:{RAILWAY_DEPLOYMENT_ID:'first',GETORDER_LOGIN:'example',GETORDER_PASSWORD:'sensitive'},
    client:{getOffers:async({page})=>({success:true,data:page===1?[offer]:[]})},
    now:()=>time,ensure:async()=>{},photo:async()=>true,log:value=>log.push(value),
    audit:async(items,env,inspect,[channel])=>{
      calls.push([channel,items.map(i=>i.sku)]);
      return {[channel]:{status:'catalog-open',results:items.map(i=>({sku:i.sku,result:'unresolved'}))}};
    }};
  return {opts,dir,job,offer,state,calls,log,advance:()=>{time+=300001;}};
}

test('no login, installation, or ledger with missing credentials',async t=>{
  const {opts,dir,calls}=await preflightFixture(t);
  delete opts.env.GETORDER_PASSWORD;
  opts.ensure=async()=>assert.fail('no install');
  await createPartnerPreflight(opts)();
  assert.deepEqual(calls,[]);
  assert.deepEqual(await readdir(dir),[]);
});

test('one unattended read, no modification of the queue, no credential logs, no replay after restart',async t=>{
  const {opts,dir,job,state,calls,log,advance}=await preflightFixture(t);
  const original=JSON.stringify(state);
  const tick=createPartnerPreflight(opts);
  await Promise.all([tick(),tick()]);
  advance();
  await tick();
  await createPartnerPreflight(opts)();
  assert.deepEqual(calls,[['getorder',[job.partnerPublication.sku]]]);
  const ledger=await readFile(join(dir,'partner-preflight.json'),'utf8');
  assert.equal(JSON.parse(ledger).channels.getorder.results[0].result,'unresolved');
  assert.equal((ledger+log.join('')).includes('sensitive'),false);
  assert.equal(original,JSON.stringify(state));
});

test('failed login stops only its channel, including after a process restart',async t=>{
  const {opts,calls,job,state,advance}=await preflightFixture(t);
  Object.assign(opts.env,{LOKO_LOGIN:'login',LOKO_PASSWORD:'sample'});
  state.jobs={};
  const normal=opts.audit;
  opts.audit=async(...args)=>{
    const report=await normal(...args);
    return report.getorder ? {getorder:{status:'login-incomplete'}} : report;
  };
  const tick=createPartnerPreflight(opts);
  await tick();
  state.jobs[job.id]=job;
  advance();
  await tick();
  await createPartnerPreflight(opts)();
  assert.deepEqual(calls,[['getorder',[]],['loko',[]],['loko',[job.partnerPublication.sku]]]);
});

test('price or image drift excludes affected SKU from all browser requests',async t=>{
  for (const reason of ['price','photo']) {
    const {opts,calls,offer,log}=await preflightFixture(t);
    if(reason==='price') offer.price++;
    else opts.photo=async()=>false;
    await createPartnerPreflight(opts)();
    assert.deepEqual(calls,[['getorder',[]]]);
    assert.equal(JSON.parse(log[0]).review,1);
  }
});

test('a temporary image error allows a later read with no sign-in on a failed download',async t=>{
  const {opts,calls,advance}=await preflightFixture(t);
  let offline=true;
  opts.photo=async()=>{if(offline) throw Error('offline');return true;};
  const tick=createPartnerPreflight(opts);
  await tick();
  assert.deepEqual(calls,[]);
  offline=false;
  advance();
  await tick();
  assert.deepEqual(calls,[['getorder',['BQ-100000']]]);
});

test('retain first inventory reference and per-job results across a redeploy without replaying',async t=>{
  const {opts,dir,advance}=await preflightFixture(t);
  const original=opts.audit;
  let fingerprint='a'.repeat(64);
  opts.audit=async(...args)=>{
    const report=await original(...args);
    report.getorder.scan={count:1,groups:1,missingImages:0,unknownPrices:0,
      fingerprints:[fingerprint],matches:args[0].map(()=>1)};
    return report;
  };
  await createPartnerPreflight(opts)();
  advance();
  opts.env.RAILWAY_DEPLOYMENT_ID='next';
  fingerprint='b'.repeat(64);
  await createPartnerPreflight(opts)();
  const ledger=JSON.parse(await readFile(join(dir,'partner-preflight.json'),'utf8'));
  assert.deepEqual(ledger.references.getorder,['a'.repeat(64)]);
  assert.deepEqual(ledger.channels.getorder.inventory.delta,{removedOrChanged:1,addedOrChanged:1});
  assert.equal(Object.values(ledger.observations)[0].getorder.candidates,1);
  assert.equal(ledger.channels.getorder.results.length,0);
});

test('an incomplete price read never replaces or supplies a priced reference',async t=>{
  const {opts,dir,advance}=await preflightFixture(t);
  const original=opts.audit;
  const ledger=async()=>JSON.parse(await readFile(join(dir,'partner-preflight.json'),'utf8'));
  for (const [symbol,unknownPrices] of [['a',1],['b',0],['c',1]]) {
    opts.env.RAILWAY_DEPLOYMENT_ID=symbol;
    opts.audit=async(...args)=>{
      const report=await original(...args);
      report.getorder.scan={count:1,groups:1,missingImages:0,unknownPrices,
        fingerprints:[symbol.repeat(64)],matches:args[0].map(()=>1)};
      return report;
    };
    await createPartnerPreflight(opts)();
    assert.equal((await ledger()).channels.getorder.inventory.delta,null);
    advance();
  }
  assert.deepEqual((await ledger()).references.getorder,['a'.repeat(64)]);
  assert.deepEqual((await ledger()).pricedReferences.getorder,['b'.repeat(64)]);
});

test('preserve previous preview evidence separately when switching the path format',async t=>{
  const {opts,dir}=await preflightFixture(t);
  const path=join(dir,'partner-preflight.json');
  const old=['a'.repeat(64)],fresh=['b'.repeat(64)];
  const {writeFile}=await import('node:fs/promises');
  await writeFile(path,JSON.stringify({version:1,channels:{},pricedReferences:{uklon:old}}));
  opts.env={GETORDER_PREVIEW_LOGIN:'example',GETORDER_PREVIEW_PASSWORD:'sample'};
  const original=opts.audit;
  opts.audit=async(...args)=>{
    const report=await original(...args);
    report.uklon.scan={count:1,groups:1,missingImages:0,unknownPrices:0,fingerprints:fresh,matches:[1]};
    return report;
  };
  await createPartnerPreflight(opts)();
  const state=JSON.parse(await readFile(path,'utf8'));
  assert.deepEqual(state.timestampedPreview,old);
  assert.deepEqual(state.pricedReferences.uklon,fresh);
  assert.equal(state.channels.uklon.inventory.delta,null);
});

import {initialLedger,persist,deliverNext,parseAction,ledgerName} from '../scripts/partner-browser/delivery.mjs';
import {digest,placement,receipt,onlyAddition,absent} from '../scripts/partner-browser/policy.mjs';
import {productImage,photoFile,distance,framedDistance} from '../scripts/partner-browser/photos.mjs';

const firstMenu=['1'.repeat(64)],nextMenu=[...firstMenu,'2'.repeat(64)];
const firstTime='01.01.2026 11:00:00',nextTime='01.01.2026 11:01:00';
const exampleId='00000000-0000-0000-0000-000000000001';

async function deliveryFixture(t) {
  const f=await preflightFixture(t);
  const {dir,state,job,opts}=f;
  const env={...opts.env,RAILWAY_SERVICE_ID:'service',RAILWAY_PROJECT_ID:'project',
    RAILWAY_ENVIRONMENT_ID:'environment',NIGHT_CONTENT_MODE:'publish',LOKO_LOGIN:'user',LOKO_PASSWORD:'sample',
    GETORDER_PREVIEW_LOGIN:'user',GETORDER_PREVIEW_PASSWORD:'sample'};
  const channels={},obs={};
  for(const name of ['getorder','loko','uklon']) {
    channels[name]={deployment:'first',status:'catalog-open',inventory:{count:1,delta:{removedOrChanged:0,addedOrChanged:0}}};
    obs[name]={candidates:0,result:'unresolved'};
  }
  const preflight={previewPathVersion:2,pricedReferences:{uklon:firstMenu},channels,
    observations:{[digest(job.partnerPublication)]:obs}};
  const init=(source={jobs:{},version:1})=>initialLedger(source,preflight,digest(firstMenu),firstTime,env);
  const initial=init();
  const read=async()=>JSON.parse(await readFile(join(dir,ledgerName),'utf8'));
  const calls=[];
  const args={...opts,preflight,env,client:{...opts.client,canWrite:()=>true},photo:async()=>Buffer.from('fixture'),
    call:async(channel,item,a)=>{
      calls.push(channel+'-'+a.kind);
      assert.equal(item.priceKop,202800);
      if(a.kind==='before') return {status:'clear'};
      if(a.kind==='preview') return {status:'preview',fingerprints:nextMenu};
      const persisted=(await read()).records[digest(job.id)];
      assert.equal(persisted[a.kind==='export'?'uklon':channel].status,'writing');
      if(a.kind==='export') return {status:'exported',receipt:nextTime};
      return {status:'verified',id:exampleId,number:'42',catalog:'3'.repeat(64)};
    }};
  return {...f,args,initial,init,read,calls,obs,run:()=>deliverNext(args),save:()=>persist(dir,initial,true)};
}

test('opt in once only, do not replay existing jobs or write from a different deployment environment',async t=>{
  const f=await deliveryFixture(t);
  await f.run();
  assert.throws(()=>f.init(f.state));
  f.initial.excluded=[digest(f.job.id)];
  await f.save();
  await assert.rejects(f.save());
  await f.run();
  f.args.env.RAILWAY_SERVICE_ID='other';
  await assert.rejects(f.run());
  assert.deepEqual(f.calls,[]);
});

test('persist intent before each action, advance one menu, no duplicate after restart',async t=>{
  const f=await deliveryFixture(t);
  await f.save();
  await f.run();
  await f.run();
  assert.deepEqual(f.calls,['uklon-before','getorder-create','uklon-preview','getorder-export','loko-create']);
  assert.deepEqual((await f.read()).menu,nextMenu);
  assert.equal((await f.read()).receipt,nextTime);
  assert.equal(f.job.partnerPublication.status,'staged');
});

test('uncertain creation never repeats and does not stop LOKO',async t=>{
  const f=await deliveryFixture(t);
  const original=f.args.call;
  f.args.call=async(...a)=>{
    const r=await original(...a);
    if(a[0]==='getorder') throw Error('untrusted message');
    return r;
  };
  await f.save();await f.run();await f.run();
  assert.deepEqual(f.calls,['uklon-before','getorder-create','loko-create']);
  const record=(await f.read()).records[digest(f.job.id)];
  assert.equal(record.getorder.reason,'unconfirmed');
  assert.equal(record.loko.status,'verified');
});

test('partial or changed menu, missing receipt or stale receipt never advances the reference',async t=>{
  for(const mode of ['changed','missing','stale']) {
    const f=await deliveryFixture(t);
    const original=f.args.call;
    f.args.call=async(...a)=>{
      const r=await original(...a);
      if(mode==='changed' && r.status==='preview') return {...r,fingerprints:['4'.repeat(64),'5'.repeat(64)]};
      if(r.status==='exported') return mode==='missing'?{status:'review'}:{...r,receipt:firstTime};
      return r;
    };
    await f.save();await f.run();await f.run();
    assert.equal(f.calls.filter(c=>c==='getorder-export').length,mode==='changed'?0:1);
    assert.deepEqual((await f.read()).menu,firstMenu);
    assert.equal((await f.read()).receipt,firstTime);
  }
});

test('skip holds, duplicate photos, review, repriced sources, pre-existing titles and interrupted claims',async t=>{
  for (const mode of ['hold','duplicate','source','price','candidate','interrupted','pause']) {
    const f=await deliveryFixture(t);
    if(mode==='hold') f.job.hold='hold';
    if(mode==='duplicate') f.state.jobs.other={...f.job,id:'other',partnerPublication:null};
    if(mode==='source') f.job.partnerPublication.priceKop++;
    if(mode==='price') f.offer.price++;
    if(mode==='candidate') for(const c of Object.values(f.obs)) c.candidates=1;
    if(mode==='interrupted') f.initial.records[digest(f.job.id)]={snapshot:digest(f.job.partnerPublication),
      getorder:{status:'writing'},loko:{status:'writing'}};
    if(mode==='pause') f.initial.enabled=false;
    await f.save();await f.run();
    assert.deepEqual(f.calls,[]);
  }
});

test('allow only our studio file, supported categories and scoped CDN paths',()=>{
  const item=preparePartnerPublication(fixture().job);
  assert.equal(placement(item).pick,'Букет');
  const box={...item,sku:'BX-123',category:'Квіти в коробках'};
  assert.equal(placement({...box,description:'Троянди в кошику'}).loko,'Квіти в кошику');
  assert.equal(placement({...box,description:'Зимова хвоя та кулі'}).getorder,'Зимова історія');
  assert.throws(()=>placement({...box,title:'https://example.org'}));
  assert.throws(()=>placement({...box,category:'other'}));
  assert.throws(()=>photoFile({...box,photo:'bad'}));
  assert.ok(productImage(new URL('https://images.silpo.ua/v2/products/40x40/webp/a.png'),'loko'));
  assert.ok(!productImage(new URL('https://images.silpo.ua.example/v2/products/40x40/webp/a.png'),'loko'));
  assert.equal(distance(Array(2304).fill(40),Array(2304).fill(55)),15);
  assert.throws(()=>parseAction('{"status":"verified","id":"bad"}','getorder','create'));
});

test('require correct new id, category, one price match and preservation of old menu',()=>{
  const item=preparePartnerPublication(fixture().job);
  const card={title:item.title,id:'42',name:'Букети',price:item.priceKop,image:'photo',fingerprint:nextMenu[1]};
  const obs={scan:{matches:[1],count:2,fingerprints:nextMenu},results:[{result:'title-price-match'}],cards:[card]};
  assert.equal(onlyAddition(firstMenu,obs,item,'uklon','42'),card);
  assert.throws(()=>onlyAddition(firstMenu,obs,item,'uklon','41'));
  assert.throws(()=>absent(obs,item));
  card.price++;
  assert.throws(()=>onlyAddition(firstMenu,obs,item,'uklon','42'));
});

test('verify both HTTP receipts with exact product and location counts',()=>{
  const success='SRV_RESPONSE object {4} status : operation_success location_ids [1] location_uniq [1] 0 : '+exampleId+
    ' steps {3} categ_request {4} product_request {4} status : operation_success type : products err {3} has_err : false resp_code : 200 resp_body : null items [8] seller_request {4} status : operation_success type : sellers err {3} has_err : false resp_code : 200 resp_body : null items [1] PAYLOAD';
  assert.ok(receipt(success,exampleId,8));
  for(const [from,to] of [['200','401'],['false','true'],['sellers','other'],['[8]','[7]'],['[1]','[2]'],['operation_success','fail']])
    assert.equal(receipt(success.replace(from,to),exampleId,8),false);
});

test('partner diagnostics retain only known code positions and safe action hints',()=>{
  const review=(point,issue)=>JSON.parse(JSON.stringify(parseAction(JSON.stringify({
    status:'review',reason:'timeout',phase:'form',point,issue,stack:'private'
  }),'loko','probe')));
  assert.deepEqual(review('forms-39','covered'),{status:'review',reason:'timeout',phase:'form',point:'forms-39',issue:'covered'});
  assert.deepEqual(review('forms-39-private','private'),{status:'review',reason:'timeout',phase:'form'});
});

test('a centered white frame preserves the subject while a different photo still fails',()=>{
  const square=(margin,color)=>{
    const out=Array(2304).fill(255);
    for(let y=margin;y<24-margin;y++) for(let x=margin;x<24-margin;x++)
      out.splice((y*24+x)*4,3,...color);
    return out;
  };
  const original=square(2,[190,40,70]),thumbnail=square(7,[188,42,68]);
  assert.ok(distance(original,thumbnail)>55);
  assert.ok(framedDistance(original,thumbnail)<21);
  assert.ok(framedDistance(original,square(7,[40,170,230]))>55);
});
