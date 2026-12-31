import {readFile,open,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {readNightCatalog} from '../../src/productAssistant/nightSalesBoxCatalog.js';
import {checkPartnerPublication,preparePartnerPublication} from '../../src/productAssistant/partnerPublication.js';
import {inspectOne,requestFor} from './audit.mjs';
import {difference} from './inventory.mjs';
import {uuid,placement,normalized,digest,requireThat as guard} from './policy.mjs';

const hex=value=>typeof value==='string' && /^[0-9a-f]{64}$/.test(value);
const stamp=value=>typeof value==='string' && /^\d\d\.\d\d\.\d{4} \d\d:\d\d:\d\d$/.test(value);
const validMenu=list=>Array.isArray(list) && list.length>0 && list.length<=2000 &&
  new Set(list).size===list.length && list.every(hex);
const review=reason=>({status:'review',reason});
const stageKey=job=>digest(job.partnerPublication);
const reasons=new Set(['partial-scan','catalog-drift','image-origin','photo-review','image-read','wrong-item',
  'receipt-review','price-review','unexpected-ui','invalid-content','archive-review','similar-photo','duplicate',
  'store-mismatch','export-review','timeout','action-review','login-required','unexpected-login','login-incomplete']);

export function parseAction(raw,channel,kind) {
  const r=JSON.parse(raw);
  if(r.status==='review' && reasons.has(r.reason)) {
    const phase=['archive','pictures','form','upload','save','readback'].includes(r.phase)?r.phase:undefined;
    const point=typeof r.point==='string' && /^(forms|export|photos|actions|inventory|ui)-\d{1,4}$/.test(r.point)?r.point:undefined;
    const issue=['covered','ambiguous','resolved'].includes(r.issue)?r.issue:undefined;
    return {...review(r.reason),phase,point,issue};
  }
  if(kind==='create' && r.status==='verified' && uuid.test(r.id) && hex(r.catalog) &&
    (channel==='loko' || (channel==='getorder' && /^\d{1,14}$/.test(r.number)))) {
    return {status:'verified',id:r.id,catalog:r.catalog,...(channel==='getorder'?{number:r.number}:{})};
  }
  if(kind==='preview' && r.status==='preview' && validMenu(r.fingerprints))
    return {status:'preview',fingerprints:r.fingerprints};
  if((kind==='export' && r.status==='exported' || kind==='receipt' && r.status==='receipt') && stamp(r.receipt))
    return {status:r.status,receipt:r.receipt};
  if(kind==='probe' && r.status==='probe-ok' || kind==='before' && r.status==='clear') return {status:r.status};
  throw Error('Unknown action result');
}

export async function callBrowser(channel,item,action,bytes,env) {
  const request=requestFor(channel,[item],env);
  guard(request.credentials);
  request.action=action;
  if(bytes) Object.assign(request.items[0],{description:item.description,category:item.category,
    photoSha256:item.photoSha256,photo:bytes.toString('base64')});
  return inspectOne(request,raw=>parseAction(raw,channel,action.kind));
}

export const ledgerName='partner-delivery.json';
export async function persist(dir,state,initial=false) {
  const path=join(dir,ledgerName);
  const temp=initial?path:path+'.'+randomUUID()+'.tmp';
  const fd=await open(temp,'wx',0o600);
  try { await fd.writeFile(JSON.stringify(state)); await fd.sync(); }
  finally { await fd.close(); }
  if(!initial) await rename(temp,path);
  const parent=await open(dir,'r');
  try { await parent.sync(); } finally { await parent.close(); }
}

export function initialLedger(source,preflight,reference,receipt,env) {
  const menu=preflight.pricedReferences?.uklon;
  guard(source.version===1 && preflight.previewPathVersion===2 && validMenu(menu) &&
    digest(menu)===reference && stamp(receipt) && env.RAILWAY_SERVICE_ID && env.RAILWAY_PROJECT_ID &&
    env.RAILWAY_ENVIRONMENT_ID && env.RAILWAY_DEPLOYMENT_ID && env.NIGHT_CONTENT_MODE==='publish');
  for(const channel of ['getorder','loko','uklon']) {
    const r=preflight.channels[channel];
    guard(r.deployment===env.RAILWAY_DEPLOYMENT_ID && r.status==='catalog-open' &&
      r.inventory?.count>0 && !r.inventory.unknownPrices && !r.inventory.missingImages &&
      requestFor(channel,[],env).credentials);
    if(channel==='uklon') guard(r.inventory.count===menu.length && r.inventory.delta?.addedOrChanged===0 &&
      r.inventory.delta?.removedOrChanged===0);
  }
  const jobs=Object.values(source.jobs);
  guard(!jobs.some(j=>j.partnerPublication?.status==='staged'),'existing-handoff');
  return {version:1,enabled:true,service:env.RAILWAY_SERVICE_ID,environment:env.RAILWAY_ENVIRONMENT_ID,
    project:env.RAILWAY_PROJECT_ID,at:new Date().toISOString(),menu,receipt,
    excluded:jobs.filter(j=>j.status==='published').map(j=>digest(j.id)),records:{}};
}

function collision(job,item,jobs) {
  return jobs.some(other=>{
    if(other.id===job.id || other.status!=='published') return false;
    const d=other.preparation?.result?.draft;
    return d?.sku===item.sku || other.channels?.salesbox?.remoteId===item.salesBoxId ||
      d?.processedPhotoFingerprint?.sha256===item.photoSha256 || d?.sourceImageSha256===job.provenance.sha256 ||
      (d?.nameUk && normalized(d.nameUk)===normalized(item.title));
  });
}

export async function deliverNext({queue,client,preflight,env,photo,call=callBrowser,log=console.log,now=Date.now}) {
  let state;
  try { state=JSON.parse(await readFile(join(queue.dir,ledgerName),'utf8')); }
  catch(e) {if(e.code==='ENOENT') return;throw e;}
  if(state.enabled!==true) return;
  guard(state.version===1 && env.NIGHT_CONTENT_MODE==='publish' && state.service && state.service===env.RAILWAY_SERVICE_ID &&
    state.environment===env.RAILWAY_ENVIRONMENT_ID && state.project===env.RAILWAY_PROJECT_ID &&
    client.canWrite() && validMenu(state.menu) && stamp(state.receipt) && state.records && Array.isArray(state.excluded));
  const save=()=>persist(queue.dir,state);
  const source=await queue.read();
  guard(source.version===1);
  const jobs=Object.values(source.jobs);
  const ok=channel=>preflight.channels[channel]?.deployment===env.RAILWAY_DEPLOYMENT_ID &&
    preflight.channels[channel].status==='catalog-open';
  const time=()=>new Date(now()).toISOString();
  for(const job of jobs) {
    if(job.status!=='published' || job.hold || job.provenance?.kind!=='instagram-story' ||
        job.partnerPublication?.status!=='staged' || state.excluded.includes(digest(job.id))) continue;
    const key=digest(job.id);
    const item=preparePartnerPublication(job);
    let row=state.records[key];
    if(row?.hold || row && row.snapshot!==stageKey(job)) continue;
    const observations=preflight.observations?.[stageKey(job)];
    if(!observations) continue;
    if(!row) {
      row=state.records[key]={snapshot:stageKey(job),at:time()};
      if(item?.status!=='staged' || digest(item)!==stageKey(job) || collision(job,item,jobs)) row.hold='source-review';
      else {
        try { placement(item); requestFor('getorder',[item],env); }
        catch {row.hold='content-review';}
      }
      if(!row.hold) Object.assign(row,{sku:item.sku,priceKop:item.priceKop,salesBoxId:item.salesBoxId,photoSha256:item.photoSha256});
      await save();
      if(row.hold) {log(JSON.stringify({partnerDelivery:row.hold}));continue;}
    }
    if(item?.status!=='staged' || digest(item)!==row.snapshot) continue;
    for(const channel of ['getorder','loko','uklon']) {
      const observation=observations[channel];
      if(!row[channel] && observation && observation.candidates!==0) {
        row[channel]={...review(observation.candidates?'existing-candidate':'partial-scan'),at:time()};
        await save();
        log(JSON.stringify({partnerDelivery:channel,sku:item.sku,status:'review',reason:row[channel].reason}));
      }
    }
    const openExport=Object.entries(state.records).some(([k,r])=>k!==key &&
      (r.getorder?.status==='writing' || r.getorder?.status==='verified' && r.uklon?.status!=='exported'));
    const available=c=>!row[c] && ok(c) && observations[c]?.candidates===0;
    const createGO=available('getorder') && available('uklon') && !openExport;
    const exportGO=row.getorder?.status==='verified' && !row.uklon && ok('uklon') && ok('getorder');
    const createLO=available('loko');
    if(!createGO && !createLO && !exportGO) continue;
    const fresh=async()=>{
      const offers=await readNightCatalog(client);
      const current=(await queue.read()).jobs[job.id];
      guard(current && current.partnerPublication && stageKey(current)===row.snapshot &&
        checkPartnerPublication(current,offers)?.status==='staged' &&
        !offers.some(o=>o.id!==item.salesBoxId && (o.originalURL===item.photoUrl ||
          (o.name && normalized(o.name)===normalized(item.title)))),'source-review');
    };
    let bytes;
    try { await fresh(); bytes=await photo(item);guard(bytes && bytes.length<=10*1024*1024,'source-review'); }
    catch(error) {
      if(error.message!=='source-review') throw error;
      row.hold='source-review';await save();continue;
    }
    const invoke=async(channel,action,withImage=false)=>{
      try { return await call(channel,item,action,withImage?bytes:null,env); }
      catch { return review('unconfirmed'); }
    };
    const reserve=async channel=>{
      await fresh();
      row[channel]={status:'writing',at:time()};
      await save();
    };
    const finish=async(channel,result)=>{
      row[channel]={...result,at:time()};
      await save();
      log(JSON.stringify({partnerDelivery:channel,sku:item.sku,status:result.status,reason:result.reason}));
    };
    if(createGO) {
      const before=await invoke('uklon',{kind:'before',catalog:digest(state.menu)});
      if(before.status==='clear') {
        await reserve('getorder');
        await finish('getorder',await invoke('getorder',{kind:'create'},true));
      } else await finish('getorder',review(before.reason??'catalog-drift'));
    }
    if(row.getorder?.status==='verified' && !row.uklon && ok('uklon') && ok('getorder')) {
      const {number,id:cardId,catalog}=row.getorder;
      const preview=await invoke('uklon',{kind:'preview',before:state.menu,number},true);
      if(preview.status==='preview' && difference(state.menu,preview.fingerprints).removedOrChanged===0 &&
          preview.fingerprints.length===state.menu.length+1) {
        await reserve('uklon');
        const result=await invoke('getorder',{kind:'export',number,cardId,catalog,location:item.channels.uklon.location,
          previous:state.receipt,count:preview.fingerprints.length,deadline:now()+90000});
        if(result.status==='exported' && result.receipt!==state.receipt) {
          state.menu=preview.fingerprints;
          state.receipt=result.receipt;
          await finish('uklon',result);
        } else await finish('uklon',review(result.reason??'receipt-review'));
      } else await finish('uklon',review(preview.reason??'catalog-drift'));
    }
    if(createLO) {
      await reserve('loko');
      await finish('loko',await invoke('loko',{kind:'create'},true));
    }
    return; // One story per five-minute pass. An interrupted intent is never resubmitted.
  }
}
