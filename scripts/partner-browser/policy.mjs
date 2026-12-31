import {createHash} from 'node:crypto';
import {difference} from './inventory.mjs';

export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function requireThat(ok,reason='unexpected-ui') {
  if(!ok) throw Error(reason);
}
export const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const normalized=value=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
export function placement(item) {
  const {category,title,description,sku,priceKop}=item;
  requireThat(typeof title==='string' && title.trim()===title && normalized(title).length>=3 &&
    title.length<=120 && !/[\r\n]/.test(title) && typeof description==='string' &&
    description.trim().length>0 && description.length<=2000 &&
    !/[<>]|https?:|www\.|₴|грн|\p{Cc}(?<![\n\r])/iu.test(title+description) &&
    Number.isSafeInteger(priceKop) && priceKop>0,'invalid-content');
  const winter=/хво[яєйїю]|нобіліс|ялинов|ялиц[яіе]/iu.test(description) &&
    /зимов|новоріч|різдв|кул[іяь]|свіч/iu.test(description);
  const box=category==='Квіти в коробках' && /^BX-\d+$/.test(sku);
  const bouquet=category==='Букети' && /^BQ-\d+$/.test(sku);
  requireThat(box||bouquet,'category-review');
  if(winter) return {pick:'Зимова історія',getorder:'Зимова історія',loko:'Зимова історія'};
  if(bouquet) return {pick:'Букет',getorder:'Букети',loko:'Букети'};
  return {pick:'Аторські роботи',getorder:'Авторські роботи',
    loko:/кошик|кошику|корзин/iu.test(description)?'Квіти в кошику':'Квіти в коробці'};
}

export function complete(scan) {
  requireThat(scan?.count>0 && scan.fingerprints.length===scan.count &&
    !scan.unknownPrices && !scan.missingImages,'partial-scan');
}
export function absent(observation,item) {
  const {scan,cards}=observation;
  complete(scan);
  const title=normalized(item.title),sku=normalized(item.sku);
  requireThat(scan.matches.length===1 && scan.matches[0]===0 &&
    !cards.some(c=>normalized(c.text).includes(sku) || normalized(c.title).includes(title) ||
      normalized(c.title).replace(/(?:bq|bx)\d+$/,'')===title),'duplicate');
}

export function onlyAddition(before,observation,item,channel,number) {
  const {scan,cards,results}=observation;
  complete(scan);
  const delta=difference(before,scan.fingerprints);
  requireThat(!delta.removedOrChanged && delta.addedOrChanged===1 && scan.matches[0]===1 &&
    results[0].result==='title-price-match','catalog-drift');
  const card=cards.find(c=>!before.includes(c.fingerprint));
  requireThat(card?.title===item.title && card.price===item.priceKop && card.image,'wrong-item');
  const where=placement(item);
  if(channel==='uklon') requireThat(card.id===number && card.name===where.getorder,'wrong-item');
  if(channel==='getorder') requireThat(uuid.test(card.id) &&
    card.text.split('\ncode:\n')[0].trim().split('\n').at(-1)===where.getorder,'wrong-item');
  if(channel==='loko') requireThat(card.name===where.loko,'wrong-item');
  return card;
}

export function receipt(text,location,total) {
  if(!uuid.test(location) || !Number.isSafeInteger(total) || total<=0) return false;
  const compact=text.split('SRV_RESPONSE')[1]?.split('PAYLOAD')[0].replace(/\s+/g,' ').trim();
  if(!compact?.startsWith('object {4} status : operation_success location_ids [1] location_uniq [1] 0 : '+location+' steps {3} ')) return false;
  const step=(kind,count)=>'status : operation_success type : '+kind+
    ' err {3} has_err : false resp_code : 200 resp_body : null items ['+count+']';
  return compact.endsWith('product_request {4} '+step('products',total)+' seller_request {4} '+step('sellers',1));
}
