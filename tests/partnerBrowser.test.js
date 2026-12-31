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
