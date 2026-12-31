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
  const match = /^(\d{1,3}(?:[ \u00a0\u202f]\d{3})*|\d+)(?:[,.](\d{2}))?\s*₴$/.exec(line.trim());
  if (!match) return null;
  const amount = Number(match[1].replace(/\s/g,'')) * 100 + Number(match[2] || 0);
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

export async function inspect(page, channel, credentials, items) {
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
  const text = () => page.locator('body').innerText();
  if (!onRoute(page.url(),site.url) || !site.identity.test(await text())) return {status:'store-mismatch'};
  let scan;
  try { scan=await inventory(page,channel,items,priceKop); }
  catch { scan=null; }
  if (channel!=='uklon' && items.length) {
    await page.goto(site.url,{waitUntil:'domcontentloaded'});
    await ready.waitFor({state:'visible'});
  }
  if (!onRoute(page.url(),site.url) || !site.identity.test(await text())) return {status:'store-mismatch'};
  const results = [];
  for (const item of items) {
    if (!onRoute(page.url(),site.url) || !site.identity.test(await text())) return {status:'store-mismatch'};
    let result = 'unresolved';
    try {
      if (channel === 'uklon') {
        const article = page.getByRole('article').filter({has:button(item.title)});
        await article.waitFor({state:'visible',timeout:4000});
        result = compareVisible((await article.innerText()).split('\n'),item,channel);
      } else {
        const field = page.getByRole('textbox',{name:'Пошук',exact:true});
        await field.fill(item.title);
        if (channel === 'loko') {
          await button('Знайти').click();
          const row = page.getByRole('row').filter({has:page.getByText(item.title+' (1 шт.)',{exact:true})});
          await row.waitFor({state:'visible',timeout:4000});
          result = compareVisible((await row.innerText()).split(/[\n\t]/),item,channel);
        } else {
          await page.getByText('search: '+item.title,{exact:true}).waitFor({state:'visible',timeout:4000});
          await page.getByText(item.title,{exact:true}).waitFor({state:'visible',timeout:4000});
          const parts = (await text()).split('\ncode:\n');
          if (parts.length === 2) result = compareVisible(parts[1].split('\n'),item,channel);
        }
      }
    } catch { /* Missing, duplicated or changed markup never authorizes creation. */ }
    if (!onRoute(page.url(),site.url) || !site.identity.test(await text())) return {status:'store-mismatch'};
    results.push({sku:item.sku,result});
  }
  return {status:'catalog-open',results,scan};
}
