import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import lockfile from 'proper-lockfile';
import {readBotConfig} from '../../src/productAssistant/env.js';
import {readNightConfig} from '../../src/productAssistant/nightRuntime.js';
import {NightContentQueue} from '../../src/productAssistant/nightContentQueue.js';
import {SalesBoxClient} from '../../src/productAssistant/salesBoxClient.js';
import {readNightCatalog} from '../../src/productAssistant/nightSalesBoxCatalog.js';
import {checkPartnerPublication} from '../../src/productAssistant/partnerPublication.js';
import {studioPhoto,ensureBrowser} from './preflight.mjs';
import {initialLedger,persist,ledgerName,callBrowser} from './delivery.mjs';
import {digest,requireThat as guard} from './policy.mjs';

async function main() {
  const [mode,sku,expected,receipt,...extra]=process.argv.slice(2);
  const {dataDir,salesBox}=readBotConfig();
  const queue=new NightContentQueue({dataDir,chatId:readNightConfig().chatId});
  const file=join(queue.dir,'partner-preflight.json');
  const release=await lockfile.lock(file,{realpath:false,stale:60000,update:10000});
  try {
    guard(!extra.length && process.env.RAILWAY_DEPLOYMENT_ID);
    if(mode==='pause' && !sku) {
      const state=JSON.parse(await readFile(join(queue.dir,ledgerName),'utf8'));
      state.enabled=false;
      await persist(queue.dir,state);
      return console.log('paused');
    }
    guard(['probe','enable'].includes(mode) && /^[A-Z0-9-]{2,60}$/.test(sku));
    const preflight=JSON.parse(await readFile(file,'utf8'));
    const source=await queue.read();
    const jobs=Object.values(source.jobs).filter(j=>j.status==='published' && j.preparation?.result?.draft?.sku===sku);
    guard(jobs.length===1);
    const item=checkPartnerPublication(jobs[0],await readNightCatalog(new SalesBoxClient(salesBox)));
    guard(item?.status==='staged');
    const bytes=await studioPhoto(item);
    guard(bytes);
    await ensureBrowser();
    const menu=preflight.pricedReferences.uklon;
    const result=await callBrowser('getorder',item,{kind:'receipt',location:item.channels.uklon.location,
      count:menu.length},null,process.env);
    console.log(JSON.stringify({reference:digest(menu),count:menu.length,result}));
    if(mode==='probe') {
      let ok=result.status==='receipt';
      for(const channel of ['getorder','loko']) {
        const check=await callBrowser(channel,item,{kind:'probe'},bytes,process.env);
        console.log(JSON.stringify({channel,check}));
        ok=ok && check.status==='probe-ok';
      }
      if(!ok) process.exitCode=2;
      return;
    }
    guard(result.status==='receipt' && result.receipt===receipt);
    const state=initialLedger(await queue.read(),preflight,expected,receipt,process.env);
    await persist(queue.dir,state,true);
    console.log(JSON.stringify({enabled:true,excluded:state.excluded.length,records:0}));
  } finally {await release();}
}
main().catch(()=>{console.error('Control check incomplete. Verify deployment, lock, original and receipt.');process.exitCode=1;});
