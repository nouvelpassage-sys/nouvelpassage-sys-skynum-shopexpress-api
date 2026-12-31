import { preparePartnerPublication } from './partnerPublication.js';
import { NightContentQueue, NightContentWorker } from './nightContentQueue.js';
import { createNightPreparation } from './nightPreparation.js';
import { createNightSalesBoxAdapter } from './nightSalesBoxAdapter.js';
import { withInstagramOriginals } from './instagramStoryImport.js';

export const CONTENT_BATCH_INTERVAL_MS = 7 * 60 * 60 * 1000;

export function publicationAllowed() { return true; }

export function readNightConfig(env = process.env) {
  const mode = env.NIGHT_CONTENT_MODE ?? 'off';
  if (!['off','collect','prepare','publish'].includes(mode)) throw new Error('Invalid NIGHT_CONTENT_MODE');
  if (mode === 'off') return { mode };
  const chatId = env.NIGHT_CONTENT_CHAT_ID;
  if (!/^-\d+$/.test(chatId ?? '')) throw new Error('Verified NIGHT_CONTENT_CHAT_ID required');
  return { mode, chatId };
}

export function createNightRuntime({ config, dataDir, telegram, store, contentClient, imageStorage, salesBox, photoStudio, now }) {
  if (config.mode === 'off') return { queue: null, worker: null };
  const queue = new NightContentQueue({ dataDir, chatId: config.chatId, ...(now ? {now} : {}) });
  if (config.mode === 'collect') return { queue, worker: null };
  if (!contentClient || !imageStorage?.configured || !photoStudio) throw new Error('Night content requires configured AI and image storage');
  if (config.mode === 'publish' && !salesBox.canWrite()) throw new Error('Night publication requires SalesBox writes enabled');
  const prepare = createNightPreparation({dataDir,telegram:withInstagramOriginals(telegram,dataDir),store,contentClient,imageStorage,photoStudio,now,publicationAllowed});
  const adapters = config.mode === 'publish' ? {
    salesbox: createNightSalesBoxAdapter({client:salesBox,store,queue,now,publicationAllowed})
  } : {};
  return { queue, worker: new NightContentWorker({
    queue, prepare, adapters, now, publicationAllowed, batchIntervalMs: CONTENT_BATCH_INTERVAL_MS,
    preparePartner: config.mode === 'publish' ? preparePartnerPublication : undefined
  }) };
}
