import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProductDraft, slugify } from "../src/productAssistant/contentGenerator.js";
import { nameKey } from "../src/productAssistant/bouquetNames.js";
import { SalesBoxClient } from "../src/productAssistant/salesBoxClient.js";
import { DraftStore } from "../src/productAssistant/draftStore.js";
import { reviewEditorialContent } from "../src/productAssistant/editorialReview.js";
import { NAME_REVIEW_ISSUE } from "../src/productAssistant/productNames.js";

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "nouvel-names-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function suggest(name) {
  return {
    generateProductContent: async () => ({
      nameUk: name, nameEn: name, productTypeUk: "букет троянд", category: "Букети",
      descriptionUk: `${name} пасує для побачення.`, descriptionEn: `${name} for an evening together.`,
      seoTitleUk: `${name} від Nouvel Amour`, seoDescriptionUk: `Букет ${name} для побачення.`
    })
  };
}

test("two independent stores cannot allocate the same AI name, including English copy and SEO", async (t) => {
  const dir = await fixture(t);
  const stores = [new DraftStore(dir), new DraftStore(dir)];
  await Promise.all(stores.map((store) => store.getUsedNames()));
  const original = "Les escaliers dérobés";
  const drafts = await Promise.all(Array.from({ length: 14 }, async (_, i) => {
    const store = stores[i % 2];
    const draft = await createProductDraft({ store, text: "Букети 2100 троянди", openAiClient: suggest(original) });
    await store.save(draft);
    return draft;
  }));
  assert.equal(drafts.filter((d) => d.nameUk === original).length, 1);
  assert.equal(new Set(drafts.map((d) => nameKey(d.nameUk))).size, drafts.length);
  for (const d of drafts) {
    assert.equal(d.nameEn, d.nameUk);
    assert.ok(d.descriptionEn.includes(d.nameEn));
    assert.ok(d.seo.titleUk.includes(d.nameUk));
    assert.equal(d.seo.slug, slugify(d.nameUk));
    assert.ok(Buffer.byteLength(`publish:${d.id}`) <= 64);
  }
});

test("historical catalog names, earlier drafts and retired manual names stay occupied after restart", async (t) => {
  const dir = await fixture(t);
  const draftsDir = join(dir, "drafts");
  await mkdir(draftsDir);
  const old = { id: "old", nameUk: "Букет «Тиха пристань»", nameEn: "Under the Viaduct", createdAt: "2020-01-01" };
  await writeFile(join(draftsDir, "old.json"), JSON.stringify(old));
  for (let batch = 0; batch < 10; batch++) {
    await Promise.all(Array.from({ length: 100 }, (_, i) => {
      const id = `newer-${batch}-${i}`;
      return writeFile(join(draftsDir, `${id}.json`), JSON.stringify({ id, createdAt: "2025-01-01" }));
    }));
  }
  const store = new DraftStore(dir);
  for (const name of ["ТИХА-ПРИСТАНЬ", "under the viaduct", "ciel poudre"]) {
    assert.equal(await store.tryReserveName(name, "other"), false);
  }
  await store.save({ ...old, nameUk: "Été sans horloge" });
  await store.save({ ...old, nameUk: "Le souffle court" });
  await rm(join(draftsDir, "old.json"));
  const restarted = new DraftStore(dir);
  await assert.rejects(restarted.save({ id: "new", nameUk: "ETE—sans horloge" }), { code: "NAME_TAKEN" });
  assert.equal(await restarted.tryReserveName("тиха пристань", "new"), false);
});

test("offline bouquet revisions of an identical hint use different words and forms", async (t) => {
  const store = new DraftStore(await fixture(t));
  const titles = [];
  for (let i = 0; i < 45; i++) {
    const draft = await createProductDraft({ text: "Букети 2100 троянди", store, sourceDraftId: i ? "previous" : undefined });
    titles.push(draft.nameUk);
  }
  assert.equal(new Set(titles.map(nameKey)).size, titles.length);
  assert.ok(new Set(titles.map((name) => name.split(/\s+/u).length)).size >= 3);
  assert.ok(titles.every((name) => !/\d/u.test(name)));
});

test("new SalesBox titles and their translations are reserved, including later pages and offline restarts", async (t) => {
  const dir = await fixture(t);
  const client = new SalesBoxClient({});
  let nextTitle = "The Narrow Staircase";
  const pagesRead = [];
  client.getOffers = async ({ page }) => {
    pagesRead.push(page);
    const pages = [
      [{ id: "one", name: "Букет «Довга дорога»" }],
      [{ id: "two", name: "Le soir des lanternes", names: [{ lang: "en", name: nextTitle }] }]
    ];
    return { success: true, data: pages[page - 1] ?? [] };
  };
  const store = new DraftStore(dir, { fetchCatalogNames: () => client.getCatalogNames() });
  await store.getUsedNames();
  assert.deepEqual(pagesRead, [1, 2, 3]);
  assert.equal(await store.tryReserveName("довга дорога", "new"), false);
  nextTitle = "The Hidden Stairwell";
  const draft = await createProductDraft({ store, text: "Букети 1950", openAiClient: suggest(nextTitle) });
  assert.notEqual(draft.nameUk, nextTitle);
  const restarted = new DraftStore(dir);
  assert.equal(await restarted.tryReserveName("the narrow stairCASE", "new"), false);
  assert.equal(await restarted.tryReserveName(nextTitle, "new"), false);
});

test("v2 candidates resolve reserved names while retaining factual copy and other review failures", async (t) => {
  const store = new DraftStore(await fixture(t));
  await store.tryReserveName("Les escaliers dérobés", "older");
  const original = {
    nameUk: "Les escaliers dérobés", nameEn: "Les escaliers dérobés",
    nameCandidates: ["Les voyageurs du soir"], category: "Букети",
    productTypeUk: "букет троянд", productTypeEn: "Rose bouquet",
    descriptionUk: "Les escaliers dérobés — троянди у матовому пакуванні. ".repeat(3),
    descriptionEn: "Les escaliers dérobés: roses in matte wrapping.",
    seoTitleUk: "Les escaliers dérobés — Nouvel Amour",
    seoDescriptionUk: "Les escaliers dérobés: троянди", seoKeywordsUk: "троянди",
    editorialVersion: 2, editorialIssues: [NAME_REVIEW_ISSUE, "Немає структурованого розпізнавання фото."]
  };
  const draft = await createProductDraft({ store, text: "2500 троянди", openAiClient: { generateProductContent: async () => original } });
  assert.equal(draft.nameUk, "Les voyageurs du soir");
  assert.equal(draft.nameEn, draft.nameUk);
  assert.equal(draft.descriptionUk, original.descriptionUk.trim().replaceAll(original.nameUk, draft.nameUk));
  assert.ok(draft.descriptionEn.includes(draft.nameUk));
  assert.ok(draft.seo.titleUk.includes(draft.nameUk));
  assert.equal(draft.seo.slug, slugify(draft.nameUk));
  assert.deepEqual(draft.editorialIssues, ["Немає структурованого розпізнавання фото."]);
  assert.ok(draft.qualityIssues.includes(draft.editorialIssues[0]));
  await store.save(draft);
});

test("editorial candidate replacement updates both descriptions and SEO before reservation", () => {
  const result = reviewEditorialContent({
    nameUk: "Le pont oublié", nameEn: "The forgotten bridge", nameCandidates: ["En attendant Camille"],
    descriptionUk: "Le pont oublié: троянди.", descriptionEn: "The forgotten bridge: roses.",
    seoTitleUk: "Le pont oublié", seoDescriptionUk: "Le pont oublié: троянди", seoKeywordsUk: "Le pont oublié"
  }, [{ name: "Le pont oublié" }]);
  for (const field of ["descriptionUk", "descriptionEn", "seoTitleUk", "seoDescriptionUk", "seoKeywordsUk"]) {
    assert.ok(result[field].includes(result.nameUk), field);
  }
});

test("retired names remain in the similarity history after deletion and process restart", async (t) => {
  const dir = await fixture(t);
  const first = new DraftStore(dir);
  await first.save({ id: "retired", category: "Букети", nameUk: "Les escaliers dérobés" });
  await rm(join(dir, "drafts", "retired.json"));
  const second = new DraftStore(dir);
  assert.ok((await second.getUsedNames()).includes("Les escaliers dérobés"));
  const draft = await createProductDraft({ store: second, text: "2500 троянди", openAiClient: suggest("Les escaliers cachés") });
  assert.notEqual(draft.nameUk, "Les escaliers cachés");
});

test("manual duplicate is rejected while unchanged historical cards and branded goods stay editable", async (t) => {
  const store = new DraftStore(await fixture(t));
  const bouquet = { id: "one", category: "Букети", nameUk: "Les escaliers dérobés" };
  await store.save(bouquet);
  await store.save({ ...bouquet, price: 2500 });
  await assert.rejects(store.save({ ...bouquet, id: "two" }), { code: "NAME_TAKEN" });
  for (const id of ["aroma-one", "aroma-two"]) {
    await store.save({ id, category: "Арома товари", nameUk: "Maison Ambree", price: 280 });
  }
});

test("a configured catalog failure prevents generation and can recover on the next attempt", async (t) => {
  let broken = true;
  let generations = 0;
  const store = new DraftStore(await fixture(t), { fetchCatalogNames: async () => {
    if (broken) throw new Error("catalog unavailable");
    return ["Les escaliers dérobés"];
  } });
  const options = { store, text: "2500 троянди", openAiClient: { generateProductContent: async () => {
    generations++;
    return suggest("Les escaliers dérobés").generateProductContent();
  } } };
  await assert.rejects(createProductDraft(options), /catalog unavailable/);
  assert.equal(generations, 0);
  broken = false;
  assert.notEqual((await createProductDraft(options)).nameUk, "Les escaliers dérobés");
});
