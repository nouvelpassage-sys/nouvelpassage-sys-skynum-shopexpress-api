import { open, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import shell, { inflate, setupLambdaEnvironment } from '@sparticuz/chromium';
import { chromium } from 'playwright-core';
import { inspect, stores } from './ui.mjs';
import {act} from './actions.mjs';
import {productImage} from './photos.mjs';
import {previewPhoto} from './inventory.mjs';

async function start() {
  if (!process.getuid() || !/^\/tmp\/nouvel-check\.[a-zA-Z0-9]+$/.test(tmpdir())) throw Error();
  for (const path of ['/data','/app/package.json','/tmp']) {
    const handle = await open(path,'r').catch(error=>{
      if (!['EACCES','ENOENT'].includes(error.code)) throw error;
    });
    if (handle) { await handle.close(); throw Error('Isolation failed'); }
  }
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const requestData=JSON.parse(input);
  const {channel,credentials,items=[],action}=requestData;
  if (!Object.hasOwn(stores,channel)) throw Error();
  const bin = fileURLToPath(new URL('./node_modules/@sparticuz/chromium/bin/',import.meta.url));
  await inflate(join(bin,'al2023.tar.br'));
  setupLambdaEnvironment(join(tmpdir(),'al2023','lib'));
  const executablePath = await shell.executablePath();
  // The bundled Fontconfig points at /tmp/fonts. Each launch has its own private temp root.
  await writeFile(join(tmpdir(),'fonts','fonts.conf'),
    `<fontconfig><dir>${tmpdir()}/fonts/fonts</dir><cachedir>${tmpdir()}/fonts-cache</cachedir></fontconfig>`);
  const browser = await chromium.launch({
    executablePath,headless:true,args:['--disable-gpu','--disable-webgl','--disable-dev-shm-usage'],
    env:{HOME:tmpdir(),TMPDIR:tmpdir(),LANG:'C.UTF-8',LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH+':'+tmpdir(),
      FONTCONFIG_PATH:process.env.FONTCONFIG_PATH,PATH:'/usr/bin:/bin'}
  });
  try {
    const ctx = await browser.newContext({viewport:{width:1600,height:1000},locale:'uk-UA',serviceWorkers:'block',acceptDownloads:false});
    const site = stores[channel];
    const origins = [site.url,site.login].map(url=>new URL(url).origin);
    await ctx.route('**/*',route=>{
      const request = route.request();
      const url = new URL(request.url());
      const root = channel === 'loko' ? ['silpo.ua','loko.delivery'] : ['getorder.biz'];
      const allowed = request.isNavigationRequest() ? origins.includes(url.origin) :
        root.some(d=>url.hostname===d || url.hostname.endsWith('.'+d));
      if (url.protocol!=='https:' || url.port || !allowed ||
          ['media','font'].includes(request.resourceType()) ||
          (request.resourceType()==='image' && !(channel==='uklon' && previewPhoto(url)) &&
            !(action && productImage(url,channel)))) return route.abort();
      return route.continue();
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(16000);
    if (action) {
      const blank=await browser.newPage();
      try { return await act(page,blank,requestData); }
      catch(error) {
        const reason=['partial-scan','catalog-drift','image-origin','photo-review','image-read','wrong-item',
          'receipt-review','price-review','unexpected-ui','invalid-content','archive-review','similar-photo',
          'duplicate','store-mismatch','export-review'].includes(error.message)?error.message:
          error.name==='TimeoutError'?'timeout':'action-review';
        // Never forward Playwright messages, DOM content, paths or credentials.
        const frame=/\/(forms|export|photos|actions|inventory|ui)\.mjs:(\d{1,4}):/.exec(error.stack||'');
        const point=frame ? frame[1]+'-'+frame[2] : undefined;
        const issue=error.message.includes('intercepts pointer events')?'covered':
          error.message.includes('strict mode violation')?'ambiguous':
          error.message.includes('locator resolved to')?'resolved':undefined;
        return {status:'review',reason,phase:items[0]?.phase,point,issue};
      }
    }
    return await inspect(page,channel,credentials,items);
  } finally { await browser.close(); }
}

start().then(out=>console.log(JSON.stringify(out))).catch(error=>{
  const msg = String(error.message);
  const missing = msg.match(/error while loading shared libraries: ([A-Za-z0-9.\-_]+)/);
  const status = missing ? 'missing-library:'+missing[1] : msg.includes('browserType.launch') ?
    'launch-failed' : error.name === 'TimeoutError' ? 'ui-timeout' :
    msg.includes('page.goto') ? 'navigation-failed' : 'check-failed';
  console.log(JSON.stringify({status}));
  process.exitCode=1;
});
