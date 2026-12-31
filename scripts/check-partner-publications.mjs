import {readBotConfig} from '../src/productAssistant/env.js';
import {NightContentQueue} from '../src/productAssistant/nightContentQueue.js';
import {readNightConfig} from '../src/productAssistant/nightRuntime.js';
import {SalesBoxClient} from '../src/productAssistant/salesBoxClient.js';
import {readNightCatalog} from '../src/productAssistant/nightSalesBoxCatalog.js';
import {checkPartnerPublication} from '../src/productAssistant/partnerPublication.js';

// Private, read-only. Default to the new handoffs only. A specific SKU can audit a past publication.
async function main() {
  const browser = process.argv[2] === '--browser';
  const [sku, ...extra] = process.argv.slice(browser ? 3 : 2);
  if (extra.length || (sku !== undefined && !/^[A-Z0-9-]{2,60}$/.test(sku))) throw Error('Invalid SKU');
  const {dataDir, salesBox} = readBotConfig();
  const {chatId} = readNightConfig();
  const state = await new NightContentQueue({dataDir, chatId}).read();
  if (state.version !== 1) throw Error('Unknown queue version');
  const rows = Object.values(state.jobs).filter(j=> j.provenance?.kind === 'instagram-story' &&
    (sku ? j.preparation?.result?.draft?.sku === sku && j.status === 'published' : Boolean(j.partnerPublication)));
  if (sku && rows.length !== 1) throw Error('Ambiguous or missing SKU');
  if (!rows.length && !browser) return console.log(JSON.stringify({staged:0,review:0}));
  const offers = rows.length ? await readNightCatalog(new SalesBoxClient(salesBox)) : [];
  const preflight = browser ? await import('./partner-browser/preflight.mjs') : null;
  const staged = [];
  for (const job of rows) {
    const item = checkPartnerPublication(job, offers);
    if (browser && item.status === 'staged' && !await preflight.checkPhoto(item)) {
      console.log(JSON.stringify({sku:item.sku,status:'review',reason:'processed-photo-changed'}));
      continue;
    }
    if (item.status === 'staged') staged.push(item);
    console.log(JSON.stringify({
      auditOnly: Boolean(sku), storyId:job.provenance.storyId, status:item.status, reason:item.reason,
      sku:item.sku, salesBoxId:item.salesBoxId, baseKop:item.baseKop, priceKop:item.priceKop,
      getorder:item.channels?.getorder?.status, uklon:item.channels?.uklon?.status, loko:item.channels?.loko?.status
    }));
  }
  console.log(JSON.stringify({checked: rows.length, staged:staged.length, review:rows.length-staged.length,
    offers:rows.length ? offers.length : undefined}));
  if (browser) {
    const {auditPartners} = await import('./partner-browser/audit.mjs');
    await preflight.ensureBrowser();
    const reports = await auditPartners(staged);
    for (const r of Object.values(reports)) if (r.scan) delete r.scan.fingerprints;
    console.log(JSON.stringify({readOnly:true,reports}));
    if (rows.length !== staged.length || Object.values(reports).some(r=>r.status!=='catalog-open' || !r.scan || r.scan.matches.some(n=>n!==1) ||
        r.results.some(i=>i.result!=='title-price-match'))) process.exitCode=2;
  }
}
main().catch(()=>{console.error('Partner check incomplete. Verify configuration, SKU, queue and SalesBox access.');process.exitCode=1;});
