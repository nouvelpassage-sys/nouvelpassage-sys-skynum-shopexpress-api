import { createHash } from 'node:crypto';
import { explicitPrice } from './nightContentQueue.js';
import { INSTAGRAM_ACCOUNT_ID } from './instagramStoriesCollector.js';
import { reconcileNightOffer } from './nightSalesBoxCatalog.js';

const hash = value => createHash('sha256').update(value).digest('hex');
const text = value => typeof value === 'string' && value.trim().length > 0;
const review = reason => ({status: 'review', reason});

function confirmedPrice(job, sourceId) {
  const { price, priceReview, priceSource, provenance } = job;
  if (priceReview) {
    if (priceReview.price !== price || priceReview.sourcePublicId !== sourceId ||
        !Number.isFinite(Date.parse(priceReview.at))) return false;
    return priceSource === 'owner' ? /^owner-\d{4}-\d{2}-\d{2}$/.test(priceReview.source) :
      priceSource === 'publication' && priceReview.source === 'instagram-original-verified';
  }
  return priceSource === 'publication' && provenance.priceVerified === true &&
    text(provenance.priceText) && explicitPrice(provenance.priceText) === price;
}

// Staging only. No imports, HTTP writes, historical requeue or assertion of partner delivery.
export function preparePartnerPublication(job) {
  const p = job.provenance;
  if (p?.kind !== 'instagram-story') return null;
  const sale = job.channels?.salesbox;
  const result = job.preparation?.result;
  const d = result?.draft;
  if (job.status !== 'published' || job.hold || sale?.status !== 'verified' || !text(sale.remoteId) ||
      job.preparation?.status !== 'done' || result?.ready !== true || !d) return review('salesbox-unverified');
  const sourceId = /^https:\/\/www\.instagram\.com\/stories\/nouvel\.amour\.kyiv\/(\d+)\/?$/.exec(p.permalink)?.[1];
  if (!sourceId || p.accountId !== INSTAGRAM_ACCOUNT_ID || !/^\d{10,25}$/.test(p.storyId) ||
      job.id !== `instagram-story:${p.accountId}:${p.storyId}` || d.sourceGroupJobId !== job.id ||
      d.id !== `night-${hash(job.id).slice(0,24)}` || !text(d.sku) || !text(d.nameUk) ||
      !text(d.descriptionUk) || !text(d.category)) return review('source-mismatch');
  const baseKop = Math.round(job.price * 100);
  if (!Number.isSafeInteger(baseKop * 120) || baseKop <= 0 || baseKop / 100 !== job.price ||
      job.price !== job.prices?.salesbox || job.price !== d.price || !confirmedPrice(job, sourceId)) {
    return review('price-unverified');
  }
  // Do not silently round a fraction of a kopeck.
  const priceKop = baseKop * 120 / 100;
  if (!Number.isSafeInteger(priceKop)) return review('fractional-kopeck');
  if (!/^[a-f0-9]{64}$/.test(p.sha256) || d.sourceImageSha256 !== p.sha256 ||
      d.photoFileId !== `instagram-original:${p.sha256}` || d.photoStudio?.ready !== true ||
      !/^[a-f0-9]{64}$/.test(d.processedPhotoFingerprint?.sha256) ||
      !/^https:\/\/res\.cloudinary\.com\/[a-z0-9_-]+\/image\/upload\/[^?#\s]+$/i.test(d.photoUrl)) {
    return review('photo-unverified');
  }
  return {
    status: 'staged', salesBoxId: sale.remoteId, sku: d.sku, storyId: p.storyId, sourceId,
    title: d.nameUk, description: d.descriptionUk, category: d.category,
    photoUrl: d.photoUrl, photoSha256: d.processedPhotoFingerprint.sha256,
    baseKop, priceKop, currency: 'UAH',
    channels: {
      getorder: {status: 'awaiting-access', organization: 10680},
      uklon: {status: 'awaiting-getorder', menu: 15882, location: '3529daba-0dfd-4a41-8101-0bd30d905747'},
      loko: {status: 'awaiting-access'}
    }
  };
}

// Read-only comparison before the operator uses a staged item. Always check a fresh full catalog.
export function checkPartnerPublication(job, offers) {
  const item = preparePartnerPublication(job);
  if (item?.status !== 'staged') return item;
  const {channels, ...snapshot} = item;
  if (job.partnerPublication && Object.entries(snapshot).some(([key,value]) => job.partnerPublication[key] !== value)) {
    return review('staged-data-changed');
  }
  const d = job.preparation.result.draft;
  const match = reconcileNightOffer(offers,d);
  const offer = offers.find(o => o.id === item.salesBoxId);
  if (match.status !== 'verified' || match.remoteId !== item.salesBoxId ||
      offer?.internalId !== item.sku || offer.originalURL !== item.photoUrl ||
      (offer.externalId && offer.externalId !== d.id)) return review('current-offer-changed');
  return {...snapshot, channels: job.partnerPublication?.channels ?? channels};
}
