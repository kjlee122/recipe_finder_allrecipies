
"use strict";

// ============================================
// APPLICATION SETTINGS
// ============================================

const RECIPE_FILE = "./recipes.json";
let allRecipesPromise = null;
let insightCandidatePool = [];

const DAYS = [
  "Monday", "Tuesday", "Wednesday",
  "Thursday", "Friday", "Saturday", "Sunday"
];

const PLAN_DAYS = 7;
const MAX_RECIPES = 60;
const RANDOM_RECIPES = 30;
const PACKAGE_PENALTY = 0.12;

let weeklyPlan = [];
let recipePool = [];
let preferredIngredients = [];
let isGenerating = false;

// Cache previously downloaded and processed data.
const recipeCache = new Map();
const ingredientCache = new WeakMap();
const nameCache = new WeakMap();
const suitabilityCache = new WeakMap();

const $ = id => document.getElementById(id);

// ============================================
// GENERAL HELPERS
// ============================================

function setStatus(message) {
  if ($("status")) {
    $("status").textContent = message;
  }
}

function shuffle(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

function roundUp(value) {
  return Math.ceil(value - 1e-7);
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function removePhrases(value, phrases) {
  let text = String(value || "").toLowerCase();

  for (const phrase of [...phrases].sort(
    (a, b) => b.length - a.length
  )) {
    text = text.replace(
      new RegExp(
        `\\b${escapeRegex(phrase)}\\b`, "gi"
      ),
      " "
    );
  }

  return text.replace(/\s+/g, " ").trim();
}

// ============================================
// INGREDIENT NORMALIZATION
// ============================================

function normalizeIngredient(name) {
  const cleaned = removePhrases(
    String(name || "")
      .toLowerCase()
      .replace(/[_ ,]+/g, " "),
    PREPARATION
  );

  return ALIASES[cleaned] || cleaned;
}

function cleanMeasure(measure) {
  let text = String(measure || "")
    .toLowerCase()
    .trim();

  text = text.replace(/\bcut into\b.*$/i, "");

  return removePhrases(
    removePhrases(text, PREPARATION),
    VAGUE
  )
    .replace(/,/g, "")
    .trim();
}

// ============================================
// WATER EXCLUSION
// ============================================

function isCookingWater(name) {
  const words = normalizeIngredient(name)
    .replace(/-/g, " ")
    .split(/\s+/);

  return (
    words.at(-1) === "water" &&
    words.slice(0, -1).every(
      word => WATER_WORDS.has(word)
    )
  );
}

// Reject standalone preparation notes, not ingredients with unknown amounts.
const NON_INGREDIENT_LABELS = new Set([
  "and", "or", "divided", "beaten", "lightly beaten", "well beaten", "slightly beaten", "beaten to mix",
  "chopped", "finely chopped", "diced", "minced", "sliced", "shredded",
  "drained", "rinsed", "peeled", "crushed", "melted", "softened",
  "thawed", "cooled", "cooked", "uncooked", "optional", "to taste",
  "as needed", "for serving", "for garnish", "garnish", "boneless",
  "skinless", "room temperature", "divided use", "plus more", "extra",
  "fresh", "dried", "large", "medium", "small", "about", "approximately"
]);
function isDescriptorOnly(value) {
  const label = String(value || "").toLowerCase().trim()
    .replace(/^[,;:()\s]+|[,;:()\s.]+$/g, "")
    .replace(/\s+/g, " ");
  return !label || NON_INGREDIENT_LABELS.has(label) ||
    /^(?:coarsely|finely|roughly|thinly|lightly|freshly|well|gently|thoroughly|pressed|torn|coarsely ground|finely ground|stemmed|zested|juiced|deveined|pitted|cut into.*|cut in.*|cut.*pieces|.*and deveined)$/.test(label);
}
function cleanIngredientLabel(value) {
  return String(value || "")
    .replace(/(?:,|;)\s*(?:divided|beaten|chopped|diced|drained|rinsed|peeled|softened|melted|thawed|optional|to taste|for garnish|as needed).*$/i, "")
    .replace(/\b(?:and|or)\s*$/i, "")
    .replace(/\s+/g, " ").trim();
}

// The source dataset sometimes separates preparation words into their own entries.
// Keep the original text for review, but never treat those fragments as groceries.
const AMOUNT_PATTERN = String.raw`(?:\d+(?:\.\d+)?(?:\s+\d+\/\d+|\s*[¼½¾⅓⅔⅛⅜⅝⅞])?|\d+\/\d+|[¼½¾⅓⅔⅛⅜⅝⅞])`;
const UNIT_PATTERN = String.raw`(?:fluid\s+ounces?|fl\.?\s*oz|tablespoons?|teaspoons?|tbsp|tsp|cups?|pints?|quarts?|gallons?|ounces?|oz|pounds?|lbs?|lb|kilograms?|kg|grams?|g|milliliters?|ml|liters?|l|cloves?|slices?|pieces?|bunches?|heads?|cans?|tins?|packages?|packets?|containers?|jars?|sticks?|sprigs?)`;
const AMOUNT_RE = new RegExp(`^(${AMOUNT_PATTERN})(?=\\s|$)`,'i');
const UNIT_RE = new RegExp(`^(${UNIT_PATTERN})(?=\\s|$)`,'i');
function extractIngredient(raw) {
  let text = String(raw || '').trim();
  if (!text || isDescriptorOnly(text)) return null;
  const original = text;
  let measure = '';
  let packageSize = null;
  const countMatch = text.match(AMOUNT_RE);
  if (countMatch) {
    measure = countMatch[1];
    text = text.slice(countMatch[0].length).trim();
    // E.g. 1 (16 ounce) package pasta, or 8 (6 ounce) chicken cutlets.
    const packageMatch = text.match(/^\(([^)]+)\)\s*/);
    if (packageMatch) {
      packageSize = packageMatch[1];
      text = text.slice(packageMatch[0].length).trim();
    }
    const unitMatch = text.match(UNIT_RE) || text.match(/^((?:thin|thick)\s+slices?)(?=\s|$)/i);
    if (unitMatch) {
      measure += ' ' + unitMatch[1].replace(/^(?:thin|thick)\s+/i,'');
      text = text.slice(unitMatch[0].length).trim();
    }
  } else {
    // '1 pint' is measured; a standalone 'pint' is a unit with implicit one.
    const unitMatch = text.match(UNIT_RE) || text.match(/^((?:thin|thick)\s+slices?)(?=\s|$)/i);
    if (unitMatch) {
      measure = '1 ' + unitMatch[1];
      text = text.slice(unitMatch[0].length).trim();
    }
  }
  // Preserve package size as a mass/volume measurement when unambiguous.
  if (packageSize) {
    const pkg = packageSize.match(new RegExp(`^(${AMOUNT_PATTERN})\\s+(${UNIT_PATTERN})$`,'i'));
    if (pkg) {
      const count = parseNumber(measure.split(' ')[0]);
      const per = parseNumber(pkg[1]);
      const unit = pkg[2].toLowerCase();
      const convertible = Object.entries(UNITS).find(([key]) => key === unit);
      if (convertible && Number.isFinite(count) && Number.isFinite(per)) {
        const [type, factor] = convertible[1];
        packageSize = {amount:count*per*factor,type,unit:''};
      } else packageSize = null;
    } else packageSize = null;
  }
  text = text.replace(/^of\s+/i,'').replace(/^(?:large|medium|small|extra large|extra small|fresh|dried|boneless|skinless|packed)\s+/i,'');
  text = text.replace(/,.*$/,'').replace(/\s*\([^)]*\)/g,'').trim();
  const name = normalizeIngredient(cleanIngredientLabel(text));
  if (!name || isDescriptorOnly(name)) return null;
  return {name, measure, original, packageSize};
}
function getIngredients(meal) {
  if (ingredientCache.has(meal)) return ingredientCache.get(meal);
  const items = (meal.ingredients || []).map(extractIngredient).filter(Boolean);
  ingredientCache.set(meal, items);
  return items;
}

function ingredientNames(meal) {
  if (!nameCache.has(meal)) {
    nameCache.set(
      meal,
      new Set(
        getIngredients(meal).map(item => item.name)
      )
    );
  }

  return nameCache.get(meal);
}

// ============================================
// BALANCED RECIPE FAMILIARITY
// ============================================

function scoreRecipeSuitability(meal) {
  if (suitabilityCache.has(meal)) {
    return suitabilityCache.get(meal);
  }

  const ingredients = [...ingredientNames(meal)]
    .filter(name => !isCookingWater(name));

  const common = ingredients.filter(
    name => COMMON_INGREDIENTS.has(name)
  ).length;

  const accessibility = ingredients.length
    ? common / ingredients.length
    : 0;

  const uncommon = ingredients.length - common;

  const title = String(meal.strMeal || "")
    .toLowerCase();

  const familiarity = Math.min(
    FAMILIAR_MEAL_KEYWORDS.filter(
      keyword => title.includes(keyword)
    ).length,
    2
  );

  const score =
    accessibility * RECIPE_WEIGHTS.accessibility +
    familiarity * RECIPE_WEIGHTS.familiarity -
    uncommon * RECIPE_WEIGHTS.uncommonIngredientPenalty * 0.2;

  suitabilityCache.set(meal, score);
  return score;
}

// ============================================
// LOCAL ALLRECIPES DATASET
// ============================================
async function loadRecipeDatabase() {
  if (!allRecipesPromise) {
    allRecipesPromise = fetch(RECIPE_FILE).then(response => {
      if (!response.ok) throw new Error("Cannot load recipes.json");
      return response.json();
    }).catch(error => { allRecipesPromise = null; throw error; });
  }
  return allRecipesPromise;
}

function recipeEligible(meal) {
  // Only likely complete lunch/dinner dishes; exclude components and unknowns.
  if (meal.category !== "main") return false;
  if (!meal.ingredients || meal.ingredients.length < 4 || meal.ingredients.length > 16) return false;
  if (meal.totalTime && meal.totalTime > 90) return false;
  return true;
}

async function buildRecipePool(ingredients, limit) {
  const all = await loadRecipeDatabase();
  const terms = ingredients.flatMap(term => RECIPE_SEARCH_TERMS[term] || [term]);
  const requested = terms.map(t => t.toLowerCase());
  const candidates = all.filter(meal=>recipeEligible(meal) && ChefAccounts.allows(meal)).map(meal => {
    const title = meal.title.toLowerCase();
    const text = meal.ingredients.join(" ").toLowerCase();
    const hits = requested.filter(term => title.includes(term) || text.includes(term)).length;
    return {meal, hits, rank: hits * 6 + (meal.rating || 0) + Math.random() * 5 - meal.ingredients.length * 0.15};
  }).filter(x => !ingredients.length || x.hits > 0);
  candidates.sort((a,b) => b.rank-a.rank);
  return candidates.slice(0, Math.max(limit, 80)).map(x => ({
    ...x.meal,
    idMeal: x.meal.id,
    strMeal: x.meal.title,
    strCategory: x.meal.mealFamily
  }));
}

// ============================================
// WEEKLY OPTIMIZATION
// ============================================

function scorePlan(plan) {
  const counts = new Map();
  const categories = new Map();

  let preferenceScore = 0;
  let suitability = 0;

  for (const meal of plan) {
    suitability += scoreRecipeSuitability(meal);

    for (const name of ingredientNames(meal)) {
      if (isCookingWater(name)) continue;

      counts.set(
        name,
        (counts.get(name) || 0) + 1
      );

      if (preferredIngredients.some(
        preferred => name.includes(preferred)
      )) {
        preferenceScore++;
      }
    }

    const category =
      meal.strCategory || "Unknown";

    categories.set(
      category,
      (categories.get(category) || 0) + 1
    );
  }

  let reuse = 0;
  let repeatedCategories = 0;

  for (const count of counts.values()) {
    reuse += Math.max(0, count - 1);
  }

  for (const count of categories.values()) {
    repeatedCategories += Math.max(0, count - 1);
  }

  return (
    reuse * RECIPE_WEIGHTS.ingredientReuse +
    preferenceScore * RECIPE_WEIGHTS.userPreference -
    counts.size * RECIPE_WEIGHTS.ingredientVariety -
    repeatedCategories *
      RECIPE_WEIGHTS.categoryRepetition +
    suitability
  );
}

function optimizeWeek(pool, days = PLAN_DAYS) {
  if (pool.length < days) {
    throw new Error(
      "Not enough recipes found. Try different ingredients."
    );
  }

  let bestPlan = null;
  let bestScore = -Infinity;

  for (let attempt = 0; attempt < 12; attempt++) {
    const plan = shuffle([...pool]).slice(0, days);

    for (let iteration = 0; iteration < 4; iteration++) {
      let improved = false;

      for (let day = 0; day < days; day++) {
        const used = new Set(
          plan
            .filter((_, index) => index !== day)
            .map(meal => meal.idMeal)
        );

        let winner = plan[day];
        let winnerScore = scorePlan(plan);

        for (const candidate of pool) {
          if (used.has(candidate.idMeal)) continue;

          const trial = [...plan];
          trial[day] = candidate;

          const score = scorePlan(trial);

          if (score > winnerScore) {
            winner = candidate;
            winnerScore = score;
          }
        }

        if (winner.idMeal !== plan[day].idMeal) {
          plan[day] = winner;
          improved = true;
        }
      }

      if (!improved) break;
    }

    const score = scorePlan(plan);

    if (score > bestScore) {
      bestScore = score;
      bestPlan = [...plan];
    }
  }

  return bestPlan;
}

// ============================================
// MEASUREMENT PARSING
// ============================================

function parseNumber(value) {
  let text = String(value).trim();

  for (const [symbol, fraction] of
    Object.entries(FRACTIONS)) {
    text = text.replaceAll(
      symbol,
      ` ${fraction} `
    );
  }

  let total = 0;

  for (const part of text.trim().split(/\s+/)) {
    if (part.includes("/")) {
      const [a, b] = part.split("/").map(Number);

      if (!Number.isFinite(a) || !b) return NaN;

      total += a / b;
    } else {
      const number = Number(part);

      if (!Number.isFinite(number)) return NaN;

      total += number;
    }
  }

  return total;
}

function parseMeasurement(name, raw, packageSize = null) {
  if (packageSize) return {...packageSize};
  const text = cleanMeasure(raw).replace(/^(a|an)\s+/, '1 ').replace(/\s+/g,' ').trim();
  const match = text.match(new RegExp(`^(${AMOUNT_PATTERN})(?:\\s+(.*))?$`,'i'));
  if (!match) return null;
  const amount = parseNumber(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  let unit = (match[2] || '').trim().toLowerCase();
  if (!unit) return {amount,type:'count',unit:name==='garlic'?'clove':'whole'};
  if (unit === 'stick' || unit === 'sticks') {
    if (name === 'butter' || name.endsWith(' butter')) return {amount:amount*113.398,type:'weight',unit:''};
    return null;
  }
  if (unit === 'jar' || unit === 'container' || unit === 'package') return {amount,type:'count',unit};
  if (unit === 'sprig' || unit === 'sprigs') return {amount,type:'count',unit:'sprig'};
  if (UNITS[unit]) return {amount:amount*UNITS[unit][1],type:UNITS[unit][0],unit:''};
  if (COUNT_UNITS[unit]) return {amount,type:'count',unit:COUNT_UNITS[unit]};
  return null;
}

// ============================================
// SHOPPING QUANTITY CONVERSIONS
// ============================================

function normalizeShoppingQuantity(name, parsed) {
  if (
    WHOLE_WEIGHTS[name] &&
    parsed.type === "weight"
  ) {
    return {
      amount: parsed.amount / WHOLE_WEIGHTS[name],
      type: "count",
      unit: "whole"
    };
  }

  if (
    WHOLE_WEIGHTS[name] &&
    CHOPPED_CUP_WEIGHTS[name] &&
    parsed.type === "volume"
  ) {
    return {
      amount:
        (parsed.amount / ML_PER_CUP) *
        CHOPPED_CUP_WEIGHTS[name] /
        WHOLE_WEIGHTS[name],
      type: "count",
      unit: "whole"
    };
  }

  if (
    CUP_WEIGHTS[name] &&
    parsed.type === "volume"
  ) {
    return {
      amount:
        (parsed.amount / ML_PER_CUP) *
        CUP_WEIGHTS[name],
      type: "weight",
      unit: ""
    };
  }

  if (
    LIQUID_DENSITIES[name] &&
    parsed.type === "weight"
  ) {
    return {
      amount:
        parsed.amount / LIQUID_DENSITIES[name],
      type: "volume",
      unit: ""
    };
  }

  return parsed;
}

// ============================================
// PACKAGE OPTIMIZATION
// ============================================

function recommendPackages(required, catalog) {
  if (!(required > 0)) return null;

  const sizes = [...catalog.packages].sort(
    (a, b) => a - b
  );

  const largest = sizes.at(-1);

  const baselineCount = Math.max(
    0,
    Math.floor(required / largest) - 1
  );

  const baseline = baselineCount * largest;
  const remainder = required - baseline;

  let best = null;

  function search(total, count, start) {
    if (total + 1e-6 >= remainder) {
      const score =
        (total - remainder) / required +
        PACKAGE_PENALTY *
        (baselineCount + count - 1);

      if (
        !best ||
        score < best.score - 1e-9 ||
        (
          Math.abs(score - best.score) < 1e-9 &&
          count < best.count
        )
      ) {
        best = {
          total: baseline + total,
          count: baselineCount + count,
          score
        };
      }

      return;
    }

    if (count >= 6) return;

    for (let i = start; i < sizes.length; i++) {
      search(
        total + sizes[i],
        count + 1,
        i
      );
    }
  }

  search(0, 0, 0);
  return best;
}

// ============================================
// GROCERY FORMATTING
// ============================================

function formatCookingNumber(value) {
  return String(roundUp(value));
}

function formatWeight(grams) {
  if (grams >= G_PER_LB) {
    return `${formatCookingNumber(grams / G_PER_LB)} lb`;
  }

  if (grams >= G_PER_OZ) {
    return `${formatCookingNumber(grams / G_PER_OZ)} oz`;
  }

  return `${formatCookingNumber(grams)} g`;
}

function formatVolume(ml) {
  if (ml < 3 * ML_PER_TSP) {
    return `${formatCookingNumber(ml / ML_PER_TSP)} tsp`;
  }

  if (ml < 4 * ML_PER_TBSP) {
    return `${formatCookingNumber(ml / ML_PER_TBSP)} tbsp`;
  }

  if (ml < 4 * ML_PER_CUP) {
    const amount = formatCookingNumber(
      ml / ML_PER_CUP
    );

    return `${amount} ${
      amount === "1" ? "cup" : "cups"
    }`;
  }

  return `${formatCookingNumber(ml / 946.353)} qt`;
}

function formatCount(amount, unit) {
  const rounded = roundUp(amount);

  if (unit === "whole") {
    return String(rounded);
  }

  const plurals = {
    clove: "cloves",
    bulb: "bulbs",
    head: "heads",
    leaf: "leaves",
    bunch: "bunches",
    can: "cans",
    tin: "tins",
    slice: "slices",
    piece: "pieces",
    packet: "packets",
    package: "packages"
  };

  const label = rounded === 1
    ? unit
    : (plurals[unit] || `${unit}s`);

  return `${rounded} ${label}`;
}

function formatQuantity(parsed) {
  if (parsed.type === "weight") {
    return formatWeight(parsed.amount);
  }

  if (parsed.type === "volume") {
    return formatVolume(parsed.amount);
  }

  if (parsed.type === "count") {
    return formatCount(parsed.amount, parsed.unit);
  }

  return "";
}

function formatPackageTotal(total, type) {
  if (type === "weight") {
    return formatWeight(total);
  }

  if (total >= 3785.41) {
    return `${formatCookingNumber(total / 3785.41)} gallons`;
  }

  if (total >= 946.353) {
    return `${formatCookingNumber(total / 946.353)} qt`;
  }

  if (total >= 473.176) {
    return `${formatCookingNumber(total / 473.176)} pints`;
  }

  return `${formatCookingNumber(total)} mL`;
}

// ============================================
// GROCERY LIST
// ============================================

function renderGroceryList() {
  const list = $("grocery-list");
  list.replaceChildren();

  const groceries = new Map();

  for (const meal of weeklyPlan) {
    for (const ingredient of getIngredients(meal)) {
      const name = ingredient.name;

      if (isCookingWater(name)) continue;

      if (!groceries.has(name)) {
        groceries.set(name, {
          quantities: [],
          unspecified: false
        });
      }

      const entry = groceries.get(name);

      const parsed = parseMeasurement(
        name,
        ingredient.measure
      );

      if (!parsed) {
        entry.unspecified = true;
        continue;
      }

      entry.quantities.push(
        normalizeShoppingQuantity(name, parsed)
      );
    }
  }

  const sorted = [...groceries.entries()].sort(
    (a, b) => a[0].localeCompare(b[0])
  );

  for (const [name, entry] of sorted) {
    const quantities = [];
    const catalog = PACKAGE_CATALOG[name];

    let required = 0;
    const remaining = [];

    for (const parsed of entry.quantities) {
      if (
        catalog &&
        parsed.type === catalog.type
      ) {
        required += parsed.amount;
      } else {
        remaining.push(parsed);
      }
    }

    if (catalog && required > 0) {
      const recommendation = recommendPackages(
        required,
        catalog
      );

      if (recommendation) {
        quantities.push(
          formatPackageTotal(
            recommendation.total,
            catalog.type
          )
        );
      }
    }

    const totals = new Map();

    for (const parsed of remaining) {
      const key =
        `${parsed.type}|${parsed.unit || ""}`;

      if (!totals.has(key)) {
        totals.set(key, {
          ...parsed,
          amount: 0
        });
      }

      totals.get(key).amount += parsed.amount;
    }

    for (const total of totals.values()) {
      quantities.push(formatQuantity(total));
    }

    const item = document.createElement("li");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";

    const label = document.createElement("span");

    const display = quantities
      .filter(Boolean)
      .join(" + ");

    label.textContent = display
      ? ` ${name}: ${display}`
      : ` ${name} (quantity unspecified)`;

    item.append(checkbox, label);
    list.appendChild(item);
  }
}

// ============================================
// GENERATE WEEK
// ============================================

// ============================================
// WEEKLY PLAN ANALYSIS
// ============================================

const RANDOM_COMPARISONS = 200;

// Count how often each ingredient appears
// across different recipes.
function calculateIngredientMetrics(plan) {
  const counts = new Map();

  for (const meal of plan) {
    for (const name of ingredientNames(meal)) {
      if (isCookingWater(name)) continue;

      counts.set(
        name,
        (counts.get(name) || 0) + 1
      );
    }
  }

  const unique = counts.size;

  const reused = [...counts.values()].filter(
    count => count >= 2
  ).length;

  return {
    unique,
    reused,
    reusePercentage: unique
      ? (reused / unique) * 100
      : 0
  };
}

// Estimate unused package quantities.
//
// Only ingredients with configured package
// sizes and compatible measurements count.
// This does not estimate spoilage or actual
// food waste.

function calculatePackageLeftovers(plan) {
  const requirements = new Map();

  for (const meal of plan) {
    for (const ingredient of getIngredients(meal)) {
      const name = ingredient.name;

      if (isCookingWater(name)) continue;

      const catalog = PACKAGE_CATALOG[name];
      if (!catalog) continue;

      const parsed = parseMeasurement(
        name,
        ingredient.measure
      );

      if (!parsed) continue;

      const normalized = normalizeShoppingQuantity(
        name,
        parsed
      );

      if (normalized.type !== catalog.type) {
        continue;
      }

      requirements.set(
        name,
        (requirements.get(name) || 0) +
          normalized.amount
      );
    }
  }

  let purchased = 0;
  let unused = 0;
  let measuredIngredients = 0;

  // Weight and volume must not be added together.
  // Calculate a separate ratio for each ingredient,
  // then average those ratios.

  for (const [name, required] of requirements) {
    const catalog = PACKAGE_CATALOG[name];

    const recommendation = recommendPackages(
      required,
      catalog
    );

    if (!recommendation || !recommendation.total) {
      continue;
    }

    const leftover = Math.max(
      0,
      recommendation.total - required
    );

    unused += leftover / recommendation.total;
    purchased += 1;
    measuredIngredients++;
  }

  return {
    percentage: purchased
      ? (unused / purchased) * 100
      : null,
    measuredIngredients
  };
}

// Generate a random seven-meal combination
// without changing the user's actual plan.
function createRandomPlan(pool, days) {
  return shuffle([...pool]).slice(0, days);
}

// Compare the selected plan with random plans
// from the same recipe pool.
function compareWithRandomPlans(
  plan,
  pool,
  samples = RANDOM_COMPARISONS
) {
  if (pool.length < plan.length || !plan.length) {
    return null;
  }

  let totalUnique = 0;
  let totalReuse = 0;

  for (let i = 0; i < samples; i++) {
    const randomPlan = createRandomPlan(
      pool,
      plan.length
    );

    const metrics = calculateIngredientMetrics(
      randomPlan
    );

    totalUnique += metrics.unique;
    totalReuse += metrics.reusePercentage;
  }

  return {
    averageUnique: totalUnique / samples,
    averageReuse: totalReuse / samples,
    samples
  };
}

// Display the results in the dashboard.
function renderPlanAnalysis() {
  const section = $("plan-analysis");

  if (!section || weeklyPlan.length === 0) {
    if (section) section.hidden = true;
    return;
  }

  const metrics = calculateIngredientMetrics(
    weeklyPlan
  );

  const leftovers = calculatePackageLeftovers(
    weeklyPlan
  );

  const comparison = compareWithRandomPlans(
    weeklyPlan,
    recipePool
  );

  $("reuse-percentage").textContent =
    `${Math.round(metrics.reusePercentage)}%`;

  $("unique-ingredients").textContent =
    metrics.unique;

  $("reused-ingredients").textContent =
    metrics.reused;

  $("package-leftovers").textContent =
    leftovers.percentage === null
      ? "N/A"
      : `${Math.round(leftovers.percentage)}%`;

  $("optimized-count").textContent =
    `${metrics.unique} ingredients`;

  if (comparison) {
    $("random-count").textContent =
      `${comparison.averageUnique.toFixed(1)} ingredients`;

    const difference =
      comparison.averageUnique - metrics.unique;

    const summary = $("comparison-summary");

    if (difference > 0) {
      summary.textContent =
        `Your plan uses approximately ` +
        `${difference.toFixed(1)} fewer distinct ` +
        `ingredients than the average of ` +
        `${comparison.samples} random plans.`;
    } else if (difference < 0) {
      summary.textContent =
        `Your plan uses approximately ` +
        `${Math.abs(difference).toFixed(1)} more ` +
        `distinct ingredients than the random average.`;
    } else {
      summary.textContent =
        "Your plan uses approximately the same " +
        "number of ingredients as random plans.";
    }
  } else {
    $("random-count").textContent = "N/A";

    $("comparison-summary").textContent =
      "Not enough recipes for comparison.";
  }

  section.hidden = false;
}

// Two-week planner: each recipe is cooked once per week and portioned for repeat meals.
let plans = [[], [], [], []];
let schedules = [[], [], [], []];
let mealStatuses = Array.from({length:4},()=>Array(14).fill("pending"));
const TRACKING_KEY = "meal-planner-two-week-progress-v1-" + ChefAccounts.current().id;
const HISTORY_KEY = "yes-chef-plan-history-v1-" + ChefAccounts.current().id;
const SHOPPING_KEY = "yes-chef-shopping-checks-v1-" + ChefAccounts.current().id;
let shoppingChecks = {};
try { shoppingChecks = JSON.parse(localStorage.getItem(SHOPPING_KEY) || "{}"); } catch { shoppingChecks = {}; }
function shoppingCheckbox(key, label) {
  const check=document.createElement("input"); check.type="checkbox";
  check.checked=Boolean(shoppingChecks[key]); check.setAttribute("aria-label",label);
  check.addEventListener("change",()=>{shoppingChecks[key]=check.checked;try{localStorage.setItem(SHOPPING_KEY,JSON.stringify(shoppingChecks));}catch{};check.closest("li")?.classList.toggle("is-purchased",check.checked);});
  return check;
}

let weekPools = Array.from({length:4},()=>[]);
let weekPurchases = Array.from({length:4},()=>new Map());
let weekLeftovers = Array.from({length:4},()=>new Map());
let unknownQuantities = [];
const SLOT_NAMES = ["Lunch", "Dinner"];
const HORIZON_BY_TIER={free:2,plus:3,premium:4};
function activeWeeks(){return HORIZON_BY_TIER[ChefAccounts.current().tier]||2;}
function configureHorizon(){
  const n=activeWeeks();
  document.querySelectorAll('.extra-week').forEach(el=>{const w=Number(el.dataset.weekControl||el.dataset.tab?.replace('week',''));el.hidden=w>n;});
  $('find-recipes').textContent=`Generate ${n} Weeks`;
  $('random-week').textContent=`Random ${n} Weeks`;
}
// Store all observed and modeled prices with evidence labels; never label modeled prices as real store quotes.
let priceCatalog=new Map();
fetch('./grocery-catalog.json').then(r=>{if(!r.ok)throw Error('Price catalog unavailable');return r.json()}).then(data=>{
 priceCatalog=new Map((data.items||[]).map(x=>[String(x.ingredient).toLowerCase(),x]));
 renderTwoWeekInsights();
}).catch(e=>{console.warn('Price model unavailable:',e);if($('price-coverage'))$('price-coverage').textContent='Reference price catalog unavailable; cost estimates cannot be calculated.';});
const PRICE_UNITS={oz:28.3495,lb:453.592,g:1,kg:1000,ml:1,l:1000,'fl oz':29.5735,cup:236.588,pint:473.176,qt:946.353,gallon:3785.41};
// Explicit grocery-product categories. Avoid fuzzy substring matches (e.g. fish vs fish sauce).
const PRICE_ALIASES={
 'whole beef tenderloin':'beef tenderloin','steaks beef tenderloin':'beef tenderloin','beef tenderloin steaks':'beef tenderloin',
 'salmon fillet':'salmon','salmon fillets':'salmon','fillets salmon':'salmon',
 'part-skim mozzarella cheese':'mozzarella cheese','shredded mozzarella cheese':'mozzarella cheese',
 'mozzarella balls in oil':'mozzarella cheese','shaved parmesan cheese':'parmesan cheese',
 'coarsely ground black pepper':'black pepper','ground black pepper':'black pepper','pepper':'black pepper',
 'shallots':'shallot','green onions':'scallions','spring onions':'scallions',
 'cherry tomatoes':'tomatoes','ziti pasta':'pasta','spaghetti':'pasta',
 'meatless spaghetti sauce':'tomato sauce','ricotta cheese':'ricotta cheese',
 'chicken breast halves':'chicken breast','boneless chicken breast halves':'chicken breast',
 'chicken cutlets':'chicken breast','thai basil':'basil','fresh rosemary':'rosemary',
 'fresh chives':'chives','thyme leaves':'thyme','fresh sage leaves':'sage',
 'low-sodium chicken broth':'chicken broth','vegetable broth':'vegetable stock',
 'lemon-infused white balsamic vinegar':'balsamic vinegar','dry white wine':'white wine',
 'unsalted butter':'butter','fillets salmon':'salmon',
 'spicy flavored tempeh':'tempeh','taco seasoning mix':'taco seasoning',
 'olive oil':'olive oil','garlic':'garlic', 'fresh salmon':'salmon','salmon steaks':'salmon','fresh basil':'basil','coarsely ground pepper':'black pepper','shredded parmesan cheese':'parmesan cheese','whole milk':'milk','scallion':'scallions','spring onion':'scallions','chicken breast half':'chicken breast','skinless chicken breast':'chicken breast'
};
function priceKey(name){
 const normalized=String(name||'').toLowerCase().trim().replace(/\s+/g,' ');
 return PRICE_ALIASES[normalized]||normalized;
}
// Convert an ingredient requirement into the units of a purchasable grocery product.
// Reject ambiguous conversions rather than assigning a falsely precise price.
const REFERENCE_COUNT_WEIGHTS={
 'garlic':{clove:5,whole:45},'scallions':{whole:15},'chicken wings':{whole:90},
 'salmon':{whole:170},'chicken breast':{whole:170},'beef tenderloin':{whole:200},
 'prosciutto':{slice:14},'lemons':{slice:12},'butter':{stick:113.4}
};
function pricePackage(item){
 const key=priceKey(item.name),row=priceCatalog.get(key);
 if(!row||!(Number(row.price_usd)>0)||!(Number(row.package_quantity)>0))return null;
 const unit=String(row.package_unit||'').toLowerCase(),pack=Number(row.package_quantity);
 const kind=['ml','l','fl oz','cup','pint','qt','gallon'].includes(unit)?'volume':(['oz','lb','g','kg'].includes(unit)?'weight':'count');
 let quantity=null;
 if(kind===item.type){
   if(kind==='count'){
     if(unit==='count' && (!item.unit||item.unit==='whole'))quantity=pack;
     else if(unit===item.unit)quantity=pack;
   }else quantity=pack*(PRICE_UNITS[unit]||1);
 }else if(item.type==='count'&&kind==='weight'){
   const grams=REFERENCE_COUNT_WEIGHTS[key]?.[item.unit||'whole'] || (item.unit==='whole'?WHOLE_WEIGHTS[key]:null);
   if(grams)quantity=pack*(PRICE_UNITS[unit]||1)/grams;
 }else if(item.type==='weight'&&kind==='count'&&unit==='count'&&WHOLE_WEIGHTS[key])quantity=pack*WHOLE_WEIGHTS[key];
 else if(item.type==='weight'&&kind==='volume'&&CUP_WEIGHTS[key])quantity=pack*(PRICE_UNITS[unit]||1)*CUP_WEIGHTS[key]/ML_PER_CUP;
 else if(item.type==='volume'&&kind==='weight'&&LIQUID_DENSITIES[key])quantity=pack*(PRICE_UNITS[unit]||1)/LIQUID_DENSITIES[key];
 if(!(quantity>0))return null;
 return {key,row,quantity};
}
function modeledCost(item){
 const pack=pricePackage(item);
 if(!pack)return null;
 const packages=Math.max(0,item.amount)/pack.quantity;
 const count=pack.row.purchase_mode==='by_weight'?packages:Math.ceil(packages-1e-8);
 return count*Number(pack.row.price_usd);
}
// Comparable, priced-only shopping model. The same product key must be
// measurable in BOTH scenarios; missing items never become $0 purchases.
function pricedComparison(weeks){
 const actual=new Map(),independent=new Map(),issues=new Map();
 const add=(target,item,week)=>{
   const pack=pricePackage(item),key=priceKey(item.name);
   if(!pack){issues.set(`${week}|${item.name}`,{week,name:item.name,reason:'No reliable matching price or compatible unit'});return;}
   // Product identity AND unit: do not merge fundamentally different measures.
   const id=`${week}|${key}|${item.type}|${item.unit||''}`;
   const value=modeledCost(item);
   if(value===null){issues.set(`${week}|${item.name}`,{week,name:item.name,reason:'Quantity cannot be priced'});return;}
   target.set(id,{key,week,item,value,pack});
 };
 for(let w=0;w<weeks;w++){
   for(const item of weekPurchases[w].values())add(actual,item,w+1);
   if(plans[w]?.length){
     const separate=buyForWeek(plans[w],new Map(),w+1,{recordUnknown:false});
     for(const item of separate.purchases.values())add(independent,item,w+1);
   }
 }
 // Compare by product across weeks, but only where each scenario has a
 // compatible conversion; a missing week-level purchase can be a genuine saving.
 const actualByKey=new Map(),baselineByKey=new Map();
 for(const row of actual.values())actualByKey.set(row.key,(actualByKey.get(row.key)||0)+row.value);
 for(const row of independent.values())baselineByKey.set(row.key,(baselineByKey.get(row.key)||0)+row.value);
 const allKeys=new Set([...actualByKey.keys(),...baselineByKey.keys()]);
 const excludedKeys=new Set();
 // If a product has ANY unpriceable required occurrence, omit the entire
 // product from both scenarios rather than biasing the comparison.
 for(const issue of issues.values())excludedKeys.add(priceKey(issue.name));
 const included=[...allKeys].filter(k=>!excludedKeys.has(k));
 const cost=included.reduce((v,k)=>v+(actualByKey.get(k)||0),0);
 const baseline=included.reduce((v,k)=>v+(baselineByKey.get(k)||0),0);
 const review=unknownQuantities.filter(x=>x.week<=weeks).map(x=>({week:x.week,name:x.name,recipe:x.recipe,original:x.original||'',reason:'Original recipe quantity needs review'}));
 // Unknown quantities can invalidate the cost of an otherwise priced product.
 const reviewKeys=new Set(review.map(x=>priceKey(x.name)));
 const finalKeys=included.filter(k=>!reviewKeys.has(k));
 const finalCost=finalKeys.reduce((v,k)=>v+(actualByKey.get(k)||0),0);
 const finalBaseline=finalKeys.reduce((v,k)=>v+(baselineByKey.get(k)||0),0);
 const unpriced=[...issues.values(),...review];
 const verified=finalKeys.filter(k=>[...actual.values(),...independent.values()].some(x=>x.key===k&&!/ILLUSTRATIVE/i.test(x.pack.row.status||''))).length;
 return {cost:finalCost,baseline:finalBaseline,savings:Math.max(0,finalBaseline-finalCost),priced:finalKeys.length,total:new Set([...allKeys,...reviewKeys,...excludedKeys]).size,verified,missing:unpriced,review,complete:unpriced.length===0,unpriced};
}
function purchaseEstimate(){return pricedComparison(activeWeeks());}
function projectedSavings(weeks){
 if(!plans.slice(0,weeks).every(w=>w.length))return null;
 // Build temporary purchases for the preview horizon without modifying
 // the user's visible calendar or account state.
 const original=weekPurchases;
 try{
  let inventory=new Map();const simulated=Array.from({length:4},()=>new Map());
  for(let w=0;w<weeks;w++){
   inventory=usableInventory(inventory,w+1);
   const result=buyForWeek(plans[w],inventory,w+1,{recordUnknown:false});
   simulated[w]=result.purchases;
   for(const [key,item] of result.remaining){const old=inventory.get(key);item.boughtWeek=result.purchases.has(key)?w+1:(old?.boughtWeek||w+1);}
   inventory=result.remaining;
  }
  weekPurchases=simulated;
  const x=pricedComparison(weeks);
  return {weeks,...x};
 }finally{weekPurchases=original;}
}
function renderUpgradeSavings(){
 const host=$('upgrade-savings');if(!host)return;host.replaceChildren();
 const current=activeWeeks();if(current===4||!plans.slice(0,4).every(week=>week.length))return;
 const title=document.createElement('h4');title.textContent='What could longer planning save?';host.append(title);
 const description=document.createElement('p');description.textContent='Modeled savings on reliably priced products only, compared with shopping independently each week.';host.append(description);
 const list=document.createElement('div');list.className='upgrade-savings-grid';
 for(const [tier,weeks] of [['Plus',3],['Premium',4]]){
  if(weeks<=current)continue;const x=projectedSavings(weeks);if(!x)continue;
  const card=document.createElement('div');card.className='upgrade-savings-card';
  const heading=document.createElement('strong');heading.textContent=`${tier} · ${weeks} weeks`;
  const value=document.createElement('span');value.textContent=`$${x.savings.toFixed(2)} potential savings on priced items`;
  const weekly=document.createElement('small');weekly.textContent=`$${(x.savings/weeks).toFixed(2)} per week · ${x.priced} priced product groups`;
  card.append(heading,value,weekly);list.append(card);
 }host.append(list);
 const note=document.createElement('small');note.textContent='These estimates exclude unpriced ingredients and use modeled reference prices, not verified store quotes. Longer planning does not guarantee more savings.';host.append(note);
}
function showUnpricedItems(){
 const x=purchaseEstimate(),dialog=$('unpriced-items-dialog'),list=$('unpriced-items-list');
 if(!dialog||!list)return;
 list.replaceChildren();
 if(!x.unpriced.length){const li=document.createElement('li');li.textContent='All currently encountered ingredients have usable quantities and prices.';list.append(li);}
 for(const item of x.unpriced){
  const li=document.createElement('li');
  const name=document.createElement('strong');name.textContent=`Week ${item.week}: ${item.name}`;
  const detail=document.createElement('small');detail.textContent=`${item.reason}${item.original?' · Original: '+item.original:''}${item.recipe?' · '+item.recipe:''}`;
  li.append(name,detail);list.append(li);
 }
 if(typeof dialog.showModal==='function')dialog.showModal();else dialog.hidden=false;
}
function renderSavings(){
 const x=purchaseEstimate(),fmt=n=>'$'+n.toFixed(2);
 $('estimated-cost').textContent=fmt(x.cost);
 $('estimated-savings').textContent=fmt(x.savings);
 $('weekly-savings').textContent=fmt(x.savings/activeWeeks());
 let history=[];try{history=JSON.parse(localStorage.getItem(HISTORY_KEY)||'[]')}catch{}
 const valid=history.filter(h=>Number.isFinite(Number(h.estimatedSavings))&&h.estimatedSavings!==null);
 $('lifetime-savings').textContent=valid.length?fmt(valid.reduce((sum,h)=>sum+Number(h.estimatedSavings),0)):'$0.00';
 renderUpgradeSavings();
 $('price-coverage').textContent=`Based on ${x.priced} priced product groups out of ${x.total}. ${x.unpriced.length} ingredient entries excluded. These are partial modeled estimates, not the full grocery bill or guaranteed savings.`;
 const button=$('show-unpriced-items');if(button)button.textContent=`View unpriced items (${x.unpriced.length})`;
}
// Conservative week-level usability windows, not food-safety guarantees.
function storageWeeks(name){
 name=String(name).toLowerCase();
 const catalogStorage=priceCatalog.get(name)?.storage;
 if(/frozen|ice cream/.test(name)||catalogStorage==='frozen')return 16;
 if(/raw chicken|chicken|turkey|fish|salmon|shrimp|prawn|seafood|ground beef|ground pork|fresh meat|lettuce|spinach|arugula|berries|strawberr|raspberr|mushroom|fresh herb|cilantro|parsley/.test(name))return 0;
 if(/milk|yogurt|cream|broccoli|tomato|pepper|zucchini|cucumber|asparagus|avocado|banana|bread/.test(name))return 1;
 if(/carrot|potato|onion|garlic|apple|cabbage|cheese|lemon|lime|celery/.test(name))return 2;
 if(catalogStorage==='refrigerated')return 1;
 return 52;
}
function usableInventory(inventory,week){
 const filtered=new Map();
 for(const [key,item] of inventory){if(week-(item.boughtWeek||1)<=storageWeeks(item.name))filtered.set(key,item);}
 return filtered;
}
function recalculatePurchases(){
 unknownQuantities=[];let inventory=new Map();
 for(let w=0;w<4;w++){
  if(!plans[w]?.length){weekPurchases[w]=new Map();weekLeftovers[w]=new Map();continue;}
  inventory=usableInventory(inventory,w+1);
  const result=buyForWeek(plans[w],inventory,w+1,{recordUnknown:w<activeWeeks()});
  weekPurchases[w]=result.purchases;
  inventory=result.remaining;
  // Tag inventory with the earliest usable purchase week (conservative for replenishments).
  for(const [key,item] of inventory){
   const previous=weekLeftovers[w-1]?.get(key);
   item.boughtWeek=weekPurchases[w].has(key)?w+1:(previous?.boughtWeek||w+1);
  }
  weekLeftovers[w]=new Map([...inventory].map(([k,v])=>[k,{...v}]));
 }

}


function requestedCounts(week) {
  return [...document.querySelectorAll(`#week-${week}-counts input`)]
    .map(el => Math.max(1, Math.min(14, Number(el.value) || 1)));
}
function setupCounts(week) {
  const count = Number($(`week-${week}-unique`).value);
  const host = $(`week-${week}-counts`);
  const previous = [...host.querySelectorAll('input')].map(x => x.value);
  host.replaceChildren();
  for (let i=0; i<count; i++) {
    const label = document.createElement('label');
    label.textContent = `Meal ${i+1} — times eaten: `;
    const input = document.createElement('input');
    input.type='number'; input.min='1'; input.max='14'; input.value=previous[i] || '2';
    input.addEventListener('input',updateCoverage);
    label.append(input); host.append(label);
  }
  updateCoverage();
}
function updateCoverage() {
  for(let w=1;w<=4;w++) {
    const count=requestedCounts(w).reduce((a,b)=>a+b,0);
    $(`week-${w}-coverage`).textContent = `${count} of 14 lunch/dinner slots covered; ${Math.max(0,14-count)} gaps${count>14?' (too many servings)':''}`;
  }
}
function scaledRequirements(meal, servings) {
  const factor=servings / meal.servings;
  return getIngredients(meal).filter(x=>!isCookingWater(x.name)).map(x=>{
    const parsed=parseMeasurement(x.name,x.measure,x.packageSize);
    const quantity=parsed ? normalizeShoppingQuantity(x.name,parsed) : null;
    return {name:priceKey(x.name),original:x.original,measure:x.measure,quantity:quantity?{...quantity,amount:quantity.amount*factor}:null};
  });
}
function keyFor(name,quantity) {return `${name}|${quantity.type}|${quantity.unit||''}`;}
function addRequirements(target,meal,servings,week) {
  for(const x of scaledRequirements(meal,servings)) {
    if(!x.quantity) {
      const source=getIngredients(meal).find(y=>y.name===x.name);
      if (week !== -1 && !isDescriptorOnly(x.name) && !unknownQuantities.some(y=>y.week===week && y.name===x.name && y.recipe===meal.strMeal)) {
        unknownQuantities.push({week, name:x.name, recipe:meal.strMeal, original:source?.original||x.name, servings, reviewType:/\bto taste\b|\bas needed\b/i.test(source?.original||'')?'unspecified':'unconverted'});
      }
      continue;
    }
    const key=keyFor(x.name,x.quantity);
    const existing=target.get(key);
    if(existing) existing.amount+=x.quantity.amount;
    else target.set(key,{...x.quantity,name:x.name});
  }
}
function buyForWeek(plan,inventory,week,options={}) {
  const required=new Map();
  for(const x of plan) addRequirements(required,x.meal,x.count,options.recordUnknown===false?-1:week);
  const purchases=new Map(); const remaining=new Map(inventory);
  for(const [key,need] of required) {
    const stock=remaining.get(key)?.amount||0;
    const shortage=Math.max(0,need.amount-stock);
    let purchased=shortage;
    const catalog=PACKAGE_CATALOG[need.name];
    if(shortage>0 && catalog && catalog.type===need.type) {
      const rec=recommendPackages(shortage,catalog);
      if(rec) purchased=rec.total;
    }
    if(purchased>0) purchases.set(key,{...need,amount:purchased});
    const leftover=stock+purchased-need.amount;
    if(leftover>0.00001) remaining.set(key,{...need,amount:leftover});
    else remaining.delete(key);
  }
  return {purchases,remaining};
}
function leftoverScore(meal, count,inventory) {
  let matched=0;
  for(const x of scaledRequirements(meal,count)) {
    if(!x.quantity) continue;
    const available=inventory.get(keyFor(x.name,x.quantity))?.amount||0;
    if(available>0) matched+=Math.min(available,x.quantity.amount)/Math.max(x.quantity.amount,0.0001);
  }
  return matched;
}
function selectWeek(pool,counts,inventory,usedIds=new Set()) {
  const selected=[];
  const used=new Set(usedIds);
  for(const count of counts) {
    const currentFamilies = new Set(selected.map(x => x.meal.mealFamily));
    const available = pool.filter(m => !used.has(String(m.idMeal)));
    // Favor different meal families, falling back only if the pool is narrow.
    const diverse = available.filter(m => m.mealFamily !== 'other' && !currentFamilies.has(m.mealFamily));
    const options = diverse.length ? diverse : available;
    if(!options.length) throw Error('Not enough distinct recipes for your requested plan.');
    const ranked=options.map(meal=>({meal,score:scoreRecipeSuitability(meal)+
      leftoverScore(meal,count,inventory)*7 + Math.random()*4 -
      Math.max(0,meal.ingredients.length-9)*0.5}));
    ranked.sort((a,b)=>b.score-a.score);
    const meal=ranked[0].meal;
    selected.push({meal,count});used.add(String(meal.idMeal));
  }
  return selected;
}
// Suggested calendar only: users can freely choose when to eat each meal.
// A recipe can be scheduled up to its planned number of servings.
function makeSchedule(plan) {
  const slots = Array(14).fill(null);
  let cursor = 0;
  // Spread first cooking events across the week, then fill suggested repeats.
  for (let j = 0; j < plan.length && cursor < 14; j++) {
    slots[cursor] = j;
    cursor += Math.max(1, Math.floor(14 / Math.max(plan.length, 1)));
  }
  const remaining = plan.map((x,j) => x.count - slots.filter(v => v === j).length);
  for (let i = 0; i < 14; i++) {
    if (slots[i] !== null) continue;
    const choices = plan.map((_,j) => j).filter(j => remaining[j] > 0);
    if (!choices.length) break;
    const choice = choices.sort((a,b) => {
      const lastA = slots.lastIndexOf(a, i-1), lastB = slots.lastIndexOf(b, i-1);
      return (lastB >= 0 ? lastB : -100) - (lastA >= 0 ? lastA : -100);
    })[0];
    slots[i] = choice; remaining[choice]--;
  }
  return slots;
}
function assignedCount(week, recipeIndex, schedule = schedules[week], statuses = mealStatuses[week]) {
  return schedule.filter((value, index) => value === recipeIndex && statuses[index] !== 'skipped').length;
}
function saveProgress() {
  try {
    localStorage.setItem(TRACKING_KEY, JSON.stringify({
      plans: plans.map(week => week.map(x => ({id: x.meal.idMeal, count:x.count}))),
      schedules, mealStatuses
    }));
  } catch (error) { console.warn('Could not save meal progress', error); }
}
function swapCalendarSlots(fromWeek,fromIndex,toWeek,toIndex) {
  if(fromWeek===toWeek && fromIndex===toIndex)return;
  if(mealStatuses[fromWeek][fromIndex]==='eaten' || mealStatuses[toWeek][toIndex]==='eaten') {
    setStatus('Uncheck Eaten on both meals before swapping.');return;
  }
  if(fromWeek!==toWeek){
    setStatus('Swap meals within the same week. Cross-week swaps would change the recipes and shopping quantities for both weeks.');return;
  }
  const temp=schedules[fromWeek][fromIndex];
  schedules[fromWeek][fromIndex]=schedules[toWeek][toIndex];
  schedules[toWeek][toIndex]=temp;
  const status=mealStatuses[fromWeek][fromIndex];
  mealStatuses[fromWeek][fromIndex]=mealStatuses[toWeek][toIndex];
  mealStatuses[toWeek][toIndex]=status;
  saveProgress();renderCalendar();setStatus('Meals swapped! Both calendar slots have been updated.');
}
function updateCalendarSlot(week, index, value) {
  if (mealStatuses[week][index] === 'eaten') {
    setStatus('Uncheck Eaten before changing this slot.'); renderCalendar(); return;
  }
  const next = value === '' ? null : Number(value);
  const schedule = [...schedules[week]];
  schedule[index] = next;
  const statuses = [...mealStatuses[week]];
  statuses[index] = 'pending';
  const over = plans[week].some((x,j) =>
    schedule.filter((v,i) => v === j && statuses[i] !== 'skipped').length > x.count);
  if (over) {
    setStatus('All servings of that recipe are already allocated. Skip or move another serving first.');
    renderCalendar(); return;
  }
  schedules[week] = schedule;
  mealStatuses[week] = statuses;
  saveProgress(); renderCalendar();
  setStatus('Calendar updated. The shopping list is based on portions planned for cooking.');
}
function updateMealStatus(week,index, status) {
  if (schedules[week][index] === null) return;
  const previous = mealStatuses[week][index];
  if (previous === status) return;
  if (status !== 'skipped' && previous === 'skipped') {
    const j=schedules[week][index];
    if (assignedCount(week,j) >= plans[week][j].count) {
      setStatus('No available servings remain for this recipe. Move another allocation first.');
      renderCalendar(); return;
    }
  }
  mealStatuses[week][index] = status;
  saveProgress(); renderCalendar();
  setStatus(status === 'skipped' ? 'Meal skipped: its portion is still available to schedule elsewhere.' :
    status === 'eaten' ? 'Meal marked eaten. Remaining portions updated.' : 'Meal returned to pending.');
}
function refreshPlanPurchases() {
  unknownQuantities=[];
  recalculatePurchases();
  saveProgress();renderCalendar();renderShopping();renderTwoWeekInsights();
}
function replacementCandidates(week,recipeIndex) {
  const original=plans[week][recipeIndex];
  if(!original)return [];
  const excluded=[...($('exclude-input')?.value||'').split(','),...(ChefAccounts.current().exclusions||[])]
    .map(x=>normalizeIngredient(x.trim())).filter(Boolean);
  const used=new Set(plans.flat().map(x=>String(x.meal.idMeal)));
  const permitted=meal=>{
    if(!ChefAccounts.allows(meal)||!Number.isInteger(meal.servings)||meal.servings<=0||meal.servings>100)return false;
    const text=[meal.strMeal,...(meal.ingredients||[]),...getIngredients(meal).map(x=>x.name)].join(' ').toLowerCase();
    return !excluded.some(term=>new RegExp('(^|[^a-z])'+escapeRegex(term)+'(?:s|es)?([^a-z]|$)','i').test(text));
  };
  const base=insightCandidatePool.length?insightCandidatePool:recipePool;
  const others=plans.flat().filter(x=>x!==original).map(x=>x.meal);
  const oldNames=ingredientNames(original.meal);
  return base.filter(meal=>!used.has(String(meal.idMeal))&&permitted(meal)).map(meal=>{
    const names=ingredientNames(meal);
    const overlap=[...names].filter(name=>oldNames.has(name)).length;
    const reuse=[...names].filter(name=>others.some(x=>ingredientNames(x).has(name))).length;
    const family=meal.mealFamily===original.meal.mealFamily?3:0;
    const score=scoreRecipeSuitability(meal)+overlap*2+reuse*3+family;
    return {meal,score};
  }).sort((a,b)=>b.score-a.score).slice(0,15);
}
function replacePlannedRecipe(week,recipeIndex,meal) {
  if(plans[week].some((x,j)=>j!==recipeIndex&&String(x.meal.idMeal)===String(meal.idMeal)) ||
     plans.some((weekPlan,w)=>w!==week&&weekPlan.some(x=>String(x.meal.idMeal)===String(meal.idMeal)))) {
    setStatus('That recipe is already in your meal plan.');return;
  }
  if(schedules[week].some((j,i)=>j===recipeIndex&&mealStatuses[week][i]==='eaten')) {
    setStatus('This recipe has already been marked eaten. Uncheck Eaten on its servings before replacing it.');return;
  }
  plans[week][recipeIndex]={...plans[week][recipeIndex],meal};
  refreshPlanPurchases();
  setStatus(`Replaced with ${meal.strMeal}. Your calendar, grocery lists and insights have been updated.`);
}
function openSwapPicker(week,index) {
  const existing=document.getElementById('swap-dialog');if(existing)existing.remove();
  const overlay=document.createElement('div');overlay.id='swap-dialog';overlay.className='swap-overlay';
  const panel=document.createElement('div');panel.className='swap-dialog';panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','Change scheduled meal');
  const title=document.createElement('h3');title.textContent='Change meal';
  const description=document.createElement('p');description.textContent=`${DAYS[Math.floor(index/2)]} ${SLOT_NAMES[index%2]} · Week ${week+1}`;
  const mode=document.createElement('div');mode.className='swap-mode';
  const rearrange=document.createElement('button');rearrange.type='button';rearrange.textContent='Swap calendar days';
  const discover=document.createElement('button');discover.type='button';discover.textContent='Find a similar recipe';
  mode.append(rearrange,discover);
  const label=document.createElement('label');label.textContent='Swap with';
  const picker=document.createElement('select');picker.setAttribute('aria-label','Choose meal');label.append(picker);
  const note=document.createElement('p');note.className='input-note';
  const actions=document.createElement('div');actions.className='swap-actions';
  const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancel';cancel.addEventListener('click',()=>overlay.remove());
  const confirm=document.createElement('button');confirm.type='button';confirm.className='swap-confirm';
  let currentMode='calendar',candidates=[];
  function setMode(next){
    currentMode=next;picker.replaceChildren();
    rearrange.classList.toggle('is-selected',next==='calendar');discover.classList.toggle('is-selected',next==='similar');
    if(next==='calendar'){
      label.firstChild.textContent='Swap with';
      for(let i=0;i<14;i++) {if(i===index)continue;const option=document.createElement('option');option.value=String(i);const chosen=schedules[week][i];option.textContent=`${DAYS[Math.floor(i/2)]} ${SLOT_NAMES[i%2]} — ${chosen===null?'Open slot':plans[week][chosen].meal.strMeal}`;picker.append(option)}
      note.textContent='Exchange two calendar slots without changing your grocery list.';
      confirm.textContent='Confirm swap';
    }else{
      label.firstChild.textContent='Suggested replacements';
      const chosen=schedules[week][index];
      candidates=chosen===null?[]:replacementCandidates(week,chosen);
      for(let i=0;i<candidates.length;i++){
        const opt=document.createElement('option');opt.value=String(i);opt.textContent=`${mealIcon(candidates[i].meal)} ${candidates[i].meal.strMeal}`;picker.append(opt);
      }
      note.textContent=candidates.length?'Suggestions favor ingredient overlap, reuse and familiar recipes. Replacing a recipe updates every serving of that recipe in this week and recalculates shopping.':'No suitable replacements available. Try generating a plan with fewer exclusions.';
      confirm.textContent='Replace recipe';
    }
    confirm.disabled=!picker.options.length;
  }
  rearrange.addEventListener('click',()=>setMode('calendar'));
  discover.addEventListener('click',()=>setMode('similar'));
  confirm.addEventListener('click',()=>{
    if(!picker.options.length)return;
    if(currentMode==='calendar') {overlay.remove();swapCalendarSlots(week,index,week,Number(picker.value));return;}
    const chosen=schedules[week][index];const candidate=candidates[Number(picker.value)];
    if(chosen===null||!candidate)return;
    overlay.remove();replacePlannedRecipe(week,chosen,candidate.meal);
  });
  actions.append(cancel,confirm);panel.append(title,description,mode,label,note,actions);overlay.append(panel);
  overlay.addEventListener('click',e=>{if(e.target===overlay)overlay.remove()});
  overlay.addEventListener('keydown',e=>{if(e.key==='Escape')overlay.remove()});
  document.body.append(overlay);setMode('calendar');rearrange.focus();
}
// Lightweight meal illustrations; no external image service or tracking.
function mealIcon(meal) {
  const title=String(meal?.strMeal||'').toLowerCase();
  const family=String(meal?.mealFamily||meal?.strCategory||'').toLowerCase();
  const rules=[[/pizza/,'🍕'],[/taco|quesadilla|burrito|enchilada|fajita/,'🌮'],[/burger|sandwich|wrap/,'🥪'],[/spaghetti|pasta|macaroni|lasagna|noodle|ramen/,'🍝'],[/soup|stew|chowder|chili|gumbo/,'🥣'],[/salad/,'🥗'],[/rice|risotto/,'🍚'],[/salmon|fish|shrimp|seafood/,'🐟'],[/chicken|turkey/,'🍗'],[/beef|steak|meatball|meatloaf/,'🥩'],[/pork|bacon|sausage/,'🥓'],[/potato/,'🥔'],[/vegetable|veggie|tofu/,'🥦'],[/egg|omelet/,'🍳']];
  return rules.find(([re])=>re.test(title))?.[1]||rules.find(([re])=>re.test(family))?.[1]||'🍽️';
}
let draggingMeal=null;
function renderCalendar() {
  const host=$('two-week-calendar');
  const active=Number(host.dataset.activeWeek||'1')<=activeWeeks()?host.dataset.activeWeek||'1':'1';
  host.replaceChildren();host.dataset.activeWeek=active;
  for(let w=0;w<activeWeeks();w++) {
    const section=document.createElement('section');section.className='calendar-week';
    const eaten=mealStatuses[w].filter((x,i)=>x==='eaten'&&schedules[w][i]!==null).length;
    const total=plans[w].reduce((n,x)=>n+x.count,0);
    const summary=document.createElement('div');summary.className='calendar-summary';
    summary.textContent=`${eaten} of ${total} meals eaten · Drag meals to rearrange`;
    section.append(summary);
    const grid=document.createElement('div');grid.className='week-calendar-grid';
    DAYS.forEach((day,d)=>{
      const cell=document.createElement('article');cell.className='day-card';
      const label=document.createElement('h3');label.textContent=day;cell.append(label);
      for(let mealType=0;mealType<2;mealType++) {
        const i=d*2+mealType,chosen=schedules[w][i],status=mealStatuses[w][i];
        const slot=document.createElement('div');slot.className='meal-slot'+(chosen===null?' is-open':'')+(status==='eaten'?' is-eaten':'')+(status==='skipped'?' is-skipped':'');
        slot.dataset.week=w;slot.dataset.slot=i;
        const name=document.createElement('span');name.className='slot-label';name.textContent=SLOT_NAMES[mealType];slot.append(name);
        const hero=document.createElement('div');hero.className='meal-hero';
        const icon=document.createElement('span');icon.className='meal-icon';icon.textContent=chosen===null?'➕':mealIcon(plans[w][chosen].meal);icon.setAttribute('aria-hidden','true');
        const mealName=document.createElement('div');mealName.className='slot-meal-name';mealName.textContent=chosen===null?'Open slot':plans[w][chosen].meal.strMeal;
        hero.append(icon,mealName);slot.append(hero);
        if(chosen!==null && status!=='eaten') {
          slot.draggable=true;slot.setAttribute('aria-label',`${day} ${SLOT_NAMES[mealType]}, ${mealName.textContent}. Drag to swap.`);
          slot.addEventListener('dragstart',e=>{draggingMeal={week:w,index:i};e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',`${w}:${i}`);slot.classList.add('is-dragging');});
          slot.addEventListener('dragend',()=>{draggingMeal=null;document.querySelectorAll('.drop-target,.is-dragging').forEach(el=>el.classList.remove('drop-target','is-dragging'));});
        }
        slot.addEventListener('dragover',e=>{if(draggingMeal&&draggingMeal.week===w&&draggingMeal.index!==i&&status!=='eaten'){e.preventDefault();e.dataTransfer.dropEffect='move';slot.classList.add('drop-target');}});
        slot.addEventListener('dragleave',()=>slot.classList.remove('drop-target'));
        slot.addEventListener('drop',e=>{e.preventDefault();slot.classList.remove('drop-target');const from=draggingMeal;draggingMeal=null;if(from&&from.week===w&&from.index!==i)swapCalendarSlots(from.week,from.index,w,i);});
        if(chosen!==null){const fav=document.createElement('button');fav.type='button';fav.className='favorite-button';fav.textContent=ChefAccounts.favorites().includes(String(plans[w][chosen].meal.idMeal))?'★ Saved':'☆ Favorite';fav.addEventListener('click',()=>{const result=ChefAccounts.toggleFavorite(plans[w][chosen].meal);if(result.limitReached)ChefAccounts.showFavoriteLimit(plans[w][chosen].meal);else setStatus(result.message);ChefAccounts.refresh();renderCalendar()});slot.append(fav)}
        const swap=document.createElement('button');swap.type='button';swap.className='swap-button';swap.textContent='⇄ Swap';swap.addEventListener('click',()=>openSwapPicker(w,i));slot.append(swap);
        if(chosen!==null) {
          const details=document.createElement('details');details.className='meal-more';
          const toggle=document.createElement('summary');toggle.textContent='More';details.append(toggle);
          const controls=document.createElement('div');controls.className='slot-actions';
          const check=document.createElement('label');check.className='eaten-check';
          const box=document.createElement('input');box.type='checkbox';box.checked=status==='eaten';box.addEventListener('change',()=>updateMealStatus(w,i,box.checked?'eaten':'pending'));
          check.append(box,document.createTextNode(' Eaten'));controls.append(check);
          const skip=document.createElement('button');skip.type='button';skip.className='skip-button';skip.textContent=status==='skipped'?'Undo skip':'Skip';skip.addEventListener('click',()=>updateMealStatus(w,i,status==='skipped'?'pending':'skipped'));controls.append(skip);
          const link=document.createElement('a');link.href=plans[w][chosen].meal.url;link.target='_blank';link.rel='noopener noreferrer';link.textContent='View recipe ↗';link.className='recipe-link';controls.append(link);
          details.append(controls);slot.append(details);
        }
        cell.append(slot);
      }
      grid.append(cell);
    });
    section.append(grid);
    const details=document.createElement('details');details.className='portion-details';
    const detailsTitle=document.createElement('summary');detailsTitle.textContent='Remaining servings by recipe';details.append(detailsTitle);
    const list=document.createElement('ul');list.className='remaining-servings';
    plans[w].forEach((x,j)=>{const left=x.count-schedules[w].filter((v,i)=>v===j&&mealStatuses[w][i]==='eaten').length;const li=document.createElement('li');li.textContent=`${x.meal.strMeal}: ${left} remaining`;list.append(li);});
    details.append(list);section.append(details);host.append(section);
  }
}
function renderTwoWeekInsights(){
  if($('estimated-cost'))renderSavings();
  const panel=$('plan-analysis'); if(!panel)return;
  const entries=plans.flat().map(x=>x.meal);
  // Visibility is controlled by the tab UI, never by analysis rendering.
  panel.hidden = document.querySelector('[data-tab="insights"]')?.classList.contains("is-active") !== true;
  const counts=new Map();
  entries.forEach(meal=>ingredientNames(meal).forEach(name=>{
    if(!isCookingWater(name)) counts.set(name,(counts.get(name)||0)+1);
  }));
  const reused=[...counts].filter(([_,n])=>n>=2).sort((a,b)=>b[1]-a[1]);
  $('reuse-percentage').textContent=counts.size?`${Math.round(100*reused.length/counts.size)}%`:'—';
  $('unique-ingredients').textContent=counts.size||'—';
  $('reused-ingredients').textContent=reused.length;
  // Only cataloged, measured packages are included in this estimate.
  let ratios=[];
  for(const item of weekLeftovers[activeWeeks()-1].values()){
    const catalog=PACKAGE_CATALOG[item.name];
    if(!catalog || catalog.type!==item.type)continue;
    const bought=weekPurchases.slice(0,activeWeeks()).flatMap(m=>[...m.values()])
      .filter(x=>x.name===item.name && x.type===item.type)
      .reduce((s,x)=>s+x.amount,0);
    if(bought>0)ratios.push(item.amount/bought);
  }
  $('package-leftovers').textContent=ratios.length?`${Math.round(100*ratios.reduce((a,b)=>a+b,0)/ratios.length)}%`:'N/A';
  $('optimized-count').textContent=entries.length?`${counts.size} ingredients`:'Generate a plan first';
  const target=$('reuse-details'); if(target){target.replaceChildren();
    const h=document.createElement('h3');h.textContent='Ingredients used in multiple recipes';target.append(h);
    const p=document.createElement('p');p.textContent=reused.length?reused.map(([name,n])=>`${name} (${n} recipes)`).join(' · '):'No reused ingredients yet.';target.append(p);
  }
  // Fair comparison: sample the same number of distinct recipes from the SAME
  // eligible candidate pool; report observed unique-ingredient counts only.
  if(!entries.length || insightCandidatePool.length<entries.length){
    $('random-count').textContent='Not available';
    $('comparison-summary').textContent=entries.length?'Comparison unavailable until the eligible recipe pool loads.':'Generate a plan to compare against random recipe selections.';
    return;
  }
  const samples=200;let sum=0;
  for(let i=0;i<samples;i++){
    const sampled=shuffle([...insightCandidatePool]).slice(0,entries.length);
    const unique=new Set();
    sampled.forEach(meal=>ingredientNames(meal).forEach(name=>{if(!isCookingWater(name))unique.add(name)}));
    sum+=unique.size;
  }
  const avg=sum/samples; const diff=avg-counts.size;
  $('random-count').textContent=`${avg.toFixed(1)} ingredients`;
  $('comparison-summary').textContent=`Your plan uses ${Math.abs(diff).toFixed(1)} ${diff>=0?'fewer':'more'} distinct ingredients than the average of ${samples} random selections from the same eligible recipe pool. This compares ingredient variety, not measured food waste or total grocery cost.`;
}

function renderShopping() {
  const host=$('grocery-list');host.replaceChildren();
  for(let w=0;w<activeWeeks();w++) {
    const li=document.createElement('li');const heading=document.createElement('strong');heading.textContent=`Week ${w+1} purchases`;li.append(heading);
    const ul=document.createElement('ul');
    for(const item of [...weekPurchases[w].values()].sort((a,b)=>a.name.localeCompare(b.name))) {
      const line=document.createElement('li');const key=`measured:${w}:${keyFor(item.name,item)}`;const check=shoppingCheckbox(key,`Purchased ${item.name}`);const label=document.createElement('span');label.textContent=`${item.name}: ${formatQuantity(item)}`;line.className='shopping-entry';line.classList.toggle('is-purchased',check.checked);line.append(check,label);ul.append(line);
    }
    if(!ul.children.length){const line=document.createElement('li');line.textContent='No measured purchases needed';ul.append(line);}
    li.append(ul);host.append(li);
  }
  const panel=$('unspecified-quantities');
  if(panel){
    panel.replaceChildren();
    const heading=document.createElement('h3');heading.textContent=`Ingredients needing review (${unknownQuantities.length})`;panel.append(heading);
    const description=document.createElement('p');description.textContent='These ingredients have missing or non-convertible quantities. The original recipe wording is preserved for shopping; review before ordering. Savings estimates may be incomplete.';panel.append(description);
    if(!unknownQuantities.length){const empty=document.createElement('p');empty.textContent='All ingredient quantities were recognized.';panel.append(empty);}
    for(let week=1;week<=activeWeeks();week++){
      const items=unknownQuantities.filter(x=>x.week===week);
      if(!items.length)continue;
      const details=document.createElement('details');details.open=true;
      const summary=document.createElement('summary');summary.textContent=`Week ${week} · ${items.length} ingredient entries`;details.append(summary);
      const list=document.createElement('ul');list.className='unknown-list';
      for(const item of items){
        const li=document.createElement('li');
        const check=shoppingCheckbox(`unknown:${week}:${item.name}:${item.recipe}`,`Purchased ${item.name} for ${item.recipe}`);li.classList.toggle('is-purchased',check.checked);
        const content=document.createElement('span');
        const strong=document.createElement('strong');strong.textContent=`${item.name} — ${item.reviewType==='unspecified'?'Quantity not specified':'Original measurement needs review'}`;
        const recipe=document.createElement('small');recipe.textContent=`${item.recipe} · ${item.servings} planned serving(s) · Original: ${item.original}`;
        content.append(strong,recipe);li.append(check,content);list.append(li);
      }
      details.append(list);panel.append(details);
    }
  }
}
async function generateTwoWeeks(random=false) {
 if(isGenerating)return;
 const n=activeWeeks();const counts=Array.from({length:4},(_,i)=>requestedCounts(i+1));
 if(counts.some(c=>c.reduce((a,b)=>a+b,0)>14)){setStatus('Each week can cover at most 14 lunch/dinner slots.');return;}
 const requested=random?[]:$('ingredient-input').value.split(',').map(normalizeIngredient).filter(Boolean);
 if(ChefAccounts.current().id!=='guest')ChefAccounts.save({preferredIngredients:$('ingredient-input').value,exclusions:$('exclude-input').value.split(',').map(x=>x.trim()).filter(Boolean)});
 if(!random&&!requested.length){setStatus('Enter preferred ingredients or choose Random Plan.');return;}
 isGenerating=true;$('find-recipes').disabled=true;$('random-week').disabled=true;
 setStatus(`Generating four coordinated weeks; showing your ${n}-week plan...`);
 try {
  const pool=await buildRecipePool(requested,Math.max(120,counts.flat().length*6));recipePool=pool;
  const excluded=[...$('exclude-input').value.split(','),...(ChefAccounts.current().exclusions||[])].map(x=>x.trim().toLowerCase()).filter(Boolean);
  const aliases=excluded.flatMap(x=>[x,normalizeIngredient(x)]).filter(Boolean);
  const isExcluded=meal=>{const text=[meal.strMeal,...(meal.ingredients||[]),...getIngredients(meal).map(x=>x.name)].join(' ').toLowerCase();return aliases.some(term=>new RegExp(`(^|[^a-z])${escapeRegex(term)}(?:s|es)?([^a-z]|$)`,'i').test(text));};
  const valid=pool.filter(m=>ChefAccounts.allows(m)&&Number.isInteger(m.servings)&&m.servings>0&&m.servings<=100&&!isExcluded(m));
  if(valid.length<counts.flat().length)throw Error('Not enough matching recipes after exclusions. Try fewer restrictions or different preferred ingredients.');
  preferredIngredients=requested;insightCandidatePool=valid;plans=[[],[],[],[]];
  const used=new Set();let inventory=new Map();
  for(let w=0;w<4;w++){
    inventory=usableInventory(inventory,w+1);
    plans[w]=selectWeek(valid,counts[w],inventory,used);
    plans[w].forEach(x=>used.add(String(x.meal.idMeal)));
    const result=buyForWeek(plans[w],inventory,w+1,{recordUnknown:false});
    inventory=result.remaining;
    for(const [key,item] of inventory){const prev=weekLeftovers[w-1]?.get(key);item.boughtWeek=result.purchases.has(key)?w+1:(prev?.boughtWeek||w+1);}
    weekLeftovers[w]=new Map([...inventory].map(([k,v])=>[k,{...v}]));
  }
  recalculatePurchases();schedules=plans.map(makeSchedule);mealStatuses=Array.from({length:4},()=>Array(14).fill('pending'));
  shoppingChecks={};localStorage.removeItem(SHOPPING_KEY);
  saveProgress();renderCalendar();renderShopping();renderTwoWeekInsights();
  setStatus(`${n} weeks ready! Prices and savings are estimates, not verified spending.`);
 }catch(error){console.error(error);setStatus(error.message||'Unable to generate plan.');}
 finally{isGenerating=false;$('find-recipes').disabled=false;$('random-week').disabled=false;}
}
function archiveCurrentPlan() {
  if (ChefAccounts.current().id === 'guest' || !plans.some(week=>week.length)) return false;
  try {
    const history=JSON.parse(localStorage.getItem(HISTORY_KEY)||'[]');
    history.unshift({estimatedSavings:purchaseEstimate().savings,savedAt:new Date().toISOString(), plans:plans.slice(0,activeWeeks()).map(week=>week.map(x=>({id:x.meal.idMeal,count:x.count}))), schedules:schedules.slice(0,activeWeeks()).map(a=>[...a]), mealStatuses:mealStatuses.slice(0,activeWeeks()).map(a=>[...a])});
    localStorage.setItem(HISTORY_KEY,JSON.stringify(history.slice(0,20)));
    return true;
  } catch(error) {console.warn('Could not archive plan',error);return false;}
}
function renderPlanHistory() {
  const host=$('plan-history');if(!host)return;
  host.replaceChildren();
  if(ChefAccounts.current().id==='guest'){host.textContent='Create a profile to save completed plans.';return;}
  let history=[];try{history=JSON.parse(localStorage.getItem(HISTORY_KEY)||'[]')}catch{}
  if(!history.length){host.textContent='No completed plans saved yet.';return;}
  history.forEach((entry,i)=>{
    const details=document.createElement('details');
    const summary=document.createElement('summary');summary.textContent=`Completed plan ${i+1} · ${new Date(entry.savedAt).toLocaleDateString()}`;details.append(summary);
    (entry.plans||[]).forEach((week,w)=>{
      const title=document.createElement('strong');title.textContent=`Week ${w+1}`;details.append(title);
      const ul=document.createElement('ul');week.forEach(x=>{const li=document.createElement('li');const recipe=window.ChefRecipeLookup?.get(String(x.id));li.textContent=`${recipe?.title||'Recipe '+x.id} · ${x.count} serving(s)`;ul.append(li)});details.append(ul);
    });host.append(details);
  });
}
function clearCalendar() {
  if(isGenerating)return;
  if(!plans.some(week=>week.length)){setStatus('Your calendar is already empty.');return;}
  if(!confirm('Clear your calendar? The current plan will be saved to this profile’s completed plans.'))return;
  const saved=archiveCurrentPlan();
  resetTwoWeeks();renderPlanHistory();
  setStatus(saved?'Calendar cleared. Your previous meals are saved in Account → Completed plans.':'Calendar cleared. Guest plans are not saved.');
}
function resetTwoWeeks() {
  if(isGenerating)return;
  insightCandidatePool=[];plans=[[],[],[],[]];schedules=[[],[],[],[]];mealStatuses=Array.from({length:4},()=>Array(14).fill("pending"));
  try { localStorage.removeItem(TRACKING_KEY);localStorage.removeItem(SHOPPING_KEY); } catch {} shoppingChecks={};
  weekPurchases=Array.from({length:4},()=>new Map());weekLeftovers=Array.from({length:4},()=>new Map());
  $('ingredient-input').value='';$('exclude-input').value=(ChefAccounts.current().exclusions||[]).join(', ');$('two-week-calendar').replaceChildren();$('grocery-list').replaceChildren();
  renderTwoWeekInsights();setStatus('Choose ingredients and generate your meal plan.');
}
for(let w=1;w<=4;w++){$(`week-${w}-unique`).addEventListener('change',()=>setupCounts(w));setupCounts(w);}
$('find-recipes').addEventListener('click',()=>generateTwoWeeks(false));
$('random-week').addEventListener('click',()=>generateTwoWeeks(true));
$('reset-button').addEventListener('click',resetTwoWeeks);
$('clear-calendar').addEventListener('click',clearCalendar);

// Restore a previously generated plan when the page reloads.
window.ChefRestoringPlan=true;
(async function restoreMealProgress() {
  try {
    const saved=JSON.parse(localStorage.getItem(TRACKING_KEY)||'null');
    if(ChefAccounts.current().id==='guest'){localStorage.removeItem(TRACKING_KEY);localStorage.removeItem(SHOPPING_KEY);shoppingChecks={};return;}
    if(!saved || !Array.isArray(saved.plans) || !Array.isArray(saved.schedules))return;
    const pool=await loadRecipeDatabase();
    const byId=new Map(pool.map(m=>[String(m.id),{...m,idMeal:m.id,strMeal:m.title,strCategory:m.category}]));
    const restored=saved.plans.map(week=>week.map(x=>({meal:byId.get(String(x.id)),count:x.count})));
    if(restored.length<2 || restored.length>4 || restored.some(week=>week.some(x=>!x.meal)))return;
    plans=restored;
    // Each account restores only its own saved plan and preferences.
    schedules=saved.schedules.map(a=>a.slice(0,14));
    mealStatuses=(saved.mealStatuses||[]).map(a=>a.slice(0,14));
    if(mealStatuses.length!==saved.plans.length || mealStatuses.some(a=>a.length!==14))mealStatuses=Array.from({length:saved.plans.length},()=>Array(14).fill('pending'));
    while(plans.length<4){plans.push([]);schedules.push([]);mealStatuses.push(Array(14).fill('pending'));}
    unknownQuantities=[];
    recalculatePurchases();
    insightCandidatePool=pool.filter(recipeEligible).map(m=>({...m,idMeal:m.id,strMeal:m.title,strCategory:m.category}));
    renderCalendar();renderShopping();renderTwoWeekInsights();
    setStatus('Your saved meal schedule and eaten/skipped progress were restored.');
  } catch(error) { console.warn('Unable to restore saved meal plan',error); }
  finally {window.ChefRestoringPlan=false;}
})();

ChefAccounts.init();
configureHorizon();
$('account-tier').addEventListener('change',()=>{configureHorizon();recalculatePurchases();renderCalendar();renderShopping();renderTwoWeekInsights();});
$('print-groceries').addEventListener('click',()=>window.print());

// Export exactly the purchases shown in the current account's visible weeks.
function groceryExportRows() {
  const rows=[];
  for(let w=0;w<activeWeeks();w++) {
    const purchases=weekPurchases[w] || new Map();
    for(const item of [...purchases.values()].sort((a,b)=>a.name.localeCompare(b.name))) {
      const key=`measured:${w}:${keyFor(item.name,item)}`;
      rows.push({week:w+1,ingredient:item.name,quantity:formatQuantity(item),recipe:'',status:shoppingChecks[key]?'Purchased':'To buy',note:''});
    }
    for(const item of unknownQuantities.filter(x=>x.week===w+1)) {
      const key=`unknown:${w+1}:${item.name}:${item.recipe}`;
      rows.push({week:w+1,ingredient:item.name,quantity:item.reviewType==='unspecified'?'Unspecified':item.original,recipe:item.recipe,status:shoppingChecks[key]?'Purchased':'To buy',note:`Review original recipe: ${item.original}`});
    }
  }
  return rows;
}
function csvCell(value){return '"'+String(value??'').replace(/"/g,'""')+'"';}
function downloadGroceryCsv(){
  const rows=groceryExportRows();
  if(!rows.length){$('grocery-export-status').textContent='Generate a meal plan before exporting.';return;}
  const columns=['Week','Ingredient','Quantity','Recipe','Status','Notes'];
  const csv=[columns.map(csvCell).join(','),...rows.map(r=>[r.week,r.ingredient,r.quantity,r.recipe,r.status,r.note].map(csvCell).join(','))].join('\r\n');
  const blob=new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8;'});
  const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download='yes-chef-grocery-list.csv';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  $('grocery-export-status').textContent=`Downloaded ${rows.length} grocery entries.`;
}
async function copyGroceryList(){
  const rows=groceryExportRows();
  if(!rows.length){$('grocery-export-status').textContent='Generate a meal plan before copying.';return;}
  const text=['Yes Chef! shopping list',...Array.from({length:activeWeeks()},(_,i)=>{
    const items=rows.filter(r=>r.week===i+1);
    return `\nWeek ${i+1}\n`+(items.length?items.map(r=>`- ${r.ingredient} — ${r.quantity}${r.recipe?' (for '+r.recipe+')':''}${r.status==='Purchased'?' [purchased]':''}`).join('\n'):'No purchases needed');
  }),'\nCheck original recipes for unspecified quantities. Review before placing an order.'].join('\n');
  try {await navigator.clipboard.writeText(text);$('grocery-export-status').textContent='Shopping list copied. Paste it into your preferred shopping tool.';}
  catch(e){const field=document.createElement('textarea');field.value=text;document.body.append(field);field.select();const ok=document.execCommand('copy');field.remove();$('grocery-export-status').textContent=ok?'Shopping list copied.':'Clipboard unavailable. Use Download CSV instead.';}
}
// Agent handoff: clipboard plus official assistant website; no automatic ordering.
const CHEF_AGENT_DESTINATIONS = [
  {name:'ChatGPT',url:'https://chatgpt.com/'},
  {name:'Claude',url:'https://claude.ai/'},
  {name:'Gemini',url:'https://gemini.google.com/'},
  {name:'Microsoft Copilot',url:'https://copilot.microsoft.com/'}
];
function buildAgentShoppingPrompt() {
  const rows=groceryExportRows().filter(row=>row.status!=='Purchased');
  if(!rows.length)return null;
  const account=typeof ChefAccounts!=='undefined'?ChefAccounts.current():null;
  const restrictions=account?.diet&&account.diet!=='none'?account.diet:'None specified';
  const exclusions=(account?.exclusions||[]).join(', ')||'None specified';
  const parts=[
    'YES CHEF! — SHOPPING ASSISTANT HANDOFF',
    '',
    'I am providing an already optimized grocery list generated by Yes Chef!. Please find the listed ingredients in the specified quantities at my preferred grocery retailer.',
    'Do not change quantities, add ingredients, or make substitutions without my approval. Match requested package sizes whenever possible. If an exact product is unavailable, suggest the closest alternative and explain the difference in price or quantity.',
    'If you have access to a supported shopping service, prepare a cart for my review. Do not place an order or complete checkout without my explicit approval.',
    'If you cannot access retailer products or create a cart, explain the limitation and help me prepare a retailer-ready shopping list instead.',
    '',
    `Dietary preference: ${restrictions}`,
    `Ingredients to avoid: ${exclusions}`,
    'Check product labels and the original recipes for dietary restrictions and allergens; ingredient filtering cannot guarantee safety.',
    'Only the following unchecked/unpurchased items are included. Items already marked purchased are intentionally omitted.'
  ];
  for(let week=1;week<=activeWeeks();week++){
    const items=rows.filter(row=>row.week===week);
    parts.push('',`WEEK ${week}`);
    parts.push(...(items.length?items.map(row=>`- ${row.ingredient} | Quantity: ${row.quantity}${row.recipe?` | Recipe: ${row.recipe}`:''}${row.note?` | NOTE: ${row.note}`:''}`):['No purchases required.']));
  }
  parts.push('','Ask me which retailer and pickup location to use if not provided. Please show the proposed products, package sizes, prices, and any substitutions before asking me to approve the cart.');
  return parts.join('\n');
}
async function copyAgentPrompt(text){
  try{await navigator.clipboard.writeText(text);return true;}
  catch(error){
    const field=document.createElement('textarea');field.value=text;field.style.position='fixed';field.style.opacity='0';document.body.append(field);field.select();
    let ok=false;try{ok=document.execCommand('copy');}catch(e){}field.remove();return ok;
  }
}
function showAgentDialog(){
  const prompt=buildAgentShoppingPrompt();
  const status=$('grocery-export-status');
  if(!prompt){status.textContent='No unpurchased grocery items to send. Generate a plan or review your checklist.';return;}
  document.querySelector('.agent-handoff-backdrop')?.remove();
  const backdrop=document.createElement('div');backdrop.className='chef-modal-backdrop agent-handoff-backdrop';
  const dialog=document.createElement('section');dialog.className='chef-modal agent-handoff-modal';dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');dialog.setAttribute('aria-label','Send grocery list to an AI assistant');
  const heading=document.createElement('div');heading.className='chef-modal-heading';
  const title=document.createElement('h2');title.textContent='Send to My Agent';
  const close=document.createElement('button');close.type='button';close.textContent='Close';
  const dismiss=()=>backdrop.remove();close.addEventListener('click',dismiss);heading.append(title,close);
  const intro=document.createElement('p');intro.textContent='Choose an assistant. Yes Chef! will copy the shopping instructions and your unpurchased grocery items, then open the assistant in a new tab. Paste the copied text into its chat (Ctrl+V or Cmd+V).';
  const grid=document.createElement('div');grid.className='agent-handoff-grid';
  const feedback=document.createElement('p');feedback.setAttribute('role','status');feedback.className='export-status';
  for(const agent of CHEF_AGENT_DESTINATIONS){
    const button=document.createElement('button');button.type='button';button.className='agent-destination';button.textContent=agent.name;
    button.addEventListener('click',async()=>{
      // Open synchronously from the click so browsers do not block the new tab.
      const tab=window.open(agent.url,'_blank','noopener,noreferrer');
      const copied=await copyAgentPrompt(prompt);
      feedback.textContent=copied?`${agent.name} opened. Shopping instructions copied — paste them into the new chat.`:`${agent.name} opened, but copying was blocked. Select and copy the text below manually.`;
      status.textContent=feedback.textContent;
      if(!tab)feedback.textContent+=' If the tab was blocked, allow popups or open the assistant directly.';
    });
    grid.append(button);
  }
  const manual=document.createElement('details');const summary=document.createElement('summary');summary.textContent='View or manually copy the shopping request';const textarea=document.createElement('textarea');textarea.value=prompt;textarea.readOnly=true;textarea.rows=9;textarea.setAttribute('aria-label','Shopping agent instructions');manual.append(summary,textarea);
  dialog.append(heading,intro,grid,feedback,manual);backdrop.append(dialog);backdrop.addEventListener('click',e=>{if(e.target===backdrop)dismiss()});document.body.append(backdrop);close.focus();
}
$('send-to-agent').addEventListener('click',showAgentDialog);

$('download-groceries').addEventListener('click',downloadGroceryCsv);
$('copy-groceries').addEventListener('click',copyGroceryList);

loadRecipeDatabase().then(data=>{window.ChefRecipeLookup=new Map(data.map(m=>[String(m.id),m]));ChefAccounts.refresh();renderPlanHistory()}).catch(()=>{renderPlanHistory()});

// Pricing audit details are accessible without cluttering the dashboard.
document.getElementById("show-unpriced-items")?.addEventListener("click",showUnpricedItems);
