import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const command = fileURLToPath(new URL('./run.sh',import.meta.url));
const fields = {getorder:'GETORDER',loko:'LOKO',uklon:'GETORDER_PREVIEW'};
export const channelNames = Object.freeze(Object.keys(fields));
const statuses = new Set(['login-required','unexpected-login','login-incomplete','store-mismatch',
  'catalog-open','launch-failed','ui-timeout','navigation-failed','check-failed']);
const verdicts = new Set(['unresolved','price-conflict','check-availability','title-price-match']);

export function requestFor(channel, staged, env) {
  if (!Object.hasOwn(fields,channel)) throw Error('Unknown storefront');
  const prefix = fields[channel];
  const user = env[prefix+'_LOGIN'];
  const password = env[prefix+'_PASSWORD'];
  if (Boolean(user?.trim()) !== Boolean(password?.trim()) || (user && !user.trim())) throw Error('Incomplete login');
  const items = staged.map(({status,sku,title,priceKop})=>{
    if (status !== 'staged' || !/^[A-Z0-9-]{2,60}$/.test(sku) || !title?.trim() ||
        !Number.isSafeInteger(priceKop) || priceKop<=0) throw Error('Invalid staged item');
    return {sku,title,priceKop};
  });
  if (new Set(items.map(i=>i.sku)).size !== items.length) throw Error('Ambiguous SKU');
  return {channel,credentials:user ? {user,password} : undefined,items};
}

export function safeReport(raw, items) {
  const {status,results,scan,issue}=JSON.parse(raw);
  if (!statuses.has(status)) throw Error('Unknown browser status');
  if (status !== 'catalog-open') return {status};
  if (!Array.isArray(results) || results.length !== items.length) throw Error('Partial read');
  const report={status,results:results.map(({sku,result},index)=>{
    if (sku !== items[index].sku || !verdicts.has(result)) throw Error('Invalid read');
    return {sku,result};
  })};
  if (!scan) {
    if (['timeout','incomplete','preview-price','preview-image','preview-sections'].includes(issue)) report.issue=issue;
    return report;
  }
  const {count,groups,missingImages,unknownPrices,fingerprints,matches}=scan;
  const valid=n=>Number.isSafeInteger(n) && n>=0 && n<=count;
  if (!valid(count) || count<1 || count>2000 || !valid(groups) || groups<1 ||
      !valid(missingImages) || !valid(unknownPrices) || !Array.isArray(fingerprints) ||
      fingerprints.length!==count || new Set(fingerprints).size!==count ||
      fingerprints.some(f=>typeof f!=='string' || !/^[a-f0-9]{64}$/.test(f)) ||
      !Array.isArray(matches) || matches.length!==items.length || !matches.every(valid))
    throw Error('Invalid inventory');
  report.scan={count,groups,missingImages,unknownPrices,fingerprints,matches};
  return report;
}

export function inspectOne(request,parse=safeReport) {
  return new Promise((resolve,reject)=>{
    const child = spawn('/bin/bash',[command],{
      env:{PATH:'/usr/bin:/bin'},stdio:['pipe','pipe','ignore'],detached:true
    });
    const kill = ()=>{try { process.kill(-child.pid,'SIGKILL'); } catch {}};
    const timer = setTimeout(kill,request.action?260000:120000);
    let stdout='';
    child.stdout.setEncoding('utf8').on('data',chunk=>{
      stdout+=chunk;
      if (stdout.length>196608) kill();
    });
    child.stdin.on('error',()=>{});
    child.on('error',reject);
    child.on('close',code=>{
      clearTimeout(timer);
      try {
        const report = parse(stdout,request.items);
        if (code!==0 && (request.action || report.status==='catalog-open')) throw Error('Incomplete check');
        resolve(report);
      } catch { reject(Error('Browser runtime unavailable')); }
    });
    child.stdin.end(JSON.stringify(request));
  });
}

export async function auditPartners(staged, env=process.env, inspect=inspectOne, channels=channelNames) {
  const reports = {};
  for (const channel of channels) {
    try { reports[channel]=await inspect(requestFor(channel,staged,env)); }
    catch { reports[channel]={status:'check-failed'}; }
  }
  return reports;
}
