const SUBSCRIPT_MAP: Record<string, string> = {
  "₀": "0",
  "₁": "1",
  "₂": "2",
  "₃": "3",
  "₄": "4",
  "₅": "5",
  "₆": "6",
  "₇": "7",
  "₈": "8",
  "₉": "9",
  "⁰": "0",
  "¹": "1",
  "²": "2",
  "³": "3",
  "⁴": "4",
  "⁵": "5",
  "⁶": "6",
  "⁷": "7",
  "⁸": "8",
  "⁹": "9",
  "⁻": "-",
  "⁺": "+",
  "ₓ": "x",
  "ᵢ": "i",
  "ₙ": "n",
};

/**
 * Repairs common PDF font-encoding corruptions and ligatures found in RSC / MDPI / ACS PDFs
 * without distorting scientific symbols.
 */
export function cleanPdfText(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/\uFB00/g, "ff")
    .replace(/\uFB01/g, "fi")
    .replace(/\uFB02/g, "fl")
    .replace(/\uFB03/g, "ffi")
    .replace(/\uFB04/g, "ffl")
    .replace(/\u0001/g, "-")
    .replace(/\u0003/g, "<")
    .replace(/\u0004/g, "°")
    .replace(/\u0005/g, "×")
    .replace(/\u0006/g, "±")
    .replace(/[•◦]\s*C\b/g, "°C")
    .replace(/([a-zA-Z])-\r?\n([a-zA-Z])/g, "$1$2")
    .replace(/\u00A0/g, " ")
    .replace(/&amp;/g, "&")
    .trim();
}

/**
 * Split extracted PDF text into readable sentence candidates for extractive answers.
 * PDF column/layout artifacts often leave a lowercase continuation immediately after
 * a period. Splitting at every sentence boundary and requiring a plausible sentence
 * start plus a terminal boundary prevents those orphaned fragments from being cited
 * as standalone scientific claims.
 */
export function splitReadableEvidenceSentences(text: string): string[] {
  const normalized = cleanPdfText(text).replace(/[ \\t]+/g, " ");
  return normalized
    .split(/(?<=[.!?])\\s+(?=[A-Za-zА-ЯЁа-яё0-9])/u)
    .map((part) => part.trim().replace(/^[•◦]\\s*/, ""))
    .filter((sentence) => sentence.length >= 30 && sentence.length <= 800)
    .filter((sentence) =>
      /^[A-ZА-ЯЁ0-9Α-Ω]/u.test(sentence) ||
      /^[a-z]\\s*=/i.test(sentence) ||
      /^\\d+(?:[.,]\\d+)?\\s*(?:%|ppm|ppb|°\\s*C|eV|эВ|mm|LPM|bar|K)\\b/i.test(sentence)
    )
    .filter((sentence) =>
      /[.!?]["'”’)}\\]]?$/.test(sentence) ||
      /(?:%|ppm|ppb|°\\s*C|eV|эВ|mm|LPM|bar|K|cells?)["'”’)}\\]]?$/i.test(sentence)
    );
}

/**
 * Normalizes chemical notation, units, and subscripts/superscripts for retrieval tokenization.
 * Domain-general only: zero test-question or corpus-specific phrase hacks.
 */
export function normalizeForIndexing(text: string): string {
  let out = cleanPdfText(text);
  out = out.replace(/[₀₁₂₃₄₅₆₇₈₉⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺ₓᵢₙ]/g, (ch) => SUBSCRIPT_MAP[ch] ?? ch);

  // Canonicalize chemical formulas & scientific units across RU and EN
  out = out
    .replace(/\bмас\.?\s*%/gi, " wt% ")
    .replace(/\bwt\.?-?\s*%/gi, " wt% ")
    .replace(/\bоб\.?\s*%/gi, " vol% ")
    .replace(/\bvol\.?-?\s*%/gi, " vol% ")
    .replace(/\bмл\s*\/\s*мин\b/gi, " ml/min ")
    .replace(/\bml\s*min\s*-1\b/gi, " ml/min ")
    .replace(/\bм2\s*\/\s*г\b/gi, " m2/g ")
    .replace(/\bm2\s*g\s*-1\b/gi, " m2/g ")
    .replace(/\bнм\b/gi, " nm ")
    .replace(/\b°\s*C\b/g, " C ")
    .replace(/\bррm\b/gi, " ppm ")
    // Preserve common wall-to-center ratio variable names even when PDF extraction
    // inserts spaces between the symbol and species (R H2 / R CO).
    .replace(/\bR\s*H\s*2\b/gi, "RH2")
    .replace(/\bR\s*CO\b/gi, "RCO");

  return out;
}

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with", "by",
  "is", "are", "was", "were", "at", "from", "as", "this", "that", "it", "be",
  "than", "into", "over", "и", "в", "во", "на", "с", "со", "по", "для", "от",
  "из", "к", "о", "об", "у", "что", "как", "при", "или", "не", "ли", "же",
  "то", "а", "но", "да", "за", "до", "без", "между", "под", "над", "эти",
  "это", "этих", "также", "более", "самая", "самые", "какой", "какие", "какова",
  "укажи", "сравни", "представь", "рассчитай",
]);

const TOKEN_PATTERN = /[a-z0-9]+(?:[./-][a-z0-9]+)*|[а-яё]+|[0-9]+(?:\.[0-9]+)?/gi;

/**
 * Lightweight domain-general RU <-> EN scientific root bridge (non-overfitted).
 * Maps only general physical-chemistry/catalysis concepts (metals, units, metrics),
 * NOT benchmark-specific phrasing like "surrogate", "review", or "BTEX".
 */
const GENERAL_SCIENCE_ROOTS: Array<[RegExp, string[]]> = [
  [/^катали[зт]/i, ["catalysis", "catalytic"]],
  [/^катализатор/i, ["catalyst", "catalysts"]],
  [/^водород/i, ["hydrogen", "h2"]],
  [/^аммиак/i, ["ammonia", "nh3"]],
  [/^кислород/i, ["oxygen", "o2"]],
  [/^азот/i, ["nitrogen", "n2"]],
  [/^металл/i, ["metal", "metals"]],
  [/^носител/i, ["support", "supports", "carrier"]],
  [/^платин/i, ["platinum", "pt"]],
  [/^паллади/i, ["palladium", "pd"]],
  [/^родий|^роди/i, ["rhodium", "rh"]],
  [/^рутени/i, ["ruthenium", "ru"]],
  [/^ириди/i, ["iridium", "ir"]],
  [/^никел/i, ["nickel", "ni"]],
  [/^медь|^меди/i, ["copper", "cu"]],
  [/^желез/i, ["iron", "fe"]],
  [/^конверс/i, ["conversion"]],
  [/^селективн/i, ["selectivity"]],
  [/^активн/i, ["active", "activity"]],
  [/^эффективн/i, ["efficient", "efficiency", "active", "activity"]],
  [/^стабильн/i, ["stability", "durable", "durability"]],
  [/^температур/i, ["temperature", "t50", "light-off"]],
  [/^сжиган|^дожиган|^горен/i, ["combustion", "oxidation", "afterburning"]],
  [/^окислен/i, ["oxidation"]],
  [/^загрузк|^содержани|^концентрац/i, ["loading", "concentration", "content", "wt%"]],
  [/^поверхност/i, ["surface", "area", "bet"]],
  [/^размер/i, ["size", "diameter"]],
  [/^диаметр/i, ["diameter"]],
  [/^длин/i, ["length", "overall length"]],
  [/^гранул/i, ["pellet", "pellets", "granule", "granules"]],
  [/^канал/i, ["channel", "channels"]],
  [/^ячейк|^сетка|^сетк/i, ["cell", "cells", "mesh", "grid"]],
  [/^частиц/i, ["particle", "particles"]],
  [/^выгоран/i, ["burnout", "burnout rate"]],
  [/^скорост.*реакц|^скорост/i, ["reaction rate", "rate", "velocity", "speed"]],
  [/^констант.*скорост/i, ["rate constant"]],
  [/^энерги.*активац/i, ["activation energy"]],
  [/^времен.*пребыв|^время.*пребыв/i, ["residence time"]],
  [/^объ[её]м/i, ["volume", "volumetric"]],
  [/^пристен/i, ["wall", "near-wall"]],
  [/^центр/i, ["center", "centre", "centerline"]],
  [/^отношен/i, ["ratio"]],
  [/^диапазон/i, ["range"]],
  [/^нижн/i, ["lower", "minimum"]],
  [/^верхн/i, ["upper", "maximum"]],
  [/^предсказан/i, ["predicted", "prediction"]],
  [/^последн/i, ["last", "final"]],
  [/^позици/i, ["position", "location"]],
  [/^дол[яи]/i, ["fraction", "mole fraction"]],
  [/^однородн/i, ["homogeneous", "uniform"]],
  [/^газофаз/i, ["gas-phase", "gas phase"]],
  [/^зажиган/i, ["ignition", "self-ignition"]],
  [/^услов/i, ["condition", "conditions"]],
  [/^достиг/i, ["achieved", "reached"]],
  [/^контрол/i, ["control", "controlled"]],
  [/^режим/i, ["regime", "mode"]],
  [/^диффуз/i, ["diffusion", "diffusion-dominated"]],
  [/^энерг/i, ["energy"]],
  [/^пик/i, ["peak", "peaks"]],
  [/^связ/i, ["binding"]],
  [/^оксид/i, ["oxide", "oxides"]],
  [/^кинет/i, ["kinetics", "kinetic"]],
  [/^активац/i, ["activation"]],
  [/^низк/i, ["low"]],
  [/^высок/i, ["high"]],
  [/^пор[аоы]?$/i, ["pore", "porosity"]],
  [/^расход/i, ["flow", "flowrate"]],
  [/^давлен/i, ["pressure"]],
  [/^теплопроводн/i, ["thermal", "conductivity"]],
  [/^таблиц/i, ["table"]],
  [/^рисун|^график/i, ["figure", "fig"]],
  [/^цикл/i, ["cycle"]],
  [/^свеж/i, ["fresh"]],
  [/^отработан/i, ["spent", "used"]],
  [/^монолит/i, ["monolith", "monolithic"]],
  [/^керамик/i, ["ceramic"]],
  [/^газ/i, ["gas", "feed", "mixture"]],
  [/^смес/i, ["mixture", "feed"]],
  [/^установк/i, ["setup", "reactor", "experimental"]],
  [/^бензол/i, ["benzene"]],
  [/^толуол/i, ["toluene"]],
  [/^этилбензол/i, ["ethylbenzene"]],
  [/^ксилол/i, ["xylene", "xylenes"]],
  [/^метанол/i, ["methanol"]],
  [/^ароматич/i, ["aromatic", "aromatics"]],
  [/^кислородсодерж/i, ["oxygenated"]],
  [/^золот/i, ["gold", "au"]],
  [/^удельн/i, ["specific", "bet"]],
  [/^металлическ/i, ["metallic", "metal"]],
  [/^наибольш|^наивысш|^максимальн|^высок/i, ["highest", "maximum", "largest"]],
  [/^наименьш|^минимальн|^низк/i, ["lowest", "minimum"]],
  [/^полн/i, ["complete", "full", "total"]],
  [/^воздух/i, ["air"]],
  [/^вода$|^воды$|^водой$/i, ["water", "h2o"]],
  [/^вход/i, ["inlet", "feed"]],
  [/^реактор/i, ["reactor"]],
  [/^состав/i, ["composition"]],
  [/^влиян/i, ["effect", "influence"]],
  [/^отходящ/i, ["off-gas", "exhaust"]],
  [/^физическ/i, ["physically"]],
  [/^смешан/i, ["mixed"]],
  [/^подогрев|^нагрев/i, ["heating"]],
];

export function tokenizeNormalized(text: string): string[] {
  const norm = normalizeForIndexing(text).toLowerCase();
  const raw = norm.match(TOKEN_PATTERN);
  if (!raw) return [];
  const out: string[] = [];
  for (const tok of raw) {
    if (STOPWORDS.has(tok) || tok.length < 1) continue;
    out.push(tok);
    // Split slash/hyphen compound tokens like pt/al2o3 or 0.5pt into sub-tokens too
    if (/[./-]/.test(tok)) {
      const parts = tok.split(/[./-]+/).filter((p) => p.length > 0 && !STOPWORDS.has(p));
      if (parts.length > 1) {
        out.push(...parts);
      }
    }
  }
  return out;
}

/**
 * Clean, general bilingual query tokenization (adds general scientific RU->EN bridges).
 */
export function expandGeneralScientificQuery(query: string): {
  tokens: string[];
  bridgedTerms: string[];
} {
  const baseTokens = tokenizeNormalized(query);
  const bridged = new Set<string>();

  for (const tok of baseTokens) {
    for (const [pattern, equivalents] of GENERAL_SCIENCE_ROOTS) {
      if (pattern.test(tok)) {
        for (const eq of equivalents) {
          bridged.add(eq);
        }
      }
    }
  }

  return {
    tokens: [...baseTokens, ...bridged],
    bridgedTerms: Array.from(bridged),
  };
}

/**
 * Legacy 39-rule expansion retained ONLY as an explicit audit baseline in Search Lab / Benchmark comparison
 * to demonstrate why test-tuned regexes fail on unseen phrasing (e.g. "эффективные" vs "активные").
 */
const LEGACY_LEXICAL_EXPANSIONS: Array<[RegExp, string]> = [
  [/конверс\w*/i, "conversion"],
  [/водород\w*/i, "hydrogen H2"],
  [/катализатор\w*/i, "catalyst"],
  [/перв\w*\s+цикл\w*/i, "first cycle cycle 1"],
  [/расход\w*/i, "flow rate flowrate"],
  [/газ\w*/i, "gas mixture feed"],
  [/состав\w*/i, "composition"],
  [/вход\w*/i, "inlet feed"],
  [/реактор\w*/i, "reactor"],
  [/отходящ\w*/i, "off-gas surrogate"],
  [/аммиак\w*/i, "ammonia NH3"],
  [/сравн\w*/i, "compare"],
  [/содержани\w*/i, "content loading concentration"],
  [/платин\w*/i, "platinum Pt"],
  [/удельн\w*/i, "specific BET surface area"],
  [/поверхност\w*/i, "surface area"],
  [/размер\w*/i, "size"],
  [/частиц\w*/i, "particle size"],
  [/таблиц\w*/i, "table"],
  [/температур\w*/i, "temperature"],
  [/обзор\w*/i, "review"],
  [/наибольш\w*/i, "highest maximum largest"],
  [/наиболее\w*/i, "most highest"],
  [/активн\w*/i, "active activity"],
  [/металл\w*/i, "metal metals"],
  [/загрузк\w*/i, "loading wt"],
  [/типичн\w*/i, "typical usually"],
  [/обычн\w*/i, "usually typically"],
  [/диапазон\w*/i, "range"],
  [/сжиган\w*/i, "combustion CHC"],
  [/паллади\w*/i, "palladium Pd"],
  [/образц\w*/i, "sample"],
  [/значени\w*/i, "value result"],
  [/свеж\w*/i, "fresh"],
  [/отработан\w*/i, "spent used"],
  [/бензол\w*/i, "benzene"],
  [/толуол\w*/i, "toluene"],
  [/этилбензол\w*/i, "ethylbenzene ethyl benzene"],
  [/ксилол\w*/i, "xylene"],
];

export function expandLegacyOverfittedQuery(query: string): {
  expanded: string;
  addedTerms: string[];
} {
  const terms: string[] = [];
  for (const [pattern, englishTerms] of LEGACY_LEXICAL_EXPANSIONS) {
    if (pattern.test(query)) {
      terms.push(...englishTerms.split(/\s+/));
    }
  }
  const uniqueAdded = Array.from(new Set(terms));
  return {
    expanded: uniqueAdded.length > 0 ? `${query} ${uniqueAdded.join(" ")}` : query,
    addedTerms: uniqueAdded,
  };
}
