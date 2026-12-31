import {createHash} from 'node:crypto';

const hash = value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const key = value=>value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const check = ok=>{ if (!ok) throw Error('Incomplete inventory'); };
const goRow='div.w-100.d-flex.flex-row.align-items-center.p-3.rounded-2.flex-shrink-0';

// Counts must come from the storefront, never from the number of rows we happened to load.
export function snapshot(groups,items) {
  check(groups.length>0 && new Set(groups.map(g=>g.name)).size===groups.length);
  const entries=[];
  let missingImages=0,unknownPrices=0;
  for (const {name,total,rows} of groups) {
    check(name && Number.isSafeInteger(total) && rows.length===total);
    const seen=new Set();
    for(const r of rows) {
      check(r.id && key(r.title) && !seen.has(r.id));
      seen.add(r.id);
      if (!r.image) missingImages++;
      if (!r.price) unknownPrices++;
      entries.push({name,...r});
    }
  }
  check(entries.length>0 && entries.length<=2000);
  const fingerprints=entries.map(row=>hash(row)).sort();
  check(new Set(fingerprints).size===entries.length);
  return {count:entries.length,groups:groups.length,missingImages,unknownPrices,fingerprints,
    matches:items.map(item=>entries.filter(row=>key(row.title)===key(item.title) ||
      key(row.title).includes(key(item.sku))).length)};
}

export function difference(before,after) {
  const old=new Set(before), current=new Set(after);
  if(old.size!==before.length || current.size!==after.length) throw Error('Duplicate inventory key');
  return {removedOrChanged:before.filter(f=>!current.has(f)).length,
    addedOrChanged:after.filter(f=>!old.has(f)).length};
}

export function previewPhoto(url) {
  return url.origin==='https://files.getorder.biz' && !url.username && !url.password &&
    /^\/product\/\d+\/image\/\d+\/\d+\/\d+\/[\w.-]+\.(?:webp|jpe?g|png)$/i.test(url.pathname);
}

export function inventoryPrice(line,money) {
  const pair=line.split(/\s+-\s+/);
  if(pair.length!==2) return money(line);
  const low=money(pair[0]+' ₴'),high=money(pair[1]);
  return low===high ? low : null;
}

function record({text,src,description},channel,money) {
  const lines=text.split(/[\n\t]/).map(s=>s.trim()).filter(Boolean);
  const prices=lines.map(l=>inventoryPrice(l,money)).filter(v=>v!==null);
  const price=prices.length===1 ? prices[0] : null;
  const url=src ? new URL(src) : null;
  const path=url?.protocol==='https:' ? url.hostname+url.pathname : '';
  if(channel==='getorder') {
    const index=lines.indexOf('code:');
    check(index>0 && /^[a-f0-9-]{36}$/i.test(lines[index+1]));
    return {id:lines[index+1],title:lines[index+2],price,
      image:/^media\.getorder\.biz\/product(?:_override)?\/\d+\/image\//.test(path)?path:null};
  }
  if(channel==='loko') {
    const title=lines[0].replace(/\s+\([^()]*\)$/u,'');
    const image=/^images\.silpo\.ua\/v2\/products\//.test(path)?path:null;
    return {id:hash([title,image]),title,price,image};
  }
  const id=/^files\.getorder\.biz\/product\/(\d+)\/image\//.exec(path)?.[1];
  if (!id) throw Error('preview-image');
  if (!money(lines[0]) || prices.length!==1) throw Error('preview-price');
  // The preview regenerates the filename with a YYYYMMDDhhmm suffix on every render.
  // Preserve all other path components. A stable reference does not prove image equality.
  const image=path.replace(/^(files\.getorder\.biz\/product\/(\d+)\/image\/\d+\/\d+\/\d+\/\2)20\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?:[01]\d|2[0-3])[0-5]\d\.webp$/,'$1.webp');
  return {id,title:lines[1],price,image,details:hash(description??lines.slice(2))};
}

async function getorder(page) {
  const header=page.getByRole('button',{name:/Товари:\s*\d+\s*#10680/});
  const count=async()=>Number((await header.innerText()).match(/(\d+)\s*#10680/)?.[1]);
  const total=await count();
  check(total>0 && total<=1000);
  const rows=[];
  for(let n=1;n<=Math.ceil(total/30);n++) {
    if(n>1) await page.getByRole('button',{name:String(n),exact:true}).click();
    const size=Math.min(30,total-rows.length);
    await page.waitForFunction(({selector,size,last})=>{
      const cards=[...document.querySelectorAll(selector)].filter(e=>e.innerText.includes('\ncode:\n'));
      return cards.length===size && cards[0].innerText!==last;
    },{selector:goRow,size,last:rows.at(-30)?.text});
    const batch=await page.locator(goRow).evaluateAll(els=>els.filter(e=>e.innerText.includes('\ncode:\n'))
      .map(e=>({text:e.innerText,src:e.querySelector('picture img')?.src})));
    check(batch.length===size);
    rows.push(...batch);
  }
  check(total===await count());
  return [{name:'catalog',total,rows}];
}

async function loko(page) {
  const buttons=page.locator('button.section-button');
  await buttons.first().waitFor();
  await page.locator('.section-product-list-title').waitFor();
  await page.locator('ecomui-row').first().waitFor();
  const labels=await buttons.allInnerTexts();
  check(labels.length<=100);
  const groups=[];
  for (const label of labels) {
    const total=Number(/\((\d+)\)$/.exec(label)?.[1]);
    check(total>=0 && total<=1000);
    if (!total) continue;
    const target=page.getByRole('button',{name:label,exact:true});
    const active=await page.locator('.section-item.active button.section-button').and(target).count();
    const previousCategory=active ? null : await page.locator('ecomui-row').allInnerTexts();
    if(!active) await target.click();
    const rows=[];
    for(let n=1;n<=Math.ceil(total/20);n++) {
      if(n>1) await page.locator('.pagination-wrapper .page-number').filter({hasText:new RegExp('^\\s*'+n+'\\s*$')}).click();
      const size=Math.min(20,total-rows.length);
      await page.waitForFunction(({label,size,n,previous})=>{
        const cards=[...document.querySelectorAll('ecomui-row')];
        return document.querySelector('.section-product-list-title')?.innerText.trim()===label &&
          document.querySelector('.page-number.current-page')?.innerText.trim()===String(n) &&
          cards.length===size && (!previous || previous.length!==size ||
            cards.some((card,i)=>card.innerText!==previous[i]));
      },{label,size,n,previous:n===1?previousCategory:rows.slice(-20).map(r=>r.text)});
      const batch=await page.locator('ecomui-row').evaluateAll(els=>els.map(e=>({text:e.innerText,src:e.querySelector('img')?.src})));
      check(batch.length===size);
      rows.push(...batch);
    }
    groups.push({name:label.replace(/ \(\d+\)$/,''),total,rows});
  }
  check(JSON.stringify(labels)===JSON.stringify(await buttons.allInnerTexts()));
  return groups;
}

async function uklon(page) {
  await page.getByRole('article').first().waitFor();
  await page.waitForFunction(()=>{
    const tabs=[...document.querySelectorAll('.st-tabs button.st-tab')];
    const sections=[...document.querySelectorAll('section')].filter(s=>s.querySelector('article'));
    return tabs.length>0 && sections.length===tabs.length &&
      sections.every(s=>tabs.some(t=>t.innerText===s.querySelector('h2')?.innerText+s.querySelectorAll('article').length));
  });
  const groups=await page.locator('section').filter({has:page.locator('article')}).evaluateAll(sections=>
    sections.map(section=>({
      name:section.querySelector('h2')?.innerText,
      total:Number(section.innerText.match(/\n(\d+) товар(?:ів|и)?\n/)?.[1]),
      rows:[...section.querySelectorAll('article')].map(a=>{
        const field=selector=>{
          const nodes=a.querySelectorAll(selector);
          if(nodes.length!==1 || !nodes[0].getClientRects().length) throw Error('preview-field');
          return nodes[0].innerText.trim();
        };
        const title=field('.st-card__name'),amount=field('.st-card__price');
        if (!title || title!==a.querySelector('.st-card__open')?.getAttribute('aria-label') ||
            /[\n\t]/.test(title+amount)) throw Error('preview-field');
        return {text:amount+'\n'+title,description:a.querySelector('.st-card__desc')?.innerText??'',
          src:a.querySelector('img')?.src};
      })
    })));
  check(groups.reduce((n,g)=>n+g.rows.length,0)===await page.getByRole('article').count());
  const labels=await page.locator('.st-tabs button.st-tab').allInnerTexts();
  if (labels.length!==groups.length || !groups.every(g=>labels.includes(g.name+g.total))) throw Error('preview-sections');
  return groups;
}

export function reconcileRows(groups,channel,items,money,compare) {
  const rows=groups.flatMap(g=>g.rows);
  const records=groups.map(g=>({...g,rows:g.rows.map(row=>record(row,channel,money))}));
  const entries=records.flatMap(g=>g.rows);
  if (channel==='uklon') check(new Set(entries.map(r=>r.id)).size===entries.length);
  const scan=snapshot(records,items);
  const results=items.map((item,i)=>{
    const index=entries.findIndex(r=>r.title===item.title);
    const result=scan.matches[i]===1 && index>=0 ?
      compare(rows[index].text.split(/[\n\t]/),item,channel) : 'unresolved';
    return {sku:item.sku,result};
  });
  // Process-local only. Audit IPC sends neither page text nor image URLs.
  const result={scan,results};
  const cards=records.flatMap(g=>g.rows.map(row=>({name:g.name,...row})));
  Object.defineProperty(result,'cards',{value:cards.map((r,i)=>({...r,...rows[i],fingerprint:hash(r)}))});
  return result;
}

export async function inventory(page,channel,items,money,compare) {
  const groups=await ({getorder,loko,uklon})[channel](page);
  return reconcileRows(groups,channel,items,money,compare);
}
