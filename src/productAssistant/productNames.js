import { chooseBouquetName, nameWords } from "./bouquetNames.js";

export const NAME_REVIEW_ISSUE = "Назва повторює каталог або немає придатного варіанта.";

export function isBouquetProduct({ category, productTypeUk } = {}) {
  return ["Букети", "Квіти в коробках"].includes(category) ||
    /(?<!\p{L})(букет|bouquet|квіткова композиція|flower arrangement)(?!\p{L})/iu.test(productTypeUk ?? "");
}

const retiredNames = [
  "atelier lesnikov", "atelier lumiere", "aveline tendre", "belle histoire",
  "brume de lune", "celestine rive gauche", "clairmont serein", "fete jolie",
  "jardin secret", "lumiere douce", "marais de soie", "maison ambree",
  "maison verte", "maison vivante", "mot doux", "nocturne opale", "offre jolie",
  "opaline rive", "petit ami", "sillage aube", "velours secret", "vendome du matin"
].map(nameWords);

export async function reserveBouquetName(copy, { id, store, history }) {
  if (!isBouquetProduct(copy)) return copy;
  const name = await chooseBouquetName({
    suggestion: copy.nameUk,
    suggestions: copy.nameCandidates,
    usedNames: history,
    reserve: candidate => store?.tryReserveName ? store.tryReserveName(candidate, id) : true,
    isBanned: candidate => {
      const words = new Set(nameWords(candidate));
      return retiredNames.some(retired => retired.every(word => words.has(word)));
    }
  });
  return {
    ...replaceProductNames(copy, name, name),
    // A replacement resolves only the name issue. Photo and copy review still apply.
    editorialIssues: copy.editorialIssues?.filter(issue => issue !== NAME_REVIEW_ISSUE)
  };
}

export function replaceProductNames(copy, nameUk, nameEn = nameUk) {
  const result = { ...copy, nameUk, nameEn };
  for (const [previous, replacement, fields] of [
    [copy.nameUk, nameUk, ["descriptionUk", "seoTitleUk", "seoDescriptionUk", "seoKeywordsUk"]],
    [copy.nameEn, nameEn, ["descriptionEn"]]
  ]) {
    if (!previous || previous === replacement) continue;
    const escaped = previous.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu");
    for (const field of fields) {
      if (typeof result[field] === "string") result[field] = result[field].replace(pattern, () => replacement);
    }
  }
  if (copy.seoTitleUk && nameUk !== copy.nameUk) {
    result.seoTitleUk = `${nameUk} — Nouvel Amour`.slice(0, 60);
  }
  return result;
}
