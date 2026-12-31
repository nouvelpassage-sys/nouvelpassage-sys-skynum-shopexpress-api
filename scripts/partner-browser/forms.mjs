import {stores,onRoute,priceKop,readInventory} from './ui.mjs';
import {requireThat as guard,placement,normalized,uuid,onlyAddition,absent,digest} from './policy.mjs';
import {photoFile,checkPictures} from './photos.mjs';

const text=(root,name)=>root.getByText(name,{exact:true});
const button=(root,name)=>root.getByRole('button',{name,exact:true});
const tidy=value=>value.replace(/\s+/g,' ').trim();
const money=item=>String(item.priceKop/100);
const atStore=async(page,channel,url=stores[channel].url)=>{
  guard(onRoute(page.url(),url) && stores[channel].identity.test(await page.locator('body').innerText()),'store-mismatch');
};
const exactPrice=async(field,item)=>guard(priceKop((await field.inputValue()).trim()+' ₴')===item.priceKop,'price-review');

async function archive(page,item) {
  await button(page,'Перейти до архіву').click();
  await text(page,'Архів товарів').waitFor();
  await atStore(page,'loko','https://manager.loko.delivery/manager/archive');
  const cards=page.locator('ecomui-row');
  await cards.first().waitFor();
  const pages=await page.locator('.page-number').allInnerTexts();
  guard(pages.length>0 && pages.length<=30 && pages.every((v,i)=>Number(v)===i+1),'archive-review');
  const rows=[];
  for(let i=0;i<pages.length;i++) {
    if(i) {
      const last=await cards.first().innerText();
      await page.locator('.page-number').filter({hasText:new RegExp('^\\s*'+(i+1)+'\\s*$')}).click();
      await page.waitForFunction(({last,n})=>document.querySelector('.current-page')?.innerText.trim()===String(n) &&
        document.querySelector('ecomui-row')?.innerText && document.querySelector('ecomui-row').innerText!==last,{last,n:i+1});
    }
    const batch=await cards.evaluateAll(els=>els.map(e=>({text:e.innerText,src:e.querySelector('img')?.src})));
    guard(batch.length>0 && (i===pages.length-1 || batch.length===20),'archive-review');
    rows.push(...batch);
  }
  guard(!rows.some(row=>normalized(row.text).includes(normalized(item.sku)) ||
    normalized(row.text.split('\n')[0]).includes(normalized(item.title))),'duplicate');
  await page.getByRole('link',{name:'Моє меню',exact:true}).click();
  await button(page,stores.loko.ready).waitFor();
  await page.locator('ecomui-row').first().waitFor();
  await atStore(page,'loko');
  return rows;
}

async function getorder(page,item,submit) {
  const where=placement(item);
  await button(page,'Додати товар').click();
  const chooser=page.getByRole('dialog').filter({hasText:'Оберіть категорію'});
  await text(chooser,where.pick).click();
  await button(chooser,'Застосувати').click();
  const form=page.getByRole('dialog').filter({hasText:'Створення нового товару'});
  await text(form,where.getorder).waitFor();
  const input=name=>form.getByRole('textbox',{name,exact:true});
  const title=input('Введіть сюди назву товару'),desc=input('Введіть опис'),price=input('Введіть ціну');
  await title.fill(item.title);
  await desc.fill(item.description);
  await price.fill(money(item));
  await price.blur();
  const verify=async()=>{
    await atStore(page,'getorder');
    guard(await title.inputValue()===item.title && tidy(await desc.inputValue())===tidy(item.description) &&
      await text(form,where.getorder).isVisible(),'invalid-content');
    await exactPrice(price,item);
  };
  await verify();
  const choose=button(form,'Вибрати файл');
  await choose.waitFor();
  if(!submit) return;
  item.phase='upload';
  const chooserEvent=page.waitForEvent('filechooser');
  await choose.click();
  await (await chooserEvent).setFiles(photoFile(item));
  const scale=page.getByRole('slider',{name:'Розмір фото'});
  await scale.waitFor();
  // Use the previously checked framing for the white studio portrait.
  const zoom=Number(await scale.inputValue());
  guard(zoom>=28 && zoom<=80,'photo-review');
  for(let n=0;n<10 && Number(await scale.inputValue())>37;n++)
    await button(page,'Зменшити фото').click();
  const adjusted=Number(await scale.inputValue());
  guard(adjusted>=27 && adjusted<=37,'photo-review');
  await button(page,'Застосувати кадр').click();
  await button(page,'Використати результат').click();
  await button(page,'Використати результат').waitFor({state:'hidden'});
  await button(form,'Редактор фото').waitFor();
  await verify();
  item.phase='save';
  await button(form,'Зберегти зміни').click();
  await form.waitFor({state:'hidden'});
}

async function loko(page,item,submit) {
  const where=placement(item);
  await button(page,'Створити товар').click();
  const path=stores.loko.url+'/create';
  const editor=page.locator('.ql-editor[contenteditable=true]');
  await editor.waitFor();
  await atStore(page,'loko',path);
  const route=new URL(page.url());
  guard(route.searchParams.get('step')==='1' && !route.searchParams.has('productId'),'unexpected-ui');
  const fields=page.getByRole('textbox');
  const name=fields.nth(0),unit=fields.nth(1);
  await name.fill(item.title);
  await unit.fill('1 шт.');
  await editor.fill(item.description);
  const file=page.locator('input[type=file]');
  guard(await file.count()===1);
  if(submit) {
    item.phase='upload';
    await file.setInputFiles(photoFile(item));
    const preview=page.getByRole('img',{name:'Image preview'});
    await preview.waitFor();
    guard(await preview.evaluate(async e=>{await e.decode();return e.naturalWidth>=300;}),'photo-review');
  }
  // The floating label can be covered by the field itself.
  const category=page.locator('ecomui-form-field.tree-select .field-input-container')
    .filter({has:text(page,'Головна категорія')});
  await editor.blur();
  await category.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await category.click();
  const option=page.getByRole('treeitem',{name:where.loko,exact:true});
  await option.waitFor();
  await option.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await text(option,where.loko).click();
  const selected=page.getByRole('radio',{name:where.loko,exact:true});
  guard(await selected.isChecked());
  await button(page,'Застосувати').click();
  await selected.waitFor({state:'hidden'});
  await text(page,where.loko).waitFor();
  await atStore(page,'loko',path);
  guard(await name.inputValue()===item.title && await unit.inputValue()==='1 шт.' &&
    tidy(await editor.innerText())===tidy(item.description) && await text(page,where.loko).isVisible(),'invalid-content');
  if(!submit) return;
  item.phase='save';
  await button(page,'Продовжити').first().click();
  const toggle=page.getByRole('heading',{name:/Увімкніть, щоб розпочати/}).locator('.toggle-container');
  await toggle.waitFor();
  const id=new URL(page.url()).searchParams.get('productId');
  guard(uuid.test(id) && new URL(page.url()).searchParams.get('companyId')===route.searchParams.get('companyId'),'store-mismatch');
  await atStore(page,'loko',path);
  await toggle.click();
  const price=fields.first();
  await price.waitFor();
  guard(await fields.count()===2 && await fields.last().inputValue()==='','price-review');
  await price.fill(money(item));
  await text(page,'Ціна, ₴').click();
  await exactPrice(price,item);
  const checks=page.getByRole('checkbox');
  guard(await checks.count()===2 && await page.locator('.toggle-container').count()===2);
  if(await checks.last().getAttribute('aria-checked')==='false') await page.locator('.toggle-container').last().click();
  await atStore(page,'loko',path);
  guard(await page.getByRole('checkbox',{checked:true}).count()===2 &&
    new URL(page.url()).searchParams.get('productId')===id,'wrong-item');
  await exactPrice(price,item);
  await button(page,'Зберегти').first().click();
  await page.getByRole('tab',{name:'Ціна та доступність'}).waitFor();
  await atStore(page,'loko',stores.loko.url+'/'+id);
  await page.getByRole('img',{name:'Image preview'}).waitFor();
  guard(await name.inputValue()===item.title && await unit.inputValue()==='1 шт.','wrong-item');
  return id;
}

export async function createCard(page,blank,channel,item,initial,submit) {
  item.phase='archive';
  const previous=initial.scan.fingerprints;
  const rows=[...initial.cards];
  if(channel==='loko') rows.push(...await archive(page,item));
  item.phase='pictures';
  if(submit) await checkPictures(blank,channel,item,rows);
  else await checkPictures(blank,channel,item,rows,'probe');
  if(submit) {
    await page.goto(stores[channel].url,{waitUntil:'domcontentloaded'});
    await button(page,stores[channel].ready).waitFor();
    const current=await readInventory(page,channel,[item]);
    await atStore(page,channel);
    absent(current,item);
    guard(digest(previous)===digest(current.scan.fingerprints),'catalog-drift');
  }
  item.phase='form';
  const id=await (channel==='loko'?loko:getorder)(page,item,submit);
  if(!submit) return {status:'probe-ok'};
  item.phase='readback';
  await page.goto(stores[channel].url,{waitUntil:'domcontentloaded'});
  await button(page,stores[channel].ready).waitFor();
  const after=await readInventory(page,channel,[item]);
  await atStore(page,channel);
  const card=onlyAddition(previous,after,item,channel);
  guard(tidy(card.text).includes(tidy(item.description)),'wrong-item');
  await checkPictures(blank,channel,item,[card],true);
  const number=channel==='getorder'?card.image.split('/')[2]:undefined;
  return {status:'verified',id:id??card.id,number,catalog:digest(after.scan.fingerprints)};
}
