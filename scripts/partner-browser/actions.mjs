import {openStore,readInventory,stores,onRoute} from './ui.mjs';
import {createCard} from './forms.mjs';
import {exportMenu,readReceipt} from './export.mjs';
import {absent,complete,digest,onlyAddition,requireThat as guard} from './policy.mjs';
import {photoFile,checkPictures} from './photos.mjs';

export async function act(page,blank,request) {
  const {action,channel,credentials,items}=request;
  const item=items[0];
  guard(items.length===1 && credentials);
  const access=await openStore(page,channel,credentials);
  if(access.status!=='catalog-open') return {status:'review',reason:access.status};
  const initial=await readInventory(page,channel,items);
  guard(onRoute(page.url(),stores[channel].url) &&
    stores[channel].identity.test(await page.locator('body').innerText()),'store-mismatch');
  complete(initial.scan);
  if (channel==='uklon') {
    if(action.kind==='preview') {
      const card=onlyAddition(action.before,initial,item,'uklon',action.number);
      guard(card.description?.trim().replace(/\s+/g,' ')===item.description.trim().replace(/\s+/g,' '),'wrong-item');
      await checkPictures(blank,channel,item,[card],true);
      return {status:'preview',fingerprints:initial.scan.fingerprints};
    }
    guard(action.kind==='before' && digest(initial.scan.fingerprints)===action.catalog,'catalog-drift');
    absent(initial,item);
    return {status:'clear'};
  }
  if(action.kind==='export') {
    guard(channel==='getorder');
    return exportMenu(page,action,initial,item);
  }
  if(action.kind==='receipt') {
    guard(channel==='getorder');
    return {status:'receipt',receipt:await readReceipt(page,action.location,action.count)};
  }
  guard(['probe','create'].includes(action.kind));
  photoFile(item);
  if(action.kind==='create') absent(initial,item);
  return createCard(page,blank,channel,item,initial,action.kind==='create');
}
