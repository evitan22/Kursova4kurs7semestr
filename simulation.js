// simulation.js — Імітаційна модель обробки HTTP-запитів у вебзастосунку

// 1. Генератори дискретних випадкових величин
function samplePoisson(lambda) {
  const limit = Math.exp(-lambda);
  let k = 0;
  let p = 1.0;
  do {
    k++;
    p *= Math.random();
  } while (p > limit);
  return k - 1;
}

function sampleBinomial(n, p) {
  let successes = 0;
  for (let i = 0; i < n; i++) {
    if (Math.random() < p) successes++;
  }
  return successes;
}

function sampleGeometric(p, maxRetries = Infinity) {
  let attempts = 0;
  while (attempts < maxRetries) {
    attempts++;
    if (Math.random() < p) {
      return { attempts, success: true };
    }
  }
  return { attempts, success: false };
}

// 2. Функції теоретичних ймовірностей (PMF) для верифікації
function factorial(n) {
  let res = 1;
  for (let i = 2; i <= n; i++) res *= i;
  return res;
}

function combinations(n, k) {
  return factorial(n) / (factorial(k) * factorial(n - k));
}

const poissonPMF = (lambda) => (k) =>
  (Math.pow(lambda, k) * Math.exp(-lambda)) / factorial(k);

const binomialPMF = (n, p) => (k) =>
  combinations(n, k) * Math.pow(p, k) * Math.pow(1 - p, n - k);

const geometricPMF = (p) => (k) =>
  Math.pow(1 - p, k - 1) * p;

// 3. Допоміжна функція: критичне значення хі-квадрат для alpha = 0.05 (апроксимація Вілсона — Гільферті)
function chiSquareCritical005(df) {
  if (df <= 0) return 0;
  const z = 1.6448536;
  const term = 1 - 2 / (9 * df) + z * Math.sqrt(2 / (9 * df));
  return Number((df * Math.pow(term, 3)).toFixed(3));
}

// 4. Верифікація за критерієм узгодженості Пірсона (хі-квадрат)
function verifyChiSquare(samples, pmf, theoMean, theoVar, minK = 0, maxK = 25) {
  const N = samples.length;
  const obsCounts = new Map();
  for (const val of samples) {
    obsCounts.set(val, (obsCounts.get(val) || 0) + 1);
  }

  // 1. Формуємо первинні інтервали від minK до maxK
  const raw = [];
  let sumProb = 0;
  let sumObs = 0;

  for (let k = minK; k <= maxK; k++) {
    const prob = pmf(k);
    const obs = obsCounts.get(k) || 0;
    sumProb += prob;
    sumObs += obs;
    raw.push({ obs, exp: N * prob });
  }

  // 2. Увесь нескінченний хвіст (k > maxK) додаємо до останнього інтервалу
  raw[raw.length - 1].obs += N - sumObs;
  raw[raw.length - 1].exp += N * Math.max(0, 1 - sumProb);

  // 3. Об'єднуємо сусідні інтервали, де очікувана частота E < 5
  const bins = [];
  let accObs = 0;
  let accExp = 0;

  for (const item of raw) {
    accObs += item.obs;
    accExp += item.exp;
    if (accExp >= 5) {
      bins.push({ obs: accObs, exp: accExp });
      accObs = 0;
      accExp = 0;
    }
  }

  // Залишок після останнього порогу приєднуємо до останнього закритого кошика
  if (accExp > 0 && bins.length > 0) {
    bins[bins.length - 1].obs += accObs;
    bins[bins.length - 1].exp += accExp;
  }

  // 4. Обчислюємо статистику Пірсона, емпіричне середнє та емпіричну дисперсію
  let chi2 = 0;
  for (const bin of bins) {
    chi2 += Math.pow(bin.obs - bin.exp, 2) / bin.exp;
  }

  const empMean = samples.reduce((a, b) => a + b, 0) / N;
  const empVar = samples.reduce((a, b) => a + Math.pow(b - empMean, 2), 0) / (N - 1);
  const df = bins.length - 1;
  const chi2Crit = chiSquareCritical005(df);

  return {
    "M[X] теор.": Number(theoMean.toFixed(4)),
    "M[X] емп.": Number(empMean.toFixed(4)),
    "D[X] теор.": Number(theoVar.toFixed(4)),
    "D[X] емп.": Number(empVar.toFixed(4)),
    "df": df,
    "χ² емп.": Number(chi2.toFixed(4)),
    "χ² крит.": chi2Crit,
    "Гіпотеза H0": chi2 < chi2Crit ? "Приймається" : "Відхиляється",
  };
}

// 5. Імітаційна модель вузла обробки HTTP-запитів
function simulateWebNode({
                           ticks = 1000,
                           lambda = 4,
                           batchSize = 10,
                           p200 = 0.85,
                           p503 = 0.10,
                           pCache = 0.20,
                           pRetry = 0.80,
                           maxRetries = Infinity,
                         }) {
  let totalRequests = 0;
  let cacheHits = 0;
  let okFirstTry = 0;
  let retryAttempts = 0;
  let lostRequests = 0;
  let batchSuccessTotal = 0;

  for (let t = 0; t < ticks; t++) {
    // Потік користувацьких запитів за секунду (Пуассон)
    const incoming = samplePoisson(lambda);
    totalRequests += incoming;

    for (let i = 0; i < incoming; i++) {
      // Незалежна подія влучання в кеш
      if (Math.random() < pCache) {
        cacheHits++;
        continue;
      }

      // Повна група несумісних подій обробки на сервері
      const r = Math.random();
      if (r < p200) {
        okFirstTry++;
      } else if (r < p200 + p503) {
        // Збій 503 -> запуск retry-політики (геометричний розподіл)
        const retry = sampleGeometric(pRetry, maxRetries);
        retryAttempts += retry.attempts;
        if (!retry.success) lostRequests++;
      } else {
        // Статус 429 -> відхилення запиту без повтору
        lostRequests++;
      }
    }

    // Фонова пакетна синхронізація (біноміальний розподіл)
    batchSuccessTotal += sampleBinomial(batchSize, p200);
  }

  return {
    totalRequests,
    cacheHits,
    okFirstTry,
    retryAttempts,
    lostRequests,
    lossRatePercent: Number(((lostRequests / Math.max(1, totalRequests)) * 100).toFixed(2)),
    avgBatchSuccess: Number((batchSuccessTotal / ticks).toFixed(3)),
  };
}

// --- ЗАПУСК ВЕРИФІКАЦІЇ (Розділ 5) ---
console.log("=== 1. ВЕРИФІКАЦІЯ ГЕНЕРАТОРІВ (N = 1000 та N = 10000) ===");
const lambda = 4;
const nBin = 10, pBin = 0.85;
const pGeom = 0.80;

for (const N of [1000, 10000]) {
  const poisSamples = Array.from({ length: N }, () => samplePoisson(lambda));
  const binSamples = Array.from({ length: N }, () => sampleBinomial(nBin, pBin));
  const geomSamples = Array.from({ length: N }, () => sampleGeometric(pGeom).attempts);

  console.log(`\nОбсяг вибірки N = ${N}:`);
  console.table({
    "Пуассон (λ = 4)": verifyChiSquare(
      poisSamples,
      poissonPMF(lambda),
      lambda,
      lambda,
      0,  // minK
      20  // maxK
    ),
    "Біноміальний (n = 10, p = 0.85)": verifyChiSquare(
      binSamples,
      binomialPMF(nBin, pBin),
      nBin * pBin,
      nBin * pBin * (1 - pBin),
      0,    // minK
      nBin  // maxK
    ),
    "Геометричний (p = 0.80)": verifyChiSquare(
      geomSamples,
      geometricPMF(pGeom),
      1 / pGeom,
      (1 - pGeom) / (pGeom ** 2),
      1,  // minK
      15  // maxK
    ),
  });
}

// --- ДВОФАКТОРНИЙ ЕКСПЕРИМЕНТ (Розділ 6) ---
console.log("\n=== 2. ПОВНИЙ ДВОФАКТОРНИЙ ЕКСПЕРИМЕНТ (усереднення по 5 прогонах) ===");
const lambdas = [2, 4, 8];
const errorRates = [0.05, 0.10, 0.25];
const expResults = [];

for (const lam of lambdas) {
  for (const p503 of errorRates) {
    const p200 = Number((0.95 - p503).toFixed(2)); // p429 фіксовано = 0.05
    let sumRetries = 0;
    let sumLost = 0;
    let sumLossRate = 0;

    for (let run = 0; run < 5; run++) {
      const res = simulateWebNode({ ticks: 1000, lambda: lam, p200, p503 });
      sumRetries += res.retryAttempts;
      sumLost += res.lostRequests;
      sumLossRate += res.lossRatePercent;
    }

    expResults.push({
      "Трафік λ (зап/с)": lam,
      "Ймовірність 503": p503,
      "Середня к-сть retry": Number((sumRetries / 5).toFixed(1)),
      "Середні втрати (шт.)": Number((sumLost / 5).toFixed(1)),
      "Частка втрат (%)": Number((sumLossRate / 5).toFixed(2)),
    });
  }
}
console.table(expResults);

// --- ПОРІВНЯННЯ БАЗОВОЇ ТА ОПТИМІЗОВАНОЇ МОДЕЛЕЙ (пікове навантаження λ=8, p503=0.25) ---
console.log("\n=== 3. ПОРІВНЯННЯ БАЗОВОЇ ТА ОПТИМІЗОВАНОЇ МОДЕЛЕЙ (λ=8, p503=0.25, 5 прогонів) ===");
const models = [
  { name: "Базова (без ліміту retry, кеш 20%)", maxRetries: Infinity, pCache: 0.20 },
  { name: "Модифікована 1 (Max Retries = 3, кеш 20%)", maxRetries: 3, pCache: 0.20 },
  { name: "Модифікована 2 (Max Retries = 3, кеш 50%)", maxRetries: 3, pCache: 0.50 },
];

const optResults = models.map((m) => {
  let retries = 0, lost = 0, lossPct = 0, cache = 0;
  for (let run = 0; run < 5; run++) {
    const res = simulateWebNode({
      ticks: 1000,
      lambda: 8,
      p200: 0.70,
      p503: 0.25,
      pCache: m.pCache,
      maxRetries: m.maxRetries,
    });
    retries += res.retryAttempts;
    lost += res.lostRequests;
    lossPct += res.lossRatePercent;
    cache += res.cacheHits;
  }
  return {
    "Конфігурація моделі": m.name,
    "Відповіді з кешу": Number((cache / 5).toFixed(1)),
    "Повторні запити (retry)": Number((retries / 5).toFixed(1)),
    "Втрачені запити": Number((lost / 5).toFixed(1)),
    "Частка втрат (%)": Number((lossPct / 5).toFixed(2)),
  };
});
console.table(optResults);