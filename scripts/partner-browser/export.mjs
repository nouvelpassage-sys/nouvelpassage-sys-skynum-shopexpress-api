import {requireThat as guard,receipt,uuid,digest} from './policy.mjs';
import {onRoute} from './ui.mjs';

const market='https://partners.getorder.biz/ua/export/market/uklon-market';
const body=page=>page.locator('body').innerText();
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const key=(page,value)=>page.getByText(value,{exact:true});
const stamp=/^\d\d\.\d\d\.\d{4} \d\d:\d\d:\d\d$/;

async function location(page,id) {
  guard(uuid.test(id));
  await page.goto(market,{waitUntil:'domcontentloaded'});
  await key(page,id).waitFor();
  const value=await body(page);
  const locations=value.match(/[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}/ig);
  guard(onRoute(page.url(),market) && locations?.length===1 && locations[0]===id &&
    value.includes('Salon Nouvel Amour Flowers') && value.includes('проспект Соборності 7А'),'store-mismatch');
  const toolbar=button(page,'Додати локацію').locator('..');
  const upload=toolbar.locator('button').filter({has:page.locator('svg path[d^="M21 15V16.2C21 17.8802"]')});
  guard(await toolbar.locator('button').count()===3 && await upload.count()===1 && await upload.isEnabled());
  return upload;
}

export async function readReceipt(page,id,count,previous) {
  await location(page,id);
  await key(page,id).click();
  await button(page,'Логи').click();
  await key(page,'send_menu').first().waitFor();
  const time=(await body(page)).split('Логи').at(-1).trim().split('\n');
  guard(time[0]==='send_menu' && stamp.test(time[1]) && time[1]!==previous,'receipt-review');
  await key(page,time[1]).click();
  await key(page,'SRV_RESPONSE').waitFor();
  const expand=page.locator('button.jsoneditor-collapsed:visible');
  await expand.first().click();
  for(const field of ['location_uniq','steps','product_request','seller_request','err','err']) {
    await key(page,field).locator('xpath=ancestor::tr[1]').locator('button.jsoneditor-collapsed').first().click();
  }
  guard(receipt(await body(page),id,count),'receipt-review');
  return time[1];
}

export async function exportMenu(page,action,initial,item) {
  const {location:id,previous,count,number,cardId,catalog}=action;
  const card=initial.cards.find(c=>c.id===cardId);
  guard(initial.results[0].result==='title-price-match' && initial.scan.matches[0]===1 &&
    card?.title===item.title && card.price===item.priceKop && card.image?.split('/')[2]===number &&
    catalog===digest(initial.scan.fingerprints),'catalog-drift');
  const last=await readReceipt(page,id,count-1);
  guard(last===previous,'receipt-review');
  const upload=await location(page,id);
  await upload.click();
  const dialog=page.getByRole('dialog').filter({hasText:'Ви впевнені?'});
  await dialog.waitFor();
  guard(onRoute(page.url(),market) && await key(page,id).isVisible() &&
    await key(dialog,'Ця дія потребує підтвердження').isVisible() && Date.now()<action.deadline,'export-review');
  await button(dialog,'Підтвердити').click();
  await dialog.waitFor({state:'hidden'});
  // Never click upload or confirm again. Only the visible operation receipt can acknowledge delivery.
  for(let attempt=0;attempt<3;attempt++) {
    await new Promise(resolve=>setTimeout(resolve,3000*(attempt+1)));
    try { return {status:'exported',receipt:await readReceipt(page,id,count,last)}; }
    catch { /* allow log propagation, read only */ }
  }
  throw Error('receipt-review');
}
