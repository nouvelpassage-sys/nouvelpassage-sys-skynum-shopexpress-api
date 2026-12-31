import test from 'node:test';
import assert from 'node:assert/strict';
import {compareVisible,priceKop,onRoute,stores} from '../scripts/partner-browser/ui.mjs';

test('login stays bound to the observed partner origin and path',()=>{
  for (const {login} of Object.values(stores)) {
    assert.ok(onRoute(login+'?return=example',login));
    for (const url of [login.replace('https','http'),login.replace('/login','.example/login'),
      login.replace('//','//other@'),login+'/elsewhere']) assert.equal(onRoute(url,login),false);
  }
});

test('partner money uses integer kopecks without a second markup',()=>{
  for (const line of ['6 924,00 ₴','6924 ₴','6 924,00 ₴']) assert.equal(priceKop(line),692400);
  assert.equal(priceKop('20,01 ₴'),2001);
  assert.equal(priceKop('125.8 ₴'),12580);
  assert.equal(priceKop('125,8 ₴'),12580);
  assert.equal(priceKop('125.08 ₴'),12508);
  assert.equal(priceKop('125.888 ₴'),null);
  for (const line of ['0 ₴','1 20 ₴','1000','1,999 ₴','100 ₴ 200 ₴','-1 ₴']) assert.equal(priceKop(line),null);
});

test('partial, missing or duplicate rows do not authorize creation or mark publication',()=>{
  const item={title:'Example',priceKop:120000};
  const example=['Example','В продажі','1 200,00 ₴'];
  assert.equal(compareVisible(example,item,'getorder'),'title-price-match');
  assert.equal(compareVisible(['Example (1 шт.)','Доступний','1200 ₴'],item,'loko'),'title-price-match');
  assert.equal(compareVisible(['Example','1 200,00 ₴'],item,'uklon'),'title-price-match');
  assert.equal(compareVisible(['Example','В продажі','1 440,00 ₴'],item,'getorder'),'price-conflict');
  assert.equal(compareVisible(['Example','1200 ₴'],item,'getorder'),'check-availability');
  for(const lines of [[],['Example'],[...example,'Example'],[...example,'123 ₴'],['Other','1200 ₴']]){
    assert.equal(compareVisible(lines,item,'getorder'),'unresolved');
  }
});

import {requestFor,safeReport,auditPartners} from '../scripts/partner-browser/audit.mjs';
const staged = [{status:'staged',sku:'BQ-999',title:'Example',priceKop:120000,photoUrl:'private'}];

test('send only one login and the checked product fields to each process',()=>{
  const env={GETORDER_LOGIN:'user',GETORDER_PASSWORD:'example',OTHER:'not-shared'};
  assert.deepEqual(requestFor('getorder',staged,env),{channel:'getorder',credentials:{user:'user',password:'example'},
    items:[{sku:'BQ-999',title:'Example',priceKop:120000}]});
  for(const other of ['uklon','loko']) assert.equal(requestFor(other,staged,env).credentials,undefined);
  for(const items of [[...staged,...staged],[{...staged[0],status:'review'}]]) {
    assert.throws(()=>requestFor('getorder',items,env));
  }
  assert.throws(()=>requestFor('loko',staged,{LOKO_LOGIN:'partial'}));
});

test('do not echo arbitrary browser output or treat partial reads as success',async()=>{
  const ok={sku:'BQ-999',result:'title-price-match',secret:'hidden'};
  const raw=results=>JSON.stringify({status:'catalog-open',results,other:'hidden'});
  assert.deepEqual(safeReport(raw([ok]),staged),{status:'catalog-open',results:[{sku:ok.sku,result:ok.result}]});
  for (const rows of [[],[ok,ok],[{...ok,sku:'BQ-000'}],[{...ok,result:'published'}]]) {
    assert.throws(()=>safeReport(raw(rows),staged));
  }
  const calls=[];
  const reports=await auditPartners(staged,{},async req=>{
    calls.push(req.channel);
    if(req.channel==='getorder') throw Error('private');
    return {status:'login-required'};
  });
  assert.deepEqual(calls,['getorder','loko','uklon']);
  assert.equal(reports.getorder.status,'check-failed');
  assert.equal(reports.uklon.status,'login-required');
  assert.equal(JSON.stringify(reports).includes('private'),false);
});

import {snapshot,difference} from '../scripts/partner-browser/inventory.mjs';

const exampleRow={id:'row',title:'Ex-ample',price:100000,image:'one'};
const catalog=rows=>snapshot([{name:'group',total:rows.length,rows}],staged);

test('guard against partial catalogs, repeated rows, empty or ambiguous groups',()=>{
  assert.throws(()=>catalog([]));
  assert.throws(()=>catalog([exampleRow,exampleRow]));
  const group={name:'group',total:2,rows:[exampleRow]};
  assert.throws(()=>snapshot([group],staged));
  group.total=1;
  assert.throws(()=>snapshot([group,group],staged));
  assert.deepEqual(catalog([exampleRow,{...exampleRow,id:'other',title:'EXAMPLE'}]).matches,[2]);
  const uncertain=catalog([{...exampleRow,price:null,image:null,title:'Something BQ-999'}]);
  assert.equal(uncertain.missingImages,1);
  assert.equal(uncertain.unknownPrices,1);
  assert.deepEqual(uncertain.matches,[1]);
});

test('track edits and removals separately from new products, including manual prices and photos',()=>{
  const old=catalog([exampleRow]).fingerprints;
  const other={...exampleRow,id:'another',title:'Second'};
  const both=catalog([other,exampleRow]).fingerprints;
  assert.deepEqual(difference(old,both),{removedOrChanged:0,addedOrChanged:1});
  assert.deepEqual(difference(both,old),{removedOrChanged:1,addedOrChanged:0});
  assert.deepEqual(difference(both,catalog([exampleRow,other]).fingerprints),{removedOrChanged:0,addedOrChanged:0});
  for (const change of [{price:120000},{id:'else'},{title:'Else'},{image:'changed'}]) {
    assert.deepEqual(difference(old,catalog([{...exampleRow,...change}]).fingerprints),{removedOrChanged:1,addedOrChanged:1});
  }
  assert.throws(()=>difference([...old,...old],old));
});

test('only validated inventory hashes, counters and aligned candidates leave the worker',()=>{
  const scan=catalog([exampleRow]);
  const read=fields=>safeReport(JSON.stringify({status:'catalog-open',results:[{sku:staged[0].sku,result:'unresolved'}],
    scan:{...scan,...fields}}),staged);
  assert.deepEqual(read({extra:'hidden'}).scan,scan);
  for(const bad of [{count:0},{count:'1'},{matches:[]},{matches:[2]},{fingerprints:['private']},
    {groups:-1},{unknownPrices:-1},{missingImages:2}]) assert.throws(()=>read(bad));
});

import {inventoryPrice,previewPhoto,reconcileRows} from '../scripts/partner-browser/inventory.mjs';

test('keep equal variant endpoints in the inventory, never collapse a real range',()=>{
  assert.equal(inventoryPrice('1 551,00 - 1 551,00 ₴',priceKop),155100);
  assert.equal(inventoryPrice('1 551,00 - 2 551,00 ₴',priceKop),null);
  assert.equal(inventoryPrice('0 - 0 ₴',priceKop),null);
  assert.equal(inventoryPrice('1200 ₴',priceKop),120000);
});

test('only allow HTTPS preview product images at the scoped CDN origin',()=>{
  const url='https://files.getorder.biz/product/12/image/13/1200/1200/photo.webp?v=2';
  assert.ok(previewPhoto(new URL(url)));
  for (const bad of [url.replace('https','http'),url.replace('biz','biz.example'),url.replace('/product/','/other/'),
    url.replace('//','//user@'),url.replace('.webp','.html')]) assert.equal(previewPhoto(new URL(bad)),false);
});

test('reconcile against the same complete inventory without reopening the store',()=>{
  const cases={
    loko:{text:'Example (1 шт.)\nDescription\nДоступний\n1200 ₴',src:'https://images.silpo.ua/v2/products/x.webp'},
    getorder:{text:'0\nCategory\ncode:\n00000000-0000-0000-0000-000000000001\nExample\nВ продажі\n1 200,00 ₴',
      src:'https://media.getorder.biz/product_override/12/image/a.jpeg'},
    uklon:{text:'1 200,00 ₴\nExample\nDescription',src:'https://files.getorder.biz/product/12/image/13/1200/1200/photo.webp'}
  };
  for(const [channel,row] of Object.entries(cases)){
    const read=rows=>reconcileRows([{name:'Category',total:rows.length,rows}],channel,staged,priceKop,compareVisible);
    assert.equal(read([row]).results[0].result,'title-price-match');
    assert.equal(read([{...row,text:row.text.replace('200','400')}]).results[0].result,'price-conflict');
    assert.throws(()=>read([row,row]));
    assert.equal(read([{...row,text:row.text.replace('Example','Another')}]).results[0].result,'unresolved');
  }
  assert.throws(()=>reconcileRows([{name:'Category',total:1,rows:[{...cases.uklon,src:''}]}],
    'uklon',staged,priceKop,compareVisible));
});

import {readInventory} from '../scripts/partner-browser/ui.mjs';

test('retry a timed out LOKO catalog read at most once in the same shop',async()=>{
  for(const scenario of ['recover','changed-shop','wrong-route','timeout-again','not-timeout','other-channel']){
    let visits=0,reads=0;
    const channel=scenario==='other-channel'?'getorder':'loko';
    const page={
      url:()=>scenario==='wrong-route'?stores.loko.login:stores[channel].url,
      goto:async url=>{assert.equal(url,stores.loko.url);visits++;},
      getByRole:()=>({waitFor:async()=>{}}),
      locator:()=>({first:()=>({waitFor:async()=>{}}),
        innerText:async()=>visits && scenario==='changed-shop'?'other':'Nouvel Amour Flowers м. Київ, пр.Соборності 7А'})
    };
    const read=async()=>{
      reads++;
      if(reads===2 && scenario==='recover') return 'complete';
      throw Object.assign(Error('unavailable'),{name:scenario==='not-timeout'?'Error':'TimeoutError'});
    };
    const result=readInventory(page,channel,[],read);
    if(scenario==='recover') assert.equal(await result,'complete');
    else await assert.rejects(result);
    assert.equal(reads,['recover','timeout-again'].includes(scenario)?2:1);
    assert.equal(visits,['recover','changed-shop','timeout-again'].includes(scenario)?1:0);
  }
});

test('ignore only the matching product preview minute stamp, keep price, photo path and identity changes',()=>{
  const preview=(file,price='1200',id='12',size=1200)=>reconcileRows([{name:'Preview',total:1,rows:[
    {text:price+' ₴\nExample',src:'https://files.getorder.biz/product/'+id+'/image/13/'+size+'/1200/'+file+'.webp'}
  ]}],'uklon',staged,priceKop,compareVisible).scan.fingerprints;
  const first=preview('12202612310626');
  assert.deepEqual(first,preview('12202612310647'));
  for(const other of [preview('13202612310647'),preview('12202612310647','1201'),
    preview('12202612310647','1200','13'),preview('12202612310647','1200','12',800),
    preview('12202612310690'),preview('alt')]) assert.notDeepEqual(other,first);
});
