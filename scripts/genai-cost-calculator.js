// Updated: per-ratio generation on Stability (no hero-crop reuse)
const products = 2;
const aspectRatios = 3; // 1:1, 9:16, 16:9 — native enum values
const localesPerProduct = 1;

// Now each product × ratio is its own generation (best composition)
const imagesToGenerate = products * aspectRatios * localesPerProduct; // 6

// Provider price points (per image, via Bedrock)
const priceCore = 0.035; // Stable Image Core (draft/preview)  ~$0.03–0.04
const priceSD35 = 0.05; // SD3.5 Large (final)  — mid-estimate, confirm in console
const priceNova = 0.06; // Nova Canvas (legacy) mid of $0.04–0.08, for comparison

const copyCostPerCampaign = 0.005; // localized copy, sub-cent, rounded up

const cost = (perImage) => imagesToGenerate * perImage + copyCostPerCampaign;

console.log({
  imagesToGenerate, // 6
  core_draft: `$${cost(priceCore).toFixed(3)}`, // ~$0.215
  sd35_final: `$${cost(priceSD35).toFixed(3)}`, // ~$0.305
  nova_legacy: `$${cost(priceNova).toFixed(3)}`, // ~$0.365
  perVariant_sd35: `$${(cost(priceSD35) / imagesToGenerate).toFixed(4)}`, // ~$0.0508
});
// Draft-then-final workflow: 6 Core drafts + N approved SD3.5 finals,
// so real cost sits between core_draft and sd35_final depending on approval rate.
