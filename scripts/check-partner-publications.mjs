import {readBotConfig} from '../src/productAssistant/env.js';
import {NightContentQueue} from '../src/productAssistant/nightContentQueue.js';
import {readNightConfig} from '../src/productAssistant/nightRuntime.js';
import {SalesBoxClient} from '../src/productAssistant/salesBoxClient.js';
import {readNightCatalog} from '../src/productAssistant/nightSalesBoxCatalog.js';
import {checkPartnerPublication} from '../src/productAssistant/partnerPublication.js';

// Private, read-only. Default to the new handoffs only. A specific SKU can audit a past publication.
async function main() {
  const [sku, ...extra] = process.argv.slice(2);
  if (extra.length || (sku !== undefined && !/^[A-Z0-9-]{2,60}$/.test(sku))) throw Error('Invalid SKU');
  const {dataDir, salesBox} = readBotConfig();
  const {chatId} = readNightConfig();
  const state = await new NightContentQueue({dataDir, chatId}).read();
  if (state.version !== 1) throw Error('Unknown queue version');
  const rows = Object.values(state.jobs).filter(j=> j.provenance?.kind === 'instagram-story' &&
    (sku ? j.preparation?.result?.draft?.sku === sku && j.status === 'published' : Boolean(j.partnerPublication)));
  if (sku && rows.length !== 1) throw Error('Ambiguous or missing SKU');
  if (!rows.length) return console.log(JSON.stringify({staged:0,review:0}));
  const offers = await readNightCatalog(new SalesBoxClient(salesBox));
  let staged = 0;
  for (const job of rows) {
    const item = checkPartnerPublication(job, offers);
    if (item.status === 'staged') staged++;
    console.log(JSON.stringify({
      auditOnly: Boolean(sku), storyId:job.provenance.storyId, status:item.status, reason:item.reason,
      sku:item.sku, salesBoxId:item.salesBoxId, baseKop:item.baseKop, priceKop:item.priceKop,
      getorder:item.channels?.getorder?.status, uklon:item.channels?.uklon?.status, loko:item.channels?.loko?.status
    }));
  }
  console.log(JSON.stringify({checked: rows.length, staged, review:rows.length-staged, offers:offers.length}));
}
main().catch(()=>{console.error('Partner check incomplete. Verify configuration, SKU, queue and SalesBox access.');process.exitCode=1;});
