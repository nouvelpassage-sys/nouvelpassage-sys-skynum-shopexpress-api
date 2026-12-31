import {inventory} from './inventory.mjs';
export const stores = {
  getorder: {
    url:'https://partners.getorder.biz/ua/catalog/goods',
    login:'https://partners.getorder.biz/ua/login',
    user:'input[placeholder="Введіть логін або email"]',
    identity:/Nouvel Amour Flowers\s+\d+\s+#10680\b/,
    ready:'Додати товар'
  },
  loko: {
    url:'https://manager.loko.delivery/manager/menu',
    login:'https://internal-auth.silpo.ua/login',
    user:'input[name="login"]',
    identity:/Nouvel Amour Flowers м\. Київ, пр\.Соборності 7А(?:\n|$)/,
    ready:'Створити товар'
  },
  uklon: {
    url:'https://preview.getorder.biz/ua/menu/15882',
    login:'https://preview.getorder.biz/ua/login',
    user:'input[name="username"]',
    identity:/Превʼю: меню так, як воно піде в Uklon Store[\s\S]+Salon Nouvel Amour Flowers(?:\n|$)/,
    ready:'Перевірка'
  }
};

export function onRoute(url, expected) {
  const u = new URL(url);
  return !u.username && !u.password && u.origin + u.pathname === expected;
}

export function priceKop(line) {
  const match = /^(\d{1,3}(?:[ \u00a0\u202f]\d{3})*|\d+)(?:[,.](\d{1,2}))?\s*₴$/.exec(line.trim());
  if (!match) return null;
  const amount = Number(match[1].replace(/\s/g,'')) * 100 + Number((match[2] || '').padEnd(2,'0'));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

// A matching title and price are evidence for review only, never proof of SKU or image.
export function compareVisible(lines, item, channel) {
  const values = lines.map(s=>s.trim()).filter(Boolean);
  const label = channel === 'loko' ? item.title + ' (1 шт.)' : item.title;
  if (values.filter(v=>v === label).length !== 1) return 'unresolved';
  const prices = values.map(priceKop).filter(k=>k !== null);
  if (prices.length !== 1) return 'unresolved';
  if (prices[0] !== item.priceKop) return 'price-conflict';
  const active = {loko:'Доступний',getorder:'В продажі'}[channel];
  if (active && !values.includes(active)) return 'check-availability';
  return 'title-price-match';
}

// One retry of the read only. Never re-enter credentials or continue in a different shop.
export async function readInventory(page,channel,items,read=inventory) {
  const site=stores[channel];
  const scan=()=>read(page,channel,items,priceKop,compareVisible);
  try { return await scan(); }
  catch(error) {
    if (channel!=='loko' || error.name!=='TimeoutError' || !onRoute(page.url(),site.url) ||
        !site.identity.test(await page.locator('body').innerText())) throw error;
    await page.goto(site.url,{waitUntil:'domcontentloaded'});
    await page.getByRole('button',{name:site.ready,exact:true}).waitFor({state:'visible'});
    await page.locator('ecomui-row').first().waitFor();
    if (!onRoute(page.url(),site.url) || !site.identity.test(await page.locator('body').innerText())) throw error;
    return scan();
  }
}

export async function openStore(page, channel, credentials) {
  const site = stores[channel];
  const button = name=>page.getByRole('button',{name,exact:true});
  await page.goto(site.url,{waitUntil:'domcontentloaded'});
  const signIn = button('Увійти');
  const ready = button(site.ready);
  await signIn.or(ready).first().waitFor({state:'visible'});
  if (await signIn.isVisible()) {
    if (!onRoute(page.url(),site.login)) return {status:'unexpected-login'};
    const user = page.locator(site.user);
    const pass = page.locator('input[type="password"]');
    await user.waitFor({state:'visible'});
    await pass.waitFor({state:'visible'});
    if (!credentials) return {status:'login-required'};
    await user.fill(credentials.user);
    if (!onRoute(page.url(),site.login)) return {status:'unexpected-login'};
    await pass.fill(credentials.password);
    if (!onRoute(page.url(),site.login)) return {status:'unexpected-login'};
    await signIn.click();
    try { await page.waitForURL(u=>u.origin===new URL(site.url).origin && !onRoute(u,site.login)); }
    catch { return {status:'login-incomplete'}; }
    if (!onRoute(page.url(),site.url)) await page.goto(site.url,{waitUntil:'domcontentloaded'});
  }
  await ready.waitFor({state:'visible'});
  // The store label can arrive later than the menu controls.
  if(onRoute(page.url(),site.url)) await page.waitForFunction(
    pattern=>new RegExp(pattern).test(document.body.innerText),site.identity.source,{timeout:12000}
  ).catch(()=>{});
  const text = () => page.locator('body').innerText();
  if (!onRoute(page.url(),site.url) || !site.identity.test(await text())) return {status:'store-mismatch'};
  return {status:'catalog-open'};
}

export async function inspect(page,channel,credentials,items) {
  const access=await openStore(page,channel,credentials);
  if(access.status!=='catalog-open') return access;
  const site=stores[channel];
  const text=()=>page.locator('body').innerText();
  let observation;
  try { observation=await readInventory(page,channel,items); }
  catch (error) {
    // Never fall back to an ambiguous search or repeat a login after a partial scan.
    const issue=error.name==='TimeoutError'?'timeout':
      ['preview-price','preview-image','preview-sections'].includes(error.message)?error.message:'incomplete';
    observation={scan:null,issue,results:items.map(({sku})=>({sku,result:'unresolved'}))};
  }
  if (!onRoute(page.url(),site.url) || !site.identity.test(await text())) return {status:'store-mismatch'};
  return {status:'catalog-open',...observation};
}
