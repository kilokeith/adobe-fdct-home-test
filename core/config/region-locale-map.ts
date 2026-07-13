/**
 * Region/market → suggested locales.
 * WHY rule-based (not an LLM call): deterministic, instant, zero-cost, and I can
 * point an interviewer at the exact mapping and defend every entry. Suggestions
 * only PRE-CHECK boxes; the user always has final control. English is always
 * available and is the default when nothing matches.
 * LIMITATION: coarse country/region granularity; real i18n would use CLDR/BCP-47
 * territory data and per-market locale variants (es-MX vs es-ES). Documented in README.
 */
export const SUPPORTED_LOCALES = ["en", "es", "ja", "fr"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];

/** Lowercased substring match against the free-text Target Region/Market field. */
const REGION_LOCALE_RULES: Array<{ match: string[]; locales: Locale[] }> = [
  { match: ["japan", "jp", "tokyo", "osaka"], locales: ["ja"] },
  {
    match: ["spain", "es", "madrid", "mexico", "latam", "latin america", "argentina", "colombia", "chile"],
    locales: ["es"],
  },
  { match: ["france", "fr", "paris", "quebec", "québec", "montreal", "belgium", "francophone"], locales: ["fr"] },
  { match: ["usa", "us", "united states", "uk", "canada", "australia", "global", "worldwide"], locales: ["en"] },
];

/** Returns suggested locales; 'en' always included, deduped, order-stable. */
export function suggestLocales(targetRegion: string, targetAudience = ""): Locale[] {
  const hay = `${targetRegion} ${targetAudience}`.toLowerCase();
  const hits = new Set<Locale>(["en"]); // English always suggested
  for (const rule of REGION_LOCALE_RULES) {
    if (rule.match.some((m) => hay.includes(m))) rule.locales.forEach((l) => hits.add(l));
  }
  return SUPPORTED_LOCALES.filter((l) => hits.has(l)); // stable canonical order
}
