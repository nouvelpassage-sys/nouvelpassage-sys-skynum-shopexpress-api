import {deliverNext} from './delivery.mjs';
import {difference} from './inventory.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {readFile,writeFile,rename,access,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import lockfile from 'proper-lockfile';
import {readNightCatalog} from '../../src/productAssistant/nightSalesBoxCatalog.js';
import {checkPartnerPublication} from '../../src/productAssistant/partnerPublication.js';
import {auditPartners,channelNames,requestFor} from './audit.mjs';

const run = promisify(execFile);
const here = fileURLToPath(new URL('.',import.meta.url));
const digest = value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

export async function ensureBrowser() {
  const release = await lockfile.lock(join(here,'browser-install'),{realpath:false,stale:120000});
  try {
    const marker = join(here,'node_modules','.browser-ready');
    try { await access(marker); return; } catch (e) { if(e.code!=='ENOENT') throw e; }
    await run('/bin/bash',[join(here,'install.sh')],{timeout:180000,env:{PATH:process.env.PATH}});
    await writeFile(marker,'ready\n',{mode:0o600});
  } finally { await release(); }
}

export async function checkPhoto(item,fetchImpl=fetch) {
  return Boolean(await studioPhoto(item,fetchImpl));
}

export async function studioPhoto(item,fetchImpl=fetch) {
  if (!/^https:\/\/res\.cloudinary\.com\/[a-z0-9_-]+\/image\/upload\/[^?#\s]+$/i.test(item.photoUrl)) return false;
  const url = new URL(item.photoUrl);
  if (!/^\/[a-z0-9_-]+\/image\/upload\//i.test(url.pathname)) return false;
  const response = await fetchImpl(url,{redirect:'error',signal:AbortSignal.timeout(20000)});
  if (!response.ok || !response.body || !/^image\/(jpeg|png)\b/i.test(response.headers.get('content-type')||'')) {
    await response.body?.cancel();
    return false;
  }
  const parts=[];
  let bytes = 0;
  const hash = createHash('sha256');
  for await (const chunk of response.body) {
    bytes+=chunk.length;
    if (bytes>12*1024*1024) return false;
    hash.update(chunk);
    parts.push(chunk);
  }
  return bytes>0 && hash.digest('hex')===item.photoSha256 ? Buffer.concat(parts) : null;
}

// One lock covers the read pass and any separately activated partner delivery.
export function createPartnerPreflight({queue,client,env=process.env,now=Date.now,ensure=ensureBrowser,
  audit=auditPartners,photo=checkPhoto,log=console.log}) {
  const path=join(queue.dir,'partner-preflight.json');
  let busy=false, next=0;
  return async function tick() {
    if (busy || now()<next) return;
    busy=true;
    next=now()+5*60*1000;
    let release;
    try {
      const channels=channelNames.filter(channel=>{
        try { return Boolean(requestFor(channel,[],env).credentials); } catch { return false; }
      });
      if (!channels.length) return;
      await mkdir(queue.dir,{recursive:true});
      release=await lockfile.lock(path,{realpath:false,stale:60000,update:10000});
      let state;
      try { state=JSON.parse(await readFile(path,'utf8')); }
      catch (e) { if(e.code!=='ENOENT') throw e; state={version:1,channels:{}}; }
      if(state.version!==1 || !state.channels) throw Error('Unrecognized preflight state');
      const save=async()=>{
        const tmp=path+'.'+randomUUID()+'.tmp';
        await writeFile(tmp,JSON.stringify(state),{flag:'wx',mode:0o600});
        await rename(tmp,path);
      };
      const source=await queue.read();
      if(source.version!==1) throw Error('Unknown queue');
      const jobs=Object.values(source.jobs).filter(j=>j.status==='published' && !j.hold &&
        j.provenance?.kind==='instagram-story' && j.partnerPublication?.status==='staged');
      const deployment=env.RAILWAY_DEPLOYMENT_ID;
      const pending=channels.filter(c=>{
        const previous=state.channels[c];
        if (!previous || previous.deployment!==deployment) return true;
        // Never retry a rejected login, unexpected shop, or interrupted attempt on a timer.
        return previous.status==='catalog-open' && jobs.some(j=>!previous.checked.includes(digest(j.partnerPublication)));
      });
      const deliver=()=>jobs.length && env.NIGHT_CONTENT_MODE==='publish' ?
        deliverNext({queue,client,preflight:state,env,photo:studioPhoto,log,now}) : undefined;
      if(!pending.length) { await deliver(); return; }
      const rows=pending.map(channel=>({channel,jobs:jobs.filter(j=>
        !state.channels[channel]?.checked?.includes(digest(j.partnerPublication))).slice(0,4)}));
      const batch=[...new Set(rows.flatMap(r=>r.jobs))];
      const offers=batch.length ? await readNightCatalog(client) : [];
      const validated=new Map();
      const unavailable=new Set();
      for(const job of batch) {
        const item=checkPartnerPublication(job,offers);
        if(item?.status!=='staged') continue;
        try { if (await photo(item)) validated.set(job,item); }
        catch { unavailable.add(job); }
      }
      await ensure();
      for(const row of rows) {
        const {channel}=row;
        const ready=row.jobs.filter(j=>!unavailable.has(j));
        if (row.jobs.length && !ready.length) continue;
        const items=ready.map(j=>validated.get(j)).filter(Boolean);
        const checked=state.channels[channel]?.checked??[];
        state.channels[channel]={deployment,checked,status:'checking',at:new Date(now()).toISOString()};
        await save();
        const reports=await audit(items,env,undefined,[channel]);
        const report=reports[channel];
        if(report.status==='catalog-open') checked.push(...ready.map(j=>digest(j.partnerPublication)));
        const {scan,...access}=report;
        const result={...access,review:ready.length-items.length};
        if (scan) {
          const {fingerprints,...summary}=scan;
          state.references??={};
          state.references[channel]??=fingerprints;
          // Keep older observations, including rows for which no price could be parsed.
          // Only compare like-for-like sets once every price and image path is known.
          state.pricedReferences??={};
          if (channel==='uklon' && !state.previewPathVersion) {
            if (state.pricedReferences.uklon) state.timestampedPreview=state.pricedReferences.uklon;
            delete state.pricedReferences.uklon;
            state.previewPathVersion=2;
          }
          const prior=state.pricedReferences[channel];
          const complete=!summary.unknownPrices && !summary.missingImages;
          if (complete && !prior) state.pricedReferences[channel]=fingerprints;
          result.inventory={...summary,delta:complete && prior ? difference(prior,fingerprints) : null};
        } else if (report.status==='catalog-open') result.inventory='incomplete';
        // Keep evidence for all jobs across batches and restarts. Never infer absence or delivery.
        state.observations??={};
        for (const job of ready) {
          const key=digest(job.partnerPublication);
          const index=items.indexOf(validated.get(job));
          state.observations[key]??={};
          state.observations[key][channel]={at:state.channels[channel].at,
            result:index<0?'source-review':report.results?.[index]?.result??report.status,
            candidates:scan?.matches[index]??null};
        }
        Object.assign(state.channels[channel],result);
        await save();
        log(JSON.stringify({partnerPreflight:channel,readOnly:true,...result}));
      }
      await deliver();
    } finally {
      try { if(release) await release(); } finally { busy=false; }
    }
  };
}
