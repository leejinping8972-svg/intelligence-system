// server/semrush-keyword-trends.mjs
function validSemrushTrend(value) {
  return value?.version === 1 && value.status === "collected" && value.scale === "relative_0_1" && Array.isArray(value.values) && value.values.length === 12 && [...value.values].every(
    (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1
  ) && Number.isFinite(Date.parse(value.collectedAt));
}
function semrushTrendSummary(metrics, market) {
  const trend = metrics?.market === market && /Semrush/i.test(metrics?.source || "") ? metrics.searchTrend : void 0;
  if (!validSemrushTrend(trend))
    return {
      available: false,
      values: [],
      collectedAt: trend?.collectedAt || "",
      message: trend?.message || "\u5C1A\u672A\u83B7\u53D6Semrush\u6708\u5EA6\u8D8B\u52BF\uFF1B\u53EF\u5728\u8865\u9F50\u6307\u6807\u4E2D\u66F4\u65B0\u5B57\u6BB5",
      monthChange: null,
      quarterChange: null,
      halfChange: null,
      peakPositions: [],
      latestHeat: null
    };
  const values = trend.values.map((v) => Math.round(v * 1e4) / 100);
  const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
  const change = (recent, previous) => previous > 0 ? Math.round((recent / previous - 1) * 1e3) / 10 : null;
  const peak = Math.max(...values);
  return {
    available: true,
    values,
    collectedAt: trend.collectedAt,
    message: trend.message,
    latestHeat: values.at(-1),
    monthChange: change(trend.values[11], trend.values[10]),
    quarterChange: change(
      mean(trend.values.slice(-3)),
      mean(trend.values.slice(-6, -3))
    ),
    halfChange: change(
      mean(trend.values.slice(-6)),
      mean(trend.values.slice(0, 6))
    ),
    peakPositions: peak > 0 ? values.flatMap((v, i) => v === peak ? [i + 1] : []) : []
  };
}

// apps/web-antd/src/views/intelligence/keyword-relevance.ts
function normalizeKeywordText(value) {
  return value.normalize("NFKD").replaceAll(/\p{M}/gu, "").toLowerCase().replaceAll("\u0111", "d").replaceAll(/[‐‑‒–—−]/g, "-").replaceAll(/\s+/g, " ").trim();
}
var families = [
  [
    "ghk-cu",
    /\b(?:ghk\s*-?\s*cu|ghkcu|ghk[ -]copper[ -]peptides?|copper[ -]tripeptide\s*-?\s*1)\b|蓝铜肽|藍銅肽|蓝铜胜肽|铜三肽[ -]?1|三肽[ -]?1[ -]?铜/
  ],
  ["copper-peptide", /\bcopper[ -]peptides?\b|铜肽|銅肽/],
  [
    "modified-peptide",
    /\b(?:(?:palmitoyl|biotinoyl|myristoyl)[ -]tripeptide[ -]?1|tripeptide[ -]?10)\b/
  ],
  ["ghk", /\b(?:ghk|tripeptide[ -]?1)\b/],
  ["omega", /\b(?:omega\s*-?\s*[369]|dha|epa)\b|欧米伽\s*[369]|欧米茄\s*[369]/],
  ["fish-oil", /\b(?:fish[ -]oil|aceite de pescado|dau ca)\b|鱼油|魚油/],
  ["magnesium", /\b(?:magnesium|magnesio|magie)\b|镁|鎂/],
  ["collagen", /\b(?:collagen|colageno|collagene)\b|胶原|膠原/],
  ["creatine", /\b(?:creatine|creatina)\b|肌酸/],
  ["probiotic", /\b(?:probiotics?|probioticos?|men vi sinh)\b|益生菌/],
  [
    "prebiotic",
    /\b(?:prebiotics?|prebioticos?|inulin|inulina|psyllium)\b|益生元|菊粉|车前子/
  ],
  ["inositol", /\b(?:inositol|myo inositol)\b|肌醇/],
  ["ashwagandha", /\bashwagandha\b|南非醉茄/],
  ["berberine", /\b(?:berberine|berberina)\b|小檗碱/],
  ["melatonin", /\b(?:melatonin|melatonina)\b|褪黑素/],
  [
    "vitamin",
    /\b(?:multi\s*-?\s*vitamins?|vitamins?|vitaminas?)\b|维生素|維生素/
  ],
  ["protein", /\b(?:protein|proteina|whey)\b|蛋白/],
  ["electrolyte", /\b(?:electrolytes?|electrolitos?|dien giai)\b|电解质/],
  ["fiber", /\b(?:fibers?|fibres?|fibra|chat xo)\b|膳食纤维/],
  ["zinc", /\b(?:zinc|kem)\b|锌|鋅/],
  ["calcium", /\b(?:calcium|calcio|canxi)\b|钙|鈣/],
  ["iron", /\b(?:iron|hierro|sat)\b|补铁|補鐵/],
  ["coq10", /\b(?:coq\s*-?\s*10|coenzyme q10|ubiquinol)\b|辅酶Q10/i]
];
var formPattern = /\b(?:gumm(?:y|ies)|capsules?|capsulas?|powders?|polvo|softgels?|tablets?|liquid|liquido|bot|vien)\b|软糖|軟糖|胶囊|膠囊|粉剂|片剂|滴剂/;
var supplementPattern = /\b(?:supplements?|suplementos?|complementos? alimenticios?|thuc pham (?:bo sung|chuc nang)|bo sung|health products?)\b|保健品|膳食补充剂|营养补充剂|營養補充劑/;
var purchasePattern = /\b(?:buy|price|shop|comprar|precio|mua|gia)\b|购买|價格|价格/;
var audiencePattern = /\b(?:women|female|menopause|prenatal|pregnancy|kids|children|seniors|phu nu|mujeres?|ninos)\b|女性|孕妇|儿童|老年/;
var informationPattern = /\b(?:benefits?|side effects?|before(?:[ -]+(?:(?:and|&)[ -]+)?|\/)after|safe(?:ty)?|unsafe|dos(?:e|es|age|ages|ing)|risks?|dangerous|contraindications?|precautions?|warnings?|fda approved|clinical (?:studies|trials?)|mechanism|cach|la gi|para que|segur[oa]s?|seguridad|dosis|antes y despues|an toan|lieu dung|truoc va sau)\b|功效|副作用|是什么|是否安全|安全吗|安全性|用量|剂量|劑量|怎么用|如何使用|使用前后|使用前後|前后对比|前後對比|注意事项|禁忌/;
var questionPattern = /\b(?:how|what|why|when|como)\b|^(?:is|are|do|does|can|could|should|will|would)\b|能否|可以.*吗|能.*吗|有效吗|有用吗/;
var comparisonPattern = /\b(?:vs\.?|versus|compar(?:e|ed|ing|ison|isons)|differences? between|different from|the same as|better than|comparar|comparado con|comparacion|diferencia entre|so sanh|khac nhau)\b|\bwhich\b.{0,100}\b(?:better|best)\b|对比|對比|比较|比較|区别|區別|哪个好|哪個好|哪种好|哪種好/;
var informationQualifierPattern = /\b(?:reviews?|results?|experiences?|reddit|forums?|work|works)\b|评价|評價|效果|心得/;
var uncertainUsePattern = /\b(?:hair|skin|face|acne|wrinkles?|anti[ -]?aging|wound healing|retinol|powders?|liquid)\b|生发|生髮|头发|頭髮|皮肤|皮膚|脸部|臉部|痘痘|抗衰|粉末/;
var brandPattern = /\b(?:amazon|walmart|iherb|now foods|nature made|garden of life|lemme|goli)\b/;
var excludedPattern = /\b(?:watch(?:es)?|watchbands?|watchstraps?|seamaster|speedmaster|swatch|rolex|reloj(?:es)?|dong ho|cars?|car parts?|motor oil|engine oil|pet food|dog food|cat food|dogs?|cats?|puppies|pets?|veterinary|perros?|gatos?|thu cung|cho meo|shampoos?|serums?|creams?|topical|balms?|tallow|scalp complex|skin[ -]?care|tretinoin|inject(?:ions?|ables?|ed|ing)?|vials?|syringes?|research use only|laboratory use|not for human consumption|niod|the ordinary|ordinary copper|geek (?:and|&) gorgeous|remedy copper)\b|\b(?:apply|applied|applying)\b.*\b(?:skin|face|scalp)\b|手表|腕表|欧米茄手表|汽车|机油|宠物|猫粮|狗粮|洗发水|面霜|精华液|外用|注射|仅供科研|涂抹|塗抹/;
var servicePattern = /\b(?:hospitals?|clinics?|doctors?|jobs?|salary|magazine|badge reel|services?|partners|specialists?|environmental protection agency)\b|benh vien|tuyen dung|招聘|医院/;
var nonOralPattern = /\b(?:not for oral|not (?:an? )?(?:oral|dietary) supplement|do not (?:swallow|ingest)|for external use|external use only|not intended for ingestion)\b|非口服|禁止口服|不可口服/;
function ingredients(text) {
  const found = families.filter(([, pattern]) => pattern.test(text)).map(([key]) => key);
  return found.filter(
    (key) => !(key === "ghk" && (found.includes("ghk-cu") || found.includes("modified-peptide"))) && !(key === "copper-peptide" && found.includes("ghk-cu"))
  );
}
function hasOralProductContext(value) {
  const text = normalizeKeywordText(value);
  return !excludedPattern.test(text) && !nonOralPattern.test(text) && (supplementPattern.test(text) || /\b(?:oral|by mouth|swallow|capsules?|capsulas?|tablets?|softgels?|gumm(?:y|ies))\b|口服|胶囊|膠囊|片剂|軟膠囊|软胶囊|软糖|軟糖/.test(
    text
  ));
}
function assessSupplementRelevance(keyword, { informationalIntent = false } = {}) {
  const text = normalizeKeywordText(keyword.term);
  const found = ingredients(text);
  const topic = ingredients(normalizeKeywordText(keyword.batch || ""));
  const seeds = topic.length > 0 ? topic : ingredients(normalizeKeywordText(keyword.seedTerm || ""));
  const scope = (key) => key === "fish-oil" ? "omega" : key;
  const seedMatch = found.some(
    (key) => seeds.some((seed) => scope(key) === scope(seed))
  );
  const adjacentCopper = found.includes("copper-peptide") && seeds.includes("ghk-cu");
  const seedMismatch = found.length > 0 && seeds.length > 0 && !seedMatch && !adjacentCopper;
  const ingredient = found.some(
    (key) => !["ghk", "modified-peptide"].includes(key)
  );
  const form = formPattern.test(text);
  const purchase = purchasePattern.test(text);
  const commercial = supplementPattern.test(text) || purchase;
  const oralContext = hasOralProductContext(text);
  const comparison = comparisonPattern.test(
    text.replaceAll(/(?:使用)?前[后後](?:的)?[对對]比/g, "")
  );
  const information = comparison || informationPattern.test(text) || !purchase && questionPattern.test(text) || informationalIntent && !purchase && informationQualifierPattern.test(text);
  const brand = brandPattern.test(text);
  const audience = audiencePattern.test(text);
  const excluded = excludedPattern.test(text) || nonOralPattern.test(text) || /\bomega\b.*\b(?:constellation|de ville|planet ocean)\b/.test(text);
  const service = servicePattern.test(text);
  const offTopic = excluded || service;
  const uncertainUse = !oralContext && uncertainUsePattern.test(text);
  const ambiguous = /\bomega\b/.test(text) && !ingredient;
  const broadCategory = !ingredient && supplementPattern.test(text);
  const tags = [];
  if (ingredient && !offTopic) tags.push("\u6210\u5206\u8BCD");
  if (form && ingredient && !offTopic) tags.push("\u5242\u578B\u8BCD");
  if ((ingredient || broadCategory) && !offTopic && !information) {
    if (commercial || oralContext) tags.push("\u5546\u54C1\u9700\u6C42\u8BCD");
    else if (ingredient) tags.push("\u6210\u5206\u7814\u7A76\u8BCD");
  }
  if (ingredient && !oralContext && !offTopic) tags.push("\u7528\u9014\u5F85\u6838\u9A8C");
  if (audience) tags.push("\u4EBA\u7FA4\u8BCD");
  if (brand) tags.push("\u54C1\u724C\u5BFC\u822A\u8BCD");
  if (information) tags.push("\u5185\u5BB9\u7814\u7A76\u8BCD");
  if (comparison) tags.push("\u5BF9\u6BD4\u67E5\u8BE2\u8BCD");
  if (seedMatch && !offTopic) tags.push("\u79CD\u5B50\u6210\u5206\u5339\u914D");
  if (seedMismatch && !offTopic) tags.push("\u504F\u79BB\u79CD\u5B50\u6210\u5206");
  if (adjacentCopper && !offTopic) tags.push("\u94DC\u80BD\u8303\u56F4\u5F85\u6838\u9A8C");
  let relevance = 20;
  let scoreCap = 49;
  let evidence = "\u5173\u952E\u8BCD\u81EA\u8EAB\u7F3A\u5C11\u53EF\u8BC6\u522B\u7684\u4FDD\u5065\u54C1\u6210\u5206\u4F9D\u636E\uFF0C\u5206\u7C7B\u6807\u7B7E\u4E0E\u79CD\u5B50\u8BCD\u4E0D\u4F5C\u4E3A\u76F8\u5173\u6027\u8BC1\u660E\uFF1B\u603B\u5206\u6700\u9AD849";
  if (ingredient) {
    relevance = seedMatch ? 95 : 85;
    scoreCap = adjacentCopper ? 74 : 100;
    evidence = `\u5173\u952E\u8BCD\u81EA\u8EAB\u8BC6\u522B\u5230\u6210\u5206${seedMatch ? "\uFF0C\u4E0E\u7814\u7A76\u4E3B\u9898\u6210\u5206\u5339\u914D" : ""}\uFF1B\u5242\u578B\u3001\u5242\u91CF\u548C\u4EBA\u7FA4\u4E0D\u673A\u68B0\u52A0\u5206\uFF0C\u6210\u5206\u4E3B\u8BCD\u4E0D\u56E0\u7B80\u77ED\u9650\u5206${adjacentCopper ? "\uFF1B\u6CDB\u94DC\u80BD\u4E0D\u7B49\u4E8EGHK-Cu\uFF0C\u6700\u9AD874" : ""}\uFF1B\u53E3\u670D\u4EA7\u54C1\u4ECD\u9700\u6765\u6E90\u6838\u9A8C`;
  }
  if (broadCategory) {
    relevance = 40;
    scoreCap = 49;
    tags.push("\u6CDB\u8BCD\u964D\u6743");
    evidence = "\u4FDD\u5065\u54C1\u7C7B\u76EE\u6CDB\u8BCD\uFF0C\u672A\u660E\u786E\u5177\u4F53\u6210\u5206\uFF1B\u603B\u5206\u6700\u9AD849";
  }
  if (seedMismatch) {
    relevance = Math.min(relevance, 45);
    scoreCap = Math.min(scoreCap, 39);
    evidence += "\uFF1B\u6210\u5206\u504F\u79BB\u7814\u7A76\u4E3B\u9898\uFF0C\u4E0D\u80FD\u628A\u5176\u4ED6\u80BD\u6216\u5176\u4ED6\u6210\u5206\u5F53\u6210\u540C\u4E00\u5E02\u573A\uFF0C\u6700\u9AD839";
  }
  if (information && !offTopic) {
    let informationCap = oralContext ? 64 : 49;
    if (comparison) informationCap = 39;
    scoreCap = Math.min(scoreCap, informationCap);
    evidence += comparison ? "\uFF1B\u6210\u5206\u6216\u5546\u54C1\u4E4B\u95F4\u7684\u6BD4\u8F83\u67E5\u8BE2\u4EC5\u4F9B\u5185\u5BB9\u7814\u7A76\uFF0C\u4E0D\u4F5C\u4E3A\u5546\u54C1\u3001\u6210\u5206\u6216\u5E7F\u544A\u68C0\u7D22\u4E3B\u8BCD\uFF0C\u603B\u5206\u6700\u9AD839" : `\uFF1B\u6548\u679C\u3001\u4F7F\u7528\u6216\u5B89\u5168\u7B49\u4FE1\u606F\u67E5\u8BE2\u4EC5\u4F9B\u5185\u5BB9\u7814\u7A76${oralContext ? "\uFF0C\u660E\u786E\u53E3\u670D\u8868\u8FBE\u4E0D\u4EE3\u8868\u8D2D\u4E70\u610F\u56FE" : "\uFF0C\u53E3\u670D\u7528\u9014\u672A\u660E\u786E\uFF0C\u641C\u7D22\u70ED\u5EA6\u4E0D\u80FD\u8BC1\u660E\u4FDD\u5065\u54C1\u9700\u6C42"}\uFF0C\u603B\u5206\u6700\u9AD8${informationCap}`;
  } else if (uncertainUse && !offTopic) {
    scoreCap = Math.min(scoreCap, 64);
    evidence += "\uFF1B\u529F\u6548\u7528\u9014\u6216\u539F\u6599\u5F62\u6001\u672A\u660E\u786E\u53E3\u670D\uFF0C\u5148\u6838\u9A8C\u7528\u9014\uFF0C\u603B\u5206\u6700\u9AD864";
  }
  if (ambiguous && !offTopic) {
    relevance = 15;
    scoreCap = 39;
    tags.push("\u540C\u540D\u6B67\u4E49\u5F85\u6838\u9A8C");
    evidence = "\u5355\u72ECOmega\u4E0D\u80FD\u8BC1\u660E\u662FOmega-3\u4FDD\u5065\u54C1\uFF1B\u9700\u660E\u786E\u6210\u5206\u8868\u8FBE\uFF0C\u603B\u5206\u6700\u9AD839";
  }
  if (offTopic) {
    relevance = excluded ? 0 : 10;
    scoreCap = excluded ? 19 : 39;
    tags.push("\u975E\u5546\u54C1\u9700\u6C42", ...excluded ? ["\u975E\u4FDD\u5065\u54C1\u7C7B\u76EE"] : []);
    evidence = `${excluded ? "\u547D\u4E2D\u624B\u8868\u3001\u6C7D\u8F66\u3001\u5BA0\u7269\u6216\u5916\u7528\u62A4\u80A4\u7B49\u975E\u76EE\u6807\u7C7B\u76EE" : "\u547D\u4E2D\u533B\u7597\u670D\u52A1\u3001\u62DB\u8058\u6216\u5A92\u4F53\u7B49\u975E\u5546\u54C1\u8868\u8FBE"}\uFF1B\u79CD\u5B50\u4E0E\u5206\u7C7B\u4E0D\u80FD\u62B5\u6D88\uFF0C\u603B\u5206\u6700\u9AD8${scoreCap}`;
  }
  return {
    relevance,
    scoreCap,
    evidence,
    tags,
    offTopic,
    brand,
    ingredient,
    commercial,
    seedMismatch,
    information,
    comparison,
    oralContext,
    uncertainUse
  };
}

// apps/web-antd/src/views/intelligence/keyword-scoring.ts
var KEYWORD_MODEL_VERSION = "product-research-v4.2-comparison";
var clamp = (value) => Math.round(Math.max(0, Math.min(100, value)));
var ageDays = (date2) => (Date.now() - Date.parse(date2 || "")) / 864e5;
var fresh = (date2, days) => ageDays(date2) >= -1 && ageDays(date2) <= days;
function productEvidence(keyword) {
  const text = (value) => normalizeKeywordText(value).replaceAll(/[^\p{L}\p{N}]+/gu, " ").trim();
  return (keyword.productKeywordEvidence || []).filter((item) => {
    let validUrl = false;
    try {
      validUrl = ["http:", "https:"].includes(new URL(item.url).protocol);
    } catch {
    }
    return item.basis === "product_text_candidate" && (keyword.productIds || []).includes(item.productId) && Boolean(item.sourceId?.trim() && item.fingerprint?.trim()) && validUrl && fresh(item.collectedAt, 180) && Boolean(text(keyword.term)) && ` ${text(item.quote)} `.includes(` ${text(keyword.term)} `) && hasOralProductContext(`${item.productTitle || ""} ${item.quote}`);
  });
}
function missingCollectionStatus(status) {
  if (status === "failed") return "failed";
  if (["pending", "queued", "running", "collecting"].includes(status || ""))
    return "pending";
  if ([
    "empty",
    "unavailable",
    "collected",
    "partial",
    "completed",
    "unsupported",
    "invalid"
  ].includes(status || ""))
    return "unavailable";
  return "missing";
}
function gradeForScore(score) {
  if (score >= 80) return "A";
  if (score >= 65) return "B";
  if (score >= 50) return "C";
  return "D";
}
function assessKeyword(keyword) {
  if (keyword.listSummary && keyword.assessment) return keyword.assessment;
  const metrics = keyword.metrics;
  const metricDate = metrics ? Date.parse(metrics.collectedAt) : Number.NaN;
  const metricAge = (Date.now() - metricDate) / 864e5;
  const validMetrics = Boolean(
    metrics?.source.trim() && metrics.market === keyword.market && Number.isFinite(metricDate) && metricAge >= -1 && metricAge <= 90
  );
  const intent = validMetrics ? metrics?.intent || "" : "";
  const semrushIntent = /Semrush/i.test(metrics?.source || "");
  const purchaseIntent = /commercial|transactional/i.test(intent) || semrushIntent && /(?:^|[,;\s])[03](?:$|[,;\s])/.test(intent);
  const navigationIntent = /^navigational$/i.test(intent.trim()) || semrushIntent && /^2$/.test(intent.trim());
  const informationalIntent = !purchaseIntent && !navigationIntent && (/^informational$/i.test(intent.trim()) || semrushIntent && /^1$/.test(intent.trim()));
  const business = assessSupplementRelevance(keyword, { informationalIntent });
  const { relevance, offTopic, brand } = business;
  const tags = new Set(business.tags);
  if (keyword.source.includes("Sorftime")) tags.add("Amazon\u7AD9\u5185\u6765\u6E90");
  const normalized = new Map(
    (keyword.trendPoints || []).filter(
      (p) => !p.isPartial && Number.isFinite(p.value) && p.value >= 0 && p.value <= 100 && Number.isFinite(Date.parse(p.date))
    ).map((p) => [p.date, p])
  );
  const points = [...normalized.values()].toSorted(
    (a, b) => Date.parse(a.date) - Date.parse(b.date)
  );
  const annualSeries = points.map((p) => p.value);
  const span = points.length > 1 ? (Date.parse(points.at(-1)?.date || "") - Date.parse(points[0]?.date || "")) / 864e5 : 0;
  const usableTrend = points.length >= 8 && span >= 56 && span <= 800 && annualSeries.some((v) => v > 0) && fresh(keyword.trendCollectedAt, 45) && fresh(points.at(-1)?.date, 60);
  let trendScore = null;
  let trendEvidence = keyword.trendMessage || "\u5C1A\u65E0\u8DB3\u591F\u7684\u6709\u6548\u8D8B\u52BF\u65F6\u5E8F";
  let trendSource = "";
  let trendDate = keyword.trendCollectedAt;
  if (usableTrend) {
    const daily = (keyword.trendDailyPoints || []).filter(
      (p) => !p.isPartial && Number.isFinite(p.value) && p.value >= 0 && p.value <= 100 && Number.isFinite(Date.parse(p.date))
    ).toSorted((a, b) => Date.parse(a.date) - Date.parse(b.date));
    const dailySpan = daily.length > 1 ? (Date.parse(daily.at(-1)?.date || "") - Date.parse(daily[0]?.date || "")) / 864e5 : 0;
    const windowPoints = daily.length >= 60 && dailySpan >= 59 && fresh(keyword.trendDailyCollectedAt, 45) && fresh(daily.at(-1)?.date, 45) ? daily : points;
    const dailyUsed = windowPoints === daily;
    const step = dailyUsed ? 1 : Math.min(31, Math.max(1, Math.round(span / (points.length - 1))));
    const end = Date.parse(windowPoints.at(-1)?.date || "") + step * 864e5;
    const avgWindow = (start, finish) => {
      let days = 0;
      let sum = 0;
      for (const [i, p] of windowPoints.entries()) {
        const from = Date.parse(p.date);
        const next = windowPoints[i + 1];
        const to = next ? Math.min(Date.parse(next.date), from + step * 864e5) : from + step * 864e5;
        const overlap = Math.max(0, Math.min(to, finish) - Math.max(from, start)) / 864e5;
        sum += p.value * overlap;
        days += overlap;
      }
      return days >= 30 ? sum / days : null;
    };
    const previous = avgWindow(end - 60 * 864e5, end - 30 * 864e5);
    const recent = avgWindow(end - 30 * 864e5, end);
    const continuity = annualSeries.filter((v) => v > 0).length / annualSeries.length;
    let momentum = 50;
    if (recent !== null && previous !== null) {
      if (previous > 0)
        momentum = clamp(50 + 50 * (recent - previous) / previous);
      else momentum = recent > 0 ? 70 : 20;
    }
    const total = annualSeries.reduce((sum, v) => sum + v, 0);
    const spike = Math.max(...annualSeries) / total > 0.45;
    trendScore = clamp((continuity * 40 + momentum * 0.6) * (spike ? 0.65 : 1));
    if (spike) tags.add("\u5076\u53D1\u5C16\u5CF0");
    else if (continuity >= 0.7) tags.add("\u9700\u6C42\u6301\u7EED");
    if (recent !== null && previous !== null) {
      if (recent > previous * 1.2 && recent > 0)
        tags.add(previous === 0 ? "\u65B0\u51FA\u73B0\u4FE1\u53F7" : "\u8FD1\u671F\u589E\u957F");
      else if (previous > 0 && recent < previous * 0.8) tags.add("\u8FD1\u671F\u56DE\u843D");
      else if (continuity >= 0.7) tags.add("\u8D70\u52BF\u5E73\u7A33");
    }
    if (continuity < 0.2) tags.add("\u4F4E\u6837\u672C\u4FE1\u53F7");
    trendSource = "Google Trends";
    trendEvidence = `Google\u8D8B\u52BF\u6301\u7EED\u602740% + \u8FD130\u5929\u76F8\u5BF9\u6B64\u524D30\u5929\u52A8\u91CF60%\uFF1B${dailyUsed ? "\u65E5\u6570\u636E" : "\u6309\u539F\u59CB\u65F6\u70B9\u8986\u76D6\u5929\u6570\u52A0\u6743"}\uFF0C\u6709\u6548\u70B9${points.length}\u4E2A\uFF0C\u8986\u76D6${Math.round(span)}\u5929\uFF1B\u5C16\u5CF0\u964D\u6743\uFF0C\u4E0D\u4EE3\u8868\u641C\u7D22\u91CF`;
  }
  const monthly = semrushTrendSummary(metrics, keyword.market);
  if (trendScore === null && validMetrics && monthly.available && fresh(monthly.collectedAt, 90) && monthly.values.some((v) => v > 0)) {
    const values = monthly.values;
    const mean = (items) => items.reduce((sum, n) => sum + n, 0) / items.length;
    const previous = mean(values.slice(-6, -3));
    const recent = mean(values.slice(-3));
    const continuity = values.filter((v) => v > 0).length / values.length;
    let momentum = recent > 0 ? 70 : 20;
    if (previous > 0) momentum = clamp(50 + 50 * (recent / previous - 1));
    const spike = Math.max(...values) / values.reduce((sum, n) => sum + n, 0) > 0.45;
    trendScore = clamp((40 * continuity + 0.6 * momentum) * (spike ? 0.65 : 1));
    trendSource = "Semrush\u6708\u5EA6\u76F8\u5BF9\u8D8B\u52BF";
    trendDate = monthly.collectedAt;
    trendEvidence = `Semrush\u8FC7\u53BB12\u4E2A\u6708\u76F8\u5BF9\u70ED\u5EA6\uFF0C\u6301\u7EED\u602740% + \u6700\u8FD13\u70B9\u76F8\u5BF9\u6B64\u524D3\u70B9\u52A8\u91CF60%\uFF1B${monthly.quarterChange === null ? "\u6B64\u524D\u7A97\u53E3\u4E3A0\uFF0C\u53D8\u5316\u7387\u672A\u77E5" : `\u76F8\u5BF9\u53D8\u5316${monthly.quarterChange}%`}\uFF1B\u5C16\u5CF0\u964D\u6743\uFF0C\u6765\u6E90\u672A\u63D0\u4F9B\u9010\u6708\u65E5\u671F\uFF0C\u4E0D\u6362\u7B97\u641C\u7D22\u6B21\u6570`;
    tags.add("Semrush\u8D8B\u52BF");
    if (spike) tags.add("\u5076\u53D1\u5C16\u5CF0");
    else if (continuity >= 0.7) tags.add("\u9700\u6C42\u6301\u7EED");
    if (previous > 0 && recent < previous * 0.8) tags.add("\u8FD1\u671F\u56DE\u843D");
    else if (recent > previous * 1.2 && recent > 0)
      tags.add(previous > 0 ? "\u8FD1\u671F\u589E\u957F" : "\u65B0\u51FA\u73B0\u4FE1\u53F7");
    else if (continuity >= 0.7) tags.add("\u8D70\u52BF\u5E73\u7A33");
  }
  if (trendScore === null) {
    tags.add("\u5F85\u8865\u8D8B\u52BF");
    trendEvidence = "\u7F3A\u5C11\u65B0\u9C9C\u3001\u540C\u5E02\u573A\u4E14\u6837\u672C\u5145\u5206\u7684Google\u8D8B\u52BF\u6216Semrush\u6708\u8D8B\u52BF\uFF1B\u672A\u6536\u5F55\u3001\u51680\u548C\u91C7\u96C6\u5931\u8D25\u5747\u4E0D\u63A8\u7B97\u589E\u957F";
  }
  const volume = validMetrics && Number.isFinite(metrics?.monthlySearchVolume) && (metrics?.monthlySearchVolume ?? -1) >= 0 ? metrics?.monthlySearchVolume : void 0;
  const volumeCeiling = keyword.market === "US" ? 1e5 : 5e4;
  const demandScore = volume === void 0 ? null : clamp(Math.log10(1 + volume) / Math.log10(1 + volumeCeiling) * 100);
  const kd = validMetrics && typeof metrics?.difficulty === "number" && Number.isFinite(metrics.difficulty) && metrics.difficulty >= 0 && metrics.difficulty <= 100 ? metrics.difficulty : void 0;
  const competitionScore = kd === void 0 ? null : clamp(100 - kd);
  if (demandScore === null) tags.add("\u5F85\u8865\u641C\u7D22\u91CF");
  if (kd === void 0) tags.add("\u5F85\u8865KD");
  if (metrics && !validMetrics) tags.add("\u6307\u6807\u5F85\u6838\u9A8C\u6216\u8FC7\u671F");
  if (metrics?.source.includes("Semrush")) {
    tags.add("Semrush\u6307\u6807");
    if (metrics.intent) tags.add(`\u641C\u7D22\u610F\u56FE\uFF1A${metrics.intent}`);
  }
  if (purchaseIntent) tags.add("\u5546\u4E1A\u610F\u56FE\u7EBF\u7D22");
  if (informationalIntent) tags.add("\u6765\u6E90\u504F\u4FE1\u606F\u67E5\u8BE2");
  const products = productEvidence(keyword);
  const productScore = products.length > 0 && !offTopic && !business.seedMismatch && business.ingredient ? 70 : null;
  if (productScore === null) tags.add("\u5F85\u6838\u9A8C\u53E3\u670D\u5546\u54C1");
  else {
    tags.add("\u53E3\u670D\u5546\u54C1\u539F\u6587\u7EBF\u7D22");
    tags.delete("\u7528\u9014\u5F85\u6838\u9A8C");
  }
  if (volume === 0) tags.add("\u5E73\u53F0\u641C\u7D22\u91CF\u4E3A0");
  const dimensions = [
    {
      key: "relevance",
      label: "\u6210\u5206\u4E0E\u7814\u7A76\u4E3B\u9898",
      weight: 30,
      coveredWeight: 30,
      score: relevance,
      evidence: business.evidence
    },
    {
      key: "demand",
      label: "\u641C\u7D22\u9700\u6C42\u89C4\u6A21",
      weight: 25,
      coveredWeight: demandScore === null ? 0 : 25,
      score: demandScore,
      evidence: volume === void 0 ? "\u7F3A\u5C11\u6709\u6765\u6E90\u3001\u65E5\u671F\u548C\u540C\u5E02\u573A\u7684\u641C\u7D22\u91CF\u6307\u6807" : `\u6708\u641C\u7D22\u91CF${volume}\uFF1B${metrics?.source}\uFF1B\u5E02\u573A\u56FA\u5B9A\u53C2\u8003\u4E0A\u6CBF${volumeCeiling}`
    },
    {
      key: "trend",
      label: "\u9700\u6C42\u8D8B\u52BF",
      weight: 25,
      coveredWeight: trendScore === null ? 0 : 25,
      score: trendScore,
      evidence: trendEvidence
    },
    {
      key: "product",
      label: "\u53E3\u670D\u5546\u54C1\u6587\u672C\u7EBF\u7D22",
      weight: 15,
      coveredWeight: productScore === null ? 0 : 15,
      score: productScore,
      evidence: productScore === null ? "\u672A\u627E\u5230\u7B26\u5408\u6761\u4EF6\u7684\u5DF2\u5173\u8054\u53E3\u670D\u5546\u54C1\u539F\u6587\uFF1A\u9700\u6765\u6E90URL\u3001\u5F15\u7528\u3001\u6765\u6E90ID\u3001\u6307\u7EB9\u548C180\u5929\u5185\u65E5\u671F\uFF1B\u5242\u578B\u8BCD\u3001\u610F\u56FE\u4EE3\u7801\u3001\u5173\u8054\u6570\u91CF\u5747\u4E0D\u7B97\u5546\u54C1\u8BC1\u636E" : `\u6709\u53EF\u8FFD\u6EAF\u53E3\u670D\u5546\u54C1\u539F\u6587\u7EBF\u7D22\uFF0C\u56FA\u5B9A70\u5206\uFF1B${products[0]?.url}\uFF1B\u4EC5\u8BC1\u660E\u5546\u54C1\u6587\u672C\u63D0\u53CA\uFF0C\u4E0D\u4EE3\u8868\u9500\u91CF\u3001\u4EBA\u4F53\u529F\u6548\u3001\u5E02\u573A\u51C6\u5165\u6216\u5229\u6DA6`
    },
    {
      key: "competition",
      label: "SEO\u5207\u5165\u96BE\u5EA6",
      weight: 5,
      coveredWeight: kd === void 0 ? 0 : 5,
      score: competitionScore,
      evidence: kd === void 0 ? "\u7F3A\u5C11\u540C\u5E02\u573A\u81EA\u7136\u641C\u7D22 KD\uFF1B\u5E7F\u544A\u7ADE\u4E89\u5EA6\u4E0D\u662F KD" : `100 \u2212 KD(${kd})\uFF1B${metrics?.source}\uFF1B\u4EC5\u53CD\u6620\u81EA\u7136\u641C\u7D22\u6392\u540D\u96BE\u5EA6\uFF0C\u4E0D\u7B49\u4E8E\u5546\u4E1A\u7ADE\u4E89\u3001\u76C8\u5229\u6216\u524D\u4E09\u7AD9\u70B9\u6D41\u91CF\u4EFD\u989D`
    }
  ];
  const coverage = dimensions.reduce(
    (sum, item) => sum + item.coveredWeight,
    0
  );
  let score = coverage > 0 ? clamp(
    dimensions.reduce(
      (sum, item) => sum + (item.score || 0) * item.coveredWeight,
      0
    ) / coverage
  ) : 0;
  if (score !== null) {
    score = Math.min(score, business.scoreCap);
    if (brand || navigationIntent) score = Math.min(score, 64);
    if (volume === 0) score = Math.min(score, 49);
    if (demandScore === null && trendScore === null)
      score = Math.min(score, 49);
    else if (demandScore === null || trendScore === null)
      score = Math.min(score, 64);
    if (productScore === null) score = Math.min(score, 79);
  }
  const grade = gradeForScore(score);
  const status = coverage === 100 ? "rated" : "provisional";
  let decision = {
    action: "defer",
    label: "\u6682\u7F13\u7814\u7A76",
    reason: "\u73B0\u6709\u4FE1\u53F7\u8F83\u5F31\uFF0C\u6682\u4E0D\u4F18\u5148\u6295\u5165\u9009\u54C1\u8D44\u6E90"
  };
  if (score >= 80) {
    decision = {
      action: "research",
      label: "\u4F18\u5148\u6DF1\u5165\u7814\u7A76",
      reason: "\u9700\u6C42\u3001\u8D8B\u52BF\u4E0E\u53E3\u670D\u5546\u54C1\u7EBF\u7D22\u652F\u6301\u4F18\u5148\u6838\u9A8C\uFF1B\u7EE7\u7EED\u6838\u5BF9\u5B9E\u9645\u9500\u91CF\u3001\u590D\u8D2D\u3001\u6BDB\u5229\u53CA\u76EE\u6807\u5E02\u573A\u51C6\u5165"
    };
  } else if (score >= 65) {
    decision = {
      action: "observe",
      label: "\u7EE7\u7EED\u89C2\u5BDF",
      reason: "\u6709\u7814\u7A76\u4FE1\u53F7\uFF0C\u8865\u5145\u53E3\u670D\u5546\u54C1\u4E0E\u7EC6\u5206\u7528\u9014\u8BC1\u636E\u540E\u518D\u51B3\u5B9A\u6295\u5165"
    };
  } else if (score >= 50) {
    decision = {
      action: "observe",
      label: "\u4F4E\u4F18\u5148\u89C2\u5BDF",
      reason: "\u5F53\u524D\u4FE1\u53F7\u4E00\u822C\uFF0C\u5148\u9A8C\u8BC1\u7EC6\u5206\u9700\u6C42\u4E0E\u5546\u54C1\u7EBF\u7D22"
    };
  }
  if (demandScore === null || trendScore === null || !business.ingredient)
    decision = {
      action: "collect",
      label: "\u5148\u8865\u8BC1\u636E",
      reason: "\u7F3A\u5C11\u6210\u5206\u6838\u9A8C\u3001\u641C\u7D22\u91CF\u6216\u6709\u6548\u8D8B\u52BF\uFF1B\u5F53\u524D\u4F4E\u5206\u4E0D\u7B49\u4E8E\u6CA1\u6709\u5E02\u573A\uFF0C\u4E0D\u8FDB\u5165\u4F18\u5148\u7814\u7A76\u6C60"
    };
  if (business.ingredient && business.uncertainUse && !business.information)
    decision = {
      action: "collect",
      label: "\u5148\u6838\u9A8C\u7528\u9014",
      reason: "\u529F\u6548\u7528\u9014\u6216\u539F\u6599\u5F62\u6001\u672A\u660E\u786E\u53E3\u670D\uFF0C\u4E0D\u4EE5\u641C\u7D22\u70ED\u5EA6\u4EE3\u66FF\u4FDD\u5065\u54C1\u9700\u6C42\u8BC1\u636E"
    };
  if (business.ingredient && business.information) {
    let reason = business.oralContext ? "\u53E3\u670D\u4EA7\u54C1\u7684\u6548\u679C\u3001\u7528\u6CD5\u6216\u5B89\u5168\u54A8\u8BE2\uFF0C\u53EF\u7528\u4E8E\u5185\u5BB9\u7814\u7A76\uFF0C\u4E0D\u8FDB\u5165\u9009\u54C1\u4F18\u5148\u6C60" : "\u6548\u679C\u3001\u7528\u6CD5\u6216\u5B89\u5168\u54A8\u8BE2\u4E14\u53E3\u670D\u7528\u9014\u672A\u660E\u786E\uFF0C\u641C\u7D22\u91CF\u4E0E\u8D8B\u52BF\u4E0D\u4F5C\u4E3A\u4FDD\u5065\u54C1\u8D2D\u4E70\u9700\u6C42";
    if (business.comparison)
      reason = "\u6BD4\u8F83\u54A8\u8BE2\u4E0D\u4F5C\u4E3A\u5546\u54C1\u3001\u6210\u5206\u6216\u5E7F\u544A\u68C0\u7D22\u4E3B\u8BCD\uFF0C\u4E0D\u8FDB\u5165\u9009\u54C1\u4F18\u5148\u6C60";
    decision = {
      action: "content",
      label: "\u4EC5\u4F9B\u5185\u5BB9\u7814\u7A76",
      reason
    };
  }
  if (offTopic || business.seedMismatch)
    decision = {
      action: "exclude",
      label: "\u6392\u9664\u5F53\u524D\u65B9\u5411",
      reason: "\u975E\u76EE\u6807\u53E3\u670D\u5546\u54C1\u6216\u504F\u79BB\u7814\u7A76\u6210\u5206\uFF0C\u5EFA\u8BAE\u6392\u9664\uFF1B\u53EF\u53E6\u5EFA\u9002\u7528\u65B9\u5411\u7814\u7A76"
    };
  const recommendation = `${decision.label}\uFF1A${decision.reason}\u3002\u5206\u6570\u7528\u4E8E\u7814\u7A76\u6392\u5E8F\uFF0C\u4E0D\u4EE3\u8868\u5907\u8D27\u5EFA\u8BAE\u3002`;
  const metricStatus = (present) => {
    if (present) return "available";
    if (metrics && metrics.market !== keyword.market) return "mismatch";
    if (metrics && Number.isFinite(metricDate) && !fresh(metrics.collectedAt, 90))
      return "stale";
    return missingCollectionStatus(keyword.semrushCollection?.status);
  };
  let relevanceStatus = "missing";
  if (offTopic || business.seedMismatch) relevanceStatus = "mismatch";
  else if (business.ingredient) relevanceStatus = "available";
  const trendStatus = () => {
    if (trendScore !== null) return "available";
    if (metrics?.searchTrend && metrics.market !== keyword.market)
      return "mismatch";
    if (monthly.available && !fresh(monthly.collectedAt, 90) || points.length > 0 && !fresh(keyword.trendCollectedAt, 45))
      return "stale";
    if (monthly.available || points.length > 0) return "unavailable";
    return missingCollectionStatus(
      keyword.trendStatus || metrics?.searchTrend?.status
    );
  };
  let intentStatus = "missing";
  let intentMessage = "\u6210\u5206\u6216\u7528\u9014\u7814\u7A76\u5165\u53E3\uFF0C\u53E3\u670D\u9700\u6C42\u5C1A\u5F85\u6838\u9A8C\uFF1B\u6765\u6E90\u4FE1\u606F\u610F\u56FE\u4E0D\u5355\u72EC\u5426\u5B9A\u6210\u5206\u4E3B\u8BCD\u7684\u7814\u7A76\u4EF7\u503C";
  if (offTopic || business.seedMismatch) {
    intentStatus = "mismatch";
    intentMessage = "\u660E\u786E\u975E\u76EE\u6807\u7528\u9014\u6216\u504F\u79BB\u7814\u7A76\u6210\u5206\uFF0C\u6392\u9664\u5F53\u524D\u53E3\u670D\u9009\u54C1\u65B9\u5411";
  } else if (business.information) {
    intentStatus = "available";
    intentMessage = `\u4FE1\u606F\u54A8\u8BE2\uFF0C\u4EC5\u4F9B\u5185\u5BB9\u7814\u7A76\uFF1B${business.oralContext ? "\u8868\u8FBE\u660E\u786E\u53E3\u670D\uFF0C\u4F46\u4E0D\u4EE3\u8868\u8D2D\u4E70\u610F\u56FE" : "\u672A\u660E\u786E\u53E3\u670D\u7528\u9014\uFF0C\u4E0D\u80FD\u4ECE\u901A\u7528\u6210\u5206\u641C\u7D22\u91CF\u63A8\u65AD\u4FDD\u5065\u54C1\u9700\u6C42"}`;
  } else if (business.oralContext || productScore !== null) {
    intentStatus = "available";
    intentMessage = "\u6709\u53E3\u670D\u8868\u8FBE\u6216\u5546\u54C1\u539F\u6587\u7EBF\u7D22\uFF1B\u4ECD\u4E0D\u8BC1\u660E\u5173\u952E\u8BCD\u5168\u90E8\u641C\u7D22\u91CF\u5C5E\u4E8E\u53E3\u670D\u8D2D\u4E70\u9700\u6C42";
  }
  const checks = [
    {
      key: "relevance",
      label: "\u6210\u5206\u4E0E\u7814\u7A76\u4E3B\u9898",
      status: relevanceStatus,
      source: "\u6210\u5206\u89C4\u5219\u4E0E\u4EFB\u52A1\u4E3B\u9898\u6838\u5BF9",
      message: business.evidence
    },
    {
      key: "intent",
      label: "\u641C\u7D22\u610F\u56FE\u4E0E\u53E3\u670D\u7528\u9014",
      status: intentStatus,
      source: intent ? `\u5173\u952E\u8BCD\u8BED\u4E49 / ${metrics?.source}\u610F\u56FE${intent}` : "\u5173\u952E\u8BCD\u8BED\u4E49",
      collectedAt: intent ? metrics?.collectedAt : void 0,
      message: intentMessage
    },
    {
      key: "demand",
      label: "\u540C\u5E02\u573A\u6708\u641C\u7D22\u91CF",
      status: metricStatus(demandScore !== null),
      source: metrics?.source,
      collectedAt: metrics?.collectedAt,
      message: volume === void 0 ? keyword.semrushCollection?.message || "\u672A\u77E5\uFF0C\u4E0D\u63090\u5904\u7406\uFF1B\u9700\u540C\u5E02\u573A\u6765\u6E90\u4E0E90\u5929\u5185\u91C7\u96C6\u65E5\u671F" : `\u6765\u6E90\u4F30\u7B97${volume}/\u6708${volume === 0 ? "\uFF0C\u5DF2\u660E\u786E\u8FD4\u56DE0\uFF0C\u533A\u522B\u4E8E\u672A\u6536\u5F55" : "\uFF1B\u4E0D\u4EE3\u8868\u53E3\u670D\u8D2D\u4E70\u91CF"}`
    },
    {
      key: "trend",
      label: "\u6709\u6548\u9700\u6C42\u8D8B\u52BF",
      status: trendStatus(),
      source: trendSource || "Google Trends / Semrush",
      collectedAt: trendScore === null ? metrics?.searchTrend?.collectedAt || keyword.trendCollectedAt : trendDate,
      message: trendEvidence
    },
    {
      key: "product",
      label: "\u53EF\u8FFD\u6EAF\u53E3\u670D\u5546\u54C1\u539F\u6587",
      status: productScore === null ? "missing" : "available",
      source: productScore === null ? void 0 : products[0]?.url,
      collectedAt: productScore === null ? void 0 : products[0]?.collectedAt,
      message: productScore === null ? "\u5F85\u8865\u539F\u6587\u6216\u6838\u9A8C\u5173\u8054\u3001\u53E3\u670D\u7528\u9014\u4E0E\u65E5\u671F\uFF1B\u4E0D\u4EE5\u5546\u54C1ID\u6216\u641C\u7D22\u610F\u56FE\u4EE3\u66FF\u8BC1\u636E" : "\u5173\u8054\u53E3\u670D\u5546\u54C1\u7684\u539F\u6587\u7EBF\u7D22\u53EF\u8FFD\u6EAF\uFF1B\u4ECD\u9700\u4EBA\u5DE5\u6838\u9A8C\u5546\u54C1\u5E02\u573A\u3001\u6807\u7B7E\u4E0E\u5B9E\u9645\u9500\u552E"
    },
    {
      key: "competition",
      label: "\u540C\u5E02\u573A\u81EA\u7136\u641C\u7D22KD",
      status: metricStatus(kd !== void 0),
      source: metrics?.source,
      collectedAt: metrics?.collectedAt,
      message: kd === void 0 ? "\u7F3A\u5C11\u6709\u6548KD\uFF1B\u5E7F\u544A\u7ADE\u4E89\u5EA6\u4E0D\u80FD\u4EE3\u66FF" : `KD ${kd}\uFF1B\u4EC5\u4F5CSEO\u53C2\u8003\uFF0C\u4E0D\u662F\u5546\u54C1\u7ADE\u4E89\u5EA6`
    }
  ];
  return {
    version: KEYWORD_MODEL_VERSION,
    assessedAt: metrics?.collectedAt || keyword.trendCollectedAt || keyword.collectedAt || keyword.updatedAt || "",
    grade,
    status,
    score,
    coverage,
    tags: [...tags],
    recommendation,
    decision,
    checks,
    dimensions
  };
}

// apps/web-antd/src/views/intelligence/trend-comparison.ts
var DAY = 864e5;
var day = (value) => Math.floor(value / DAY) * DAY;
var date = (value) => new Date(value).toISOString().slice(0, 10);
var round = (value) => Math.round(value * 10) / 10;
function monthsBefore(end, months) {
  const original = new Date(end);
  const target = new Date(
    Date.UTC(original.getUTCFullYear(), original.getUTCMonth() - months, 1)
  );
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
  ).getUTCDate();
  target.setUTCDate(Math.min(original.getUTCDate(), lastDay));
  return target.getTime();
}
function intervals(points = [], resolution = "unknown", collectedAt) {
  const valid = [
    ...new Map(
      points.filter(
        (p) => !p.isPartial && Number.isFinite(Date.parse(p.date)) && Number.isFinite(p.value) && p.value >= 0 && p.value <= 100
      ).map((p) => [day(Date.parse(p.date)), p.value])
    ).entries()
  ].toSorted((a, b) => a[0] - b[0]);
  let step = 0;
  if (resolution === "day") step = 1;
  if (resolution === "week") step = 7;
  if (!step || valid.length === 0) return [];
  const captured = Date.parse(collectedAt || "");
  const cutoff = Number.isFinite(captured) ? day(captured) : Infinity;
  return valid.map(([start, value], i) => ({
    start,
    end: Math.min(start + step * DAY, valid[i + 1]?.[0] ?? Infinity, cutoff),
    value
  })).filter((p) => p.end > p.start);
}
function compare(key, label, source, months = 0, bounds) {
  const result = {
    key,
    label,
    heat: null,
    change: null,
    currentMean: null,
    previousMean: null,
    reason: "\u7F3A\u5C11\u5B8C\u6574\u8D8B\u52BF\u65F6\u5E8F"
  };
  const lastPoint = source.at(-1);
  if (!lastPoint) return result;
  const end = bounds?.end ?? lastPoint.end;
  const start = bounds?.start ?? (months ? monthsBefore(end, months) : end - 30 * DAY);
  const previousStart = bounds?.previousStart ?? (months ? monthsBefore(end, months * 2) : start - 30 * DAY);
  if (end <= start) {
    result.reason = "\u672C\u5468\u671F\u5C1A\u65E0\u5B8C\u6574\u65E5\u6570\u636E";
    return result;
  }
  Object.assign(result, {
    start: date(start),
    end: date(end - DAY),
    previousStart: date(previousStart)
  });
  const average = (from, to) => {
    let coverage = 0;
    let total = 0;
    let first = Infinity;
    let last = -Infinity;
    const tolerance = source.some((p) => p.end - p.start > DAY) ? 7 * DAY : 0;
    for (const p of source) {
      const overlap = Math.max(
        0,
        Math.min(to, p.end) - Math.max(from, p.start)
      );
      if (!overlap) continue;
      coverage += overlap;
      total += p.value * overlap;
      first = Math.min(first, Math.max(from, p.start));
      last = Math.max(last, Math.min(to, p.end));
    }
    return coverage > 0 && coverage === last - first && coverage >= to - from - tolerance ? { mean: total / coverage } : null;
  };
  const current = average(start, end);
  if (!current) return result;
  result.currentMean = current.mean;
  result.heat = Math.round(current.mean);
  const previous = average(previousStart, bounds?.previousEnd ?? start);
  if (!previous) {
    result.reason = "\u7F3A\u5C11\u6B64\u524D\u7B49\u957F\u5468\u671F\uFF0C\u5F85\u8865\u5BF9\u6BD4";
    return result;
  }
  result.previousMean = previous.mean;
  if (previous.mean === 0) {
    result.reason = current.mean > 0 ? "\u6B64\u524D\u57FA\u671F\u4E3A0\uFF0C\u65B0\u51FA\u73B0\u4FE1\u53F7\uFF0C\u4E0D\u80FD\u8BA1\u7B97\u767E\u5206\u6BD4" : "\u57FA\u671F\u4E3A0\uFF0C\u641C\u7D22\u6837\u672C\u4E0D\u8DB3\uFF0C\u4E0D\u80FD\u8BA1\u7B97\u767E\u5206\u6BD4";
    return result;
  }
  result.change = round((current.mean - previous.mean) / previous.mean * 100);
  if (Object.is(result.change, -0)) result.change = 0;
  result.reason = "\u4E0E\u6B64\u524D\u7B49\u957F\u5468\u671F\u5E73\u5747\u70ED\u5EA6\u6BD4\u8F83";
  return result;
}
function fourPeriodComparisons(record) {
  if (record.listSummary && record.trendCalendarSummary?.length === 4)
    return record.trendCalendarSummary;
  const daily = intervals(
    record.trendDailyPoints,
    "day",
    record.trendDailyCollectedAt
  );
  const history = intervals(
    record.trendHistoryPoints,
    record.trendHistoryResolution,
    record.trendHistoryCollectedAt
  );
  const annual = intervals(
    record.trendPoints,
    record.trendResolution,
    record.trendCollectedAt
  );
  const captured = Date.parse(record.trendDailyCollectedAt || "");
  const end = Number.isFinite(captured) ? day(captured) : daily.at(-1)?.end ?? day(Date.parse(record.trendCollectedAt || (/* @__PURE__ */ new Date()).toISOString()));
  const d = new Date(end);
  const weekStart = end - (d.getUTCDay() + 6) % 7 * DAY;
  const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const priorMonth = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1);
  const long = history.length ? history : annual;
  return [
    compare("week", "\u672C\u5468", daily, 0, {
      start: weekStart,
      end,
      previousStart: weekStart - 7 * DAY,
      previousEnd: end - 7 * DAY
    }),
    compare("month", "\u672C\u6708", daily, 0, {
      start: monthStart,
      end,
      previousStart: priorMonth,
      previousEnd: Math.min(monthStart, priorMonth + end - monthStart)
    }),
    compare("quarter", "\u8FD13\u4E2A\u6708", long, 3),
    compare("halfYear", "\u8FD16\u4E2A\u6708", long, 6)
  ];
}
function trendComparisons(record) {
  if (record.listSummary && record.trendSummary?.length === 3)
    return record.trendSummary;
  const daily = intervals(
    record.trendDailyPoints,
    "day",
    record.trendDailyCollectedAt
  );
  const annual = intervals(
    record.trendPoints,
    record.trendResolution,
    record.trendCollectedAt
  );
  const history = intervals(
    record.trendHistoryPoints,
    record.trendHistoryResolution,
    record.trendHistoryCollectedAt
  );
  return [
    compare("month", "\u8FD130\u5929", daily),
    compare("halfYear", "\u8FD1\u534A\u5E74", history.length > 0 ? history : annual, 6),
    compare("year", "\u8FD1\u4E00\u5E74", history.length > 0 ? history : annual, 12)
  ];
}
function rollingTrendComparison(record, days) {
  const daily = intervals(record.trendDailyPoints, "day", record.trendDailyCollectedAt);
  const history = intervals(record.trendHistoryPoints, record.trendHistoryResolution, record.trendHistoryCollectedAt);
  const annual = intervals(record.trendPoints, record.trendResolution, record.trendCollectedAt);
  const series = days === 30 && daily.length ? daily : history.length ? history : annual;
  const captured = days === 30 && daily.length ? record.trendDailyCollectedAt : history.length ? record.trendHistoryCollectedAt : record.trendCollectedAt;
  const end = day(Date.parse(captured || ""));
  if (!Number.isFinite(end)) return compare("month", `\u8FD1${days}\u5929`, []);
  return { ...compare("month", `\u8FD1${days}\u5929`, series, 0, { start: end - days * DAY, end, previousStart: end - 2 * days * DAY, previousEnd: end - days * DAY }), collectedAt: captured };
}

// server/product-public-evidence.mjs
var publicEvidenceReasons = {
  not_publicly_provided: "\u5B98\u7F51\u672A\u516C\u5F00\u8BE5\u5B57\u6BB5",
  unsupported_product_url: "\u7F3A\u5C11\u53EF\u6838\u9A8C\u7684\u5B98\u7F51\u5546\u54C1\u94FE\u63A5",
  rate_limited: "\u5B98\u7F51\u9650\u6D41\uFF0C\u672C\u6B21\u672A\u53D6\u5F97\u5B8C\u6574\u6570\u636E",
  request_failed: "\u5B98\u7F51\u8BBF\u95EE\u5931\u8D25\uFF0C\u672C\u6B21\u672A\u53D6\u5F97\u5B8C\u6574\u6570\u636E",
  product_redirect_mismatch: "\u9875\u9762\u8DF3\u8F6C\u540E\u65E0\u6CD5\u786E\u8BA4\u4ECD\u662F\u540C\u4E00\u5546\u54C1",
  product_response_mismatch: "\u8FD4\u56DE\u9875\u9762\u4E0E\u8BF7\u6C42\u5546\u54C1\u4E0D\u4E00\u81F4",
  invalid_product_json: "\u5B98\u7F51\u5546\u54C1\u6570\u636E\u683C\u5F0F\u65E0\u6CD5\u8BC6\u522B",
  conflicting_public_values: "\u516C\u5F00\u6765\u6E90\u5B57\u6BB5\u76F8\u4E92\u51B2\u7A81\uFF0C\u9700\u6838\u5B9E",
  request_limit: "\u8BF7\u6C42\u9884\u7B97\u5DF2\u7528\u5B8C\uFF0C\u672A\u5B8C\u6210\u5B57\u6BB5\u6838\u9A8C",
  page_limit: "\u8FBE\u5230\u9875\u9762\u4E0A\u9650\uFF0C\u672A\u5B8C\u6210\u5B57\u6BB5\u6838\u9A8C",
  redirect_limit: "\u9875\u9762\u8FDE\u7EED\u8DF3\u8F6C\u8FC7\u591A\uFF0C\u672A\u5B8C\u6210\u5B57\u6BB5\u6838\u9A8C"
};
function publicEvidenceReason(reason) {
  return publicEvidenceReasons[reason] || "\u672A\u53D6\u5F97\u53EF\u6838\u9A8C\u7684\u516C\u5F00\u5B57\u6BB5";
}
function publicEvidenceStatus(reason) {
  if (reason === "not_publicly_provided") return "not_disclosed";
  if (["request_limit", "page_limit"].includes(reason)) return "budget_limited";
  if (reason === "unsupported_product_url") return "unsupported";
  if (["rate_limited", "request_failed", "product_redirect_mismatch", "product_response_mismatch", "invalid_product_json"].includes(reason)) return "failed";
  return "unverified";
}

// server/discovery-newness.mjs
var DAY2 = 864e5;
function productListingEvidence(item) {
  const listing = item.decisionData?.listing;
  if (!listing || listing.platform && listing.market) return listing;
  if (listing.provider !== "Sorftime" || item.sourceProvider !== "Sorftime" || !item.sourcePlatform || !listing.sourceMarket || listing.sourceMarket !== (item.sourceMarket || item.market) || listing.evidenceUrl !== (item.sourceUrl || item.evidenceUrl) || listing.platform && listing.platform !== item.sourcePlatform || listing.market && listing.market !== item.market) return listing;
  return { ...listing, platform: listing.platform || item.sourcePlatform, market: listing.market || item.market };
}
function validDiscoveryDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value))
    return void 0;
  if (value.length > 10 && !Number.isFinite(Date.parse(value)))
    return void 0;
  const date2 = value.slice(0, 10);
  const time = Date.parse(`${date2}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date2 ? time : void 0;
}
function discoveryDecision(item, kind, now = Date.now()) {
  const first = item.discovery?.firstSeenAt || item.firstSeenAt;
  const observed = validDiscoveryDate(first);
  const recentDiscovery = observed !== void 0 && Date.parse(first) <= now && now - observed < 8 * DAY2;
  const listing = productListingEvidence(item);
  const exposureFallback = kind === "product" && listing?.dateBasis === "exposure";
  const isProduct = kind === "product";
  const date2 = isProduct ? listing?.date : item.startDate;
  const source = isProduct ? listing?.provider : item.source;
  const collectedAt = isProduct ? listing?.collectedAt : item.lastCollectedAt;
  const evidenceUrl = isProduct ? listing?.evidenceUrl : item.evidenceUrl;
  const time = validDiscoveryDate(date2);
  const collected = Date.parse(collectedAt || "");
  let publicEvidence = false;
  try {
    const url = new URL(evidenceUrl);
    publicEvidence = ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
  } catch {
  }
  const supported = Boolean(
    source && publicEvidence && Number.isFinite(collected) && collected <= now && (!isProduct || listing.platform && listing.market === item.market)
  );
  const windowDays = isProduct ? 90 : 7;
  const known = supported && time !== void 0 && Date.parse(date2) <= Math.min(now, collected);
  const isNew = known ? Math.floor((now - time) / DAY2) <= windowDays : null;
  let label = isProduct ? "\u65B0\u54C1\u5F85\u6838\u9A8C" : "\u65B0\u5E7F\u544A\u5F85\u6838\u9A8C";
  if (isNew === true) label = isProduct ? "\u65B0\u54C1\uFF0890\u5929\u5185\uFF09" : "\u65B0\u5E7F\u544A\uFF087\u5929\u5185\uFF09";
  if (isNew === false) label = isProduct ? "\u975E\u8FD1\u671F\u65B0\u54C1" : "\u975E\u8FD1\u671F\u65B0\u5E7F\u544A";
  if (exposureFallback && known) label = isNew ? "\u8FD1\u671F\u66DD\u5149\u5546\u54C1\uFF08\u66FF\u4EE3\u4E0A\u67B6\uFF09" : "\u975E\u8FD1\u671F\u66DD\u5149\u5546\u54C1";
  return {
    version: "discovery-v1",
    isNew,
    label,
    recentDiscovery,
    windowDays,
    reason: known && exposureFallback ? `\u672A\u53D6\u5F97TikTok\u53EF\u9760\u4E0A\u67B6\u65E5\u671F\uFF0C\u4F7F\u7528Sorftime\u66DD\u5149\u65E5\u671F ${date2.slice(0, 10)} \u4F5C\u4E3A\u65B0\u54C1\u7B5B\u9009\u548C\u6392\u5E8F\u4F9D\u636E\u3002\u66DD\u5149\u65E5\u671F\u4E0D\u7B49\u4E8E\u5B9E\u9645\u4E0A\u67B6\u65E5\u671F\uFF0C\u4E5F\u4E0D\u662F\u672C\u7CFB\u7EDF\u9996\u6B21\u6293\u53D6\u65E5\u671F\u3002` : known ? `${isProduct ? "\u6765\u6E90\u4E0A\u67B6" : "\u5E73\u53F0\u6295\u653E\u5F00\u59CB"}\u65E5\u671F ${date2.slice(0, 10)}\uFF0C${isNew ? "\u5728" : "\u8D85\u8FC7"}${windowDays}\u5929\u7A97\u53E3\uFF1B${isProduct ? "\u4E0D\u7B49\u540C\u4E8E\u54C1\u724C\u9996\u53D1" : "\u6309\u5E7F\u544AID\u5224\u65AD\uFF0C\u4E0D\u5C06\u540C\u7D20\u6750\u590D\u7528\u5408\u5E76"}\u3002` : "\u7F3A\u5C11\u53EF\u6838\u9A8C\u7684\u6765\u6E90\u65E5\u671F\u6216\u6765\u6E90\u4F9D\u636E\uFF1B\u7CFB\u7EDF\u9996\u6B21\u53D1\u73B0\u4E0D\u80FD\u8BC1\u660E\u521A\u4E0A\u5E02\u6216\u521A\u5F00\u59CB\u6295\u653E\u3002",
    source: source || "",
    evidenceDate: known ? date2.slice(0, 10) : "",
    evidenceUrl: evidenceUrl || "",
    evaluatedAt: new Date(now).toISOString()
  };
}

// apps/web-antd/src/views/intelligence/core-list-metrics.ts
var DAY3 = 864e5;
var validNumber = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
var zones = {
  VN: "Asia/Ho_Chi_Minh",
  US: "America/New_York",
  MX: "America/Mexico_City"
};
var meaningful = (v) => !!v && !/^(平台未返回|未识别|待识别|待补充|未知|暂无|未采集|待核验)/.test(v);
var isoDay = (v) => new Date(v).toISOString().slice(0, 10);
function marketDay(at, market) {
  if (!Number.isFinite(Date.parse(at))) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: zones[market] || "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date(at));
}
function rollingWindow(at, market, days) {
  const end = marketDay(at, market);
  const n = Date.parse(`${end}T00:00:00Z`);
  return {
    start: Number.isFinite(n) ? isoDay(n - days * DAY3) : "",
    end,
    timezone: zones[market] || "UTC"
  };
}
function missingStatus(status, message = "") {
  if (status === "not_started") return "not_started";
  const s = `${status || ""} ${message}`;
  if (/budget|limit|截断|预算|上限/i.test(s)) return "budget_limited";
  if (/unsupported|不支持|未开放/i.test(s)) return "unsupported";
  if (/failed|error|失败|错误/i.test(s)) return "failed";
  if (/empty|not.indexed|未收录|无数据/i.test(s)) return "not_indexed";
  if (/pending|queued|running|积累|等待/i.test(s)) return "accumulating";
  return "unverified";
}
function metric(record, key, label, value, unit, meta = {}) {
  const available = value !== null && value !== void 0 && value !== "";
  return {
    key,
    label,
    value: available ? value : null,
    unit,
    market: record.market,
    source: "\u6765\u6E90\u672A\u8BB0\u5F55",
    platform: "",
    period: "\u6765\u6E90\u672A\u63D0\u4F9B\u7EDF\u8BA1\u5468\u671F",
    timezone: zones[record.market] || "UTC",
    collectedAt: "",
    evidenceUrl: "",
    nature: "unknown",
    status: available ? "available" : "unverified",
    reason: available ? "" : "\u6765\u6E90\u672A\u63D0\u4F9B\u8BE5\u5B57\u6BB5",
    ...meta
  };
}
function productMeta(p) {
  return {
    source: p.sourceProvider || (p.siteId ? "\u5B98\u7F51\u516C\u5F00\u8BE6\u60C5" : "\u6765\u6E90\u672A\u8BB0\u5F55"),
    platform: p.sourcePlatform || "",
    collectedAt: p.sourceMetrics?.collectedAt || p.sourceContent?.collectedAt || p.lastCollectedAt || "",
    evidenceUrl: p.evidenceUrl || p.sourceUrl || "",
    nature: p.sourceProvider === "Sorftime" ? "third_party_estimate" : "platform_display"
  };
}
function productSales(p, days) {
  const meta = productMeta(p);
  const anchor = meta.collectedAt || "";
  const bounds = rollingWindow(anchor, p.market, days);
  let sales = metric(p, "sales", `\u8FD1${days}\u5929\u552E\u51FA\u4EF6\u6570`, null, "\u4EF6", {
    ...meta,
    ...bounds,
    period: `${days}\u4E2A\u5B8C\u6574\u5E02\u573A\u65E5 [\u8D77,\u6B62)`,
    status: "accumulating",
    reason: "\u6CA1\u6709\u8986\u76D6\u5B8C\u6574\u7A97\u53E3\u7684\u540C\u53E3\u5F84\u9500\u91CF\uFF1B\u5386\u53F2\u9700\u79EF\u7D2F\u6216\u6765\u6E90\u63D0\u4F9B"
  });
  for (const s of p.decisionData?.series || []) {
    if (s.metric !== "sales_volume" || s.market !== p.market || s.productId !== p.sourceProductId || s.platform !== p.sourcePlatform)
      continue;
    const points = s.points.filter(
      (v) => !v.partial && validNumber(v.value) && Number.isFinite(Date.parse(v.start)) && Number.isFinite(Date.parse(v.end)) && v.end >= v.start
    ).toSorted((a, b) => a.start.localeCompare(b.start));
    let cursor = bounds.start;
    let total = 0;
    for (const point of points) {
      const next = isoDay(Date.parse(`${point.end}T00:00:00Z`) + DAY3);
      if (point.start !== cursor || next > bounds.end) continue;
      total += point.value;
      cursor = next;
    }
    if (cursor === bounds.end && bounds.start) {
      sales = {
        ...sales,
        value: total,
        status: "available",
        reason: s.basis || "\u5B8C\u6574\u6765\u6E90\u533A\u95F4\u76F8\u52A0\uFF1B\u4E0D\u662F\u8BA2\u5355\u6570",
        source: s.provider,
        platform: s.platform,
        nature: "third_party_estimate",
        collectedAt: s.collectedAt,
        evidenceUrl: s.evidenceUrl || ""
      };
      break;
    }
  }
  if (sales.value === null) {
    const history = p.coreEvidence?.history || [];
    const sameScope = history.filter(
      (s) => s.market === p.market && s.scope === p.sourceProductId && s.source === meta.source && s.platform === meta.platform && validNumber(s.sold) && s.soldPrecision === "exact"
    );
    const midnight = (at) => new Intl.DateTimeFormat("en-GB", {
      timeZone: zones[p.market] || "UTC",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23"
    }).format(new Date(at)) === "00:00:00";
    const first = sameScope.find(
      (s) => marketDay(s.at, p.market) === bounds.start && midnight(s.at)
    );
    const last = sameScope.findLast(
      (s) => marketDay(s.at, p.market) === bounds.end && midnight(s.at)
    );
    if (first && last) {
      const between = sameScope.filter(
        (s) => s.at >= first.at && s.at <= last.at
      );
      const reset = between.some(
        (s, i) => s.sold < (between[i - 1]?.sold ?? s.sold)
      );
      const dates = { start: first.at, end: last.at, collectedAt: last.at };
      sales = reset ? { ...sales, reason: "\u7D2F\u8BA1\u8BA1\u6570\u53D1\u751F\u56DE\u9000\u6216\u91CD\u7F6E\uFF0C\u4E0D\u80FD\u8BA1\u7B97\u9500\u91CF" } : {
        ...sales,
        ...dates,
        label: `\u8FD1${days}\u5929\u5C55\u793A\u5DF2\u552E\u589E\u91CF`,
        value: last.sold - first.sold,
        status: "available",
        nature: "snapshot_delta",
        period: `${days}\u4E2A\u5B8C\u6574\u5E02\u573A\u65E5\u7684\u5348\u591C\u8FB9\u754C\u5FEB\u7167`,
        reason: "\u540C\u5546\u54C1\u540C\u6765\u6E90\u7D2F\u8BA1\u5C55\u793A\u5DEE\u503C\uFF1B\u672A\u89C2\u5BDF\u5230\u56DE\u9000\uFF0C\u975E\u51C0\u6210\u4EA4\uFF0C\u65E0\u8BA2\u5355\u6570\u636E"
      };
    }
  }
  const completion = p.dataCompletion?.trend_AsinSalesVolume;
  if (sales.value === null && completion)
    sales = {
      ...sales,
      status: ["collected", "completed", "done"].includes(completion.status) ? "accumulating" : missingStatus(completion.status, completion.message),
      reason: `${completion.message}\uFF1B${sales.reason}`
    };
  const daily = metric(
    p,
    "dailySales",
    `\u65E5\u5747\u4EF6\u6570\uFF08${days}\u5929\uFF09`,
    typeof sales.value === "number" ? Math.round(sales.value / days * 100) / 100 : null,
    "\u4EF6/\u5929",
    {
      ...sales,
      key: "dailySales",
      label: `\u65E5\u5747\u4EF6\u6570\uFF08${days}\u5929\uFF09`,
      unit: "\u4EF6/\u5929",
      value: typeof sales.value === "number" ? Math.round(sales.value / days * 100) / 100 : null
    }
  );
  return [sales, daily];
}
function productMetrics(p, days, context = {}) {
  const meta = productMeta(p);
  const sm = p.sourceMetrics;
  const fieldTime = (key) => p.coreEvidence?.fieldUpdatedAt?.[key] || meta.collectedAt;
  const fx = context.fx || p.coreEvidence?.fx;
  const price = p.price > 0 || p.collectionFields?.includes("price") ? p.price : null;
  const rate = p.currency === "USD" ? 1 : fx?.rates[p.currency];
  const usd = price !== null && rate && rate > 0 ? Math.round(price / rate * 100) / 100 : null;
  let usdReason = `\u539F\u5E01\u4FDD\u7559\uFF1B\u6C47\u7387\u65E5 ${fx?.date || "USD\u540C\u5E01\u79CD"}\uFF0C\u975E\u5386\u53F2\u4EF7\u683C\u6362\u7B97`;
  if (usd === null)
    usdReason = price === null ? "\u672A\u83B7\u53D6\u539F\u5E01\u4EF7\u683C" : "\u672A\u83B7\u53D6\u6709\u6765\u6E90\u4E0E\u65E5\u671F\u7684\u6C47\u7387";
  let sellingNature = p.benefitEvidence ? "ai_summary" : "unknown";
  if (p.sourceContent?.sellingPoints?.length) sellingNature = "brand_claim";
  const sold = sm?.soldCount;
  const raw = sm?.soldRaw;
  const listing = discoveryDecision(p, "product");
  const publicEvidence = p.publicDataEvidence;
  const publicCompletion = p.dataCompletion?.public_detail;
  const missingPublicMetric = (field) => {
    const evidence = publicEvidence?.[field];
    if (publicCompletion && [
      "cancelled",
      "failed",
      "queued",
      "running",
      "unknown",
      "unsupported"
    ].includes(publicCompletion.status) && (!publicEvidence || Date.parse(publicCompletion.at || "") >= Date.parse(publicEvidence.checkedAt)))
      return {
        status: missingStatus(
          publicCompletion.status,
          publicCompletion.message
        ),
        reason: publicCompletion.message,
        collectedAt: publicCompletion.at || ""
      };
    return evidence ? {
      status: publicEvidenceStatus(evidence.reason),
      reason: publicEvidenceReason(evidence.reason),
      collectedAt: publicEvidence.checkedAt
    } : {};
  };
  const result = [
    ...productSales(p, days),
    metric(p, "listingDate", p.decisionData?.listing?.dateBasis === "exposure" ? "\u66DD\u5149\u65E5\u671F\uFF08\u66FF\u4EE3\u4E0A\u67B6\uFF09" : "\u5546\u54C1\u4E0A\u67B6\u65F6\u95F4", listing.evidenceDate || null, "", {
      ...meta,
      source: listing.source || "\u6765\u6E90\u672A\u8BB0\u5F55",
      platform: p.decisionData?.listing?.platform || "",
      nature: "platform_display",
      collectedAt: p.decisionData?.listing?.collectedAt || "",
      evidenceUrl: listing.evidenceUrl,
      period: p.decisionData?.listing?.dateBasis === "exposure" ? "Sorftime\u66DD\u5149\u65E5\u671F\uFF08\u66FF\u4EE3\u4E0A\u67B6\uFF09" : "\u6765\u6E90\u4E0A\u67B6\u65E5\u671F",
      reason: listing.reason + (p.decisionData?.listing?.sourceField ? " \u6765\u6E90\u5B57\u6BB5\uFF1A" + p.decisionData.listing.sourceField : ""),
      ...!listing.evidenceDate ? missingPublicMetric("listing") : {}
    }),
    metric(
      p,
      "cumulativeSold",
      validNumber(sm?.monthlySales) ? "\u6765\u6E90\u6708\u9500\u91CF" : sm?.soldPeriod === "unspecified" ? "\u5B98\u7F51\u5C55\u793A\u9500\u91CF" : sm?.soldProvider ? "\u5B98\u7F51\u7D2F\u8BA1\u5C55\u793A\u5DF2\u552E" : "\u5E73\u53F0\u7D2F\u8BA1\u5C55\u793A\u5DF2\u552E",
      validNumber(sm?.monthlySales) ? sm.monthlySales : raw || (validNumber(sold) ? sold : null),
      "\u4EF6",
      {
        ...meta,
        source: sm?.soldProvider || meta.source,
        platform: sm?.soldPlatform || meta.platform,
        evidenceUrl: sm?.soldEvidenceUrl || meta.evidenceUrl,
        collectedAt: sm?.soldCollectedAt || meta.collectedAt,
        period: validNumber(sm?.monthlySales) ? "\u6765\u6E90\u6708\u5EA6\u53E3\u5F84" : sm?.soldPeriod === "unspecified" ? "\u5B98\u7F51\u5C55\u793A\uFF1B\u7EDF\u8BA1\u5468\u671F\u672A\u660E\u786E\uFF1B\u5F53\u524D\u5FEB\u7167" : "\u7D2F\u8BA1\u8D77\u7B97\u65E5\u672A\u77E5\uFF1B\u5F53\u524D\u5FEB\u7167",
        precision: sm?.soldPrecision || "\u672A\u77E5",
        reason: validNumber(sm?.monthlySales) ? "\u6765\u6E90\u62A5\u544A\u6708\u9500\u91CF\uFF1BAmazon\u4E3A\u7B2C\u4E09\u65B9\u4F30\u7B97" : raw || validNumber(sold) ? (sm?.soldPeriod === "unspecified" ? "\u4FDD\u7559\u5B98\u7F51\u5C55\u793A\u539F\u6587\u53CA\u52A0\u53F7\uFF0C\u4E0D\u63A8\u7B97\u7CBE\u786E\u9500\u91CF\u6216\u5468\u671F\u9500\u91CF" : "\u7D2F\u8BA1\u5C55\u793A\u4E0D\u7B49\u4E8E\u5468\u671F\u9500\u91CF\u6216\u51C0\u6210\u4EA4") + (sm?.soldSourceField ? "\uFF1B\u6765\u6E90\u5B57\u6BB5\uFF1A" + sm.soldSourceField : "") : "\u6765\u6E90\u672A\u8FD4\u56DE\u660E\u786E\u7684\u7D2F\u8BA1\u552E\u51FA\u4EF6\u6570",
        ...!validNumber(sm?.monthlySales) && !raw && !validNumber(sold) ? missingPublicMetric("sold") : {}
      }
    ),
    metric(
      p,
      "reportedOrders",
      "\u6765\u6E90\u62A5\u544A\u8BA2\u5355\u6570",
      validNumber(sm?.orderCount) ? sm.orderCount : null,
      "\u8BA2\u5355",
      {
        ...meta,
        collectedAt: fieldTime("orderCount"),
        period: "\u6765\u6E90\u672A\u63D0\u4F9B\u7EDF\u8BA1\u5468\u671F\uFF1B\u4E0D\u8BA1\u7B97\u65E5\u5747",
        reason: "\u4EC5\u660E\u786E\u7684\u8BA2\u5355\u5B57\u6BB5\uFF0C\u4E0D\u7528\u552E\u51FA\u4EF6\u6570\u66FF\u4EE3"
      }
    ),
    metric(p, "priceUsd", "\u7F8E\u5143\u5BF9\u6BD4\u4EF7", usd, "USD", {
      ...meta,
      collectedAt: fieldTime("price"),
      nature: p.currency === "USD" ? meta.nature : "third_party_estimate",
      period: "\u5F53\u524D\u62A5\u4EF7\uFF1B\u672A\u7EDF\u4E00\u7A0E\u8D39/\u8FD0\u8D39\u53CA\u53D8\u4F53",
      source: p.currency === "USD" ? meta.source : `${meta.source}\uFF1B\u6C47\u7387 ${fx?.source || "\u672A\u83B7\u53D6"}`,
      reason: usdReason,
      precision: fx ? `1 USD = ${rate} ${p.currency}` : void 0
    }),
    metric(
      p,
      "priceOriginal",
      p.priceEvidence?.kind === "discount" ? "\u539F\u5E01\u4EF7\u683C\uFF08\u6298\u540E\u4EF7\uFF09" : "\u539F\u5E01\u4EF7\u683C",
      price,
      p.currency,
      {
        ...meta,
        collectedAt: fieldTime("price"),
        period: "\u5F53\u524D\u62A5\u4EF7\uFF1B\u7A0E\u8D39/\u8FD0\u8D39\u662F\u5426\u5305\u542B\u672A\u77E5",
        ...price === null && p.catalogEvidenceUrl?.includes("westmonth.com") ? {
          reason: "\u897F\u4E4B\u6708\u63A5\u53E3\u672A\u8FD4\u56DE\u6298\u540E\u4EF7\uFF0C\u8BF7\u5728\u6570\u636E\u6E90\u4E0E\u8BBE\u7F6E\u68C0\u67E5\u767B\u5F55\u4F1A\u8BDD\u540E\u8865\u5168\u5546\u54C1",
          status: "not_disclosed"
        } : {},
        ...p.priceEvidence?.kind === "discount" ? {
          source: p.priceEvidence.provider,
          collectedAt: p.priceEvidence.collectedAt,
          evidenceUrl: p.priceEvidence.evidenceUrl,
          reason: "\u91C7\u7528\u5B98\u7F51\u6298\u540E\u4EF7\uFF1B\u6307\u5BFC\u4EF7\u4E0D\u4F5C\u4E3A\u5F53\u524D\u4EF7\u683C"
        } : {}
      }
    ),
    metric(
      p,
      "spec",
      "\u89C4\u683C / \u5242\u578B",
      meaningful(p.size) ? `${p.sizeZh || p.size} / ${p.formZh || p.form}` : null,
      "\u539F\u6587",
      {
        ...meta,
        collectedAt: fieldTime("size"),
        originalValue: p.sizeZh || p.formZh ? `${p.size} / ${p.form}` : "",
        nature: "platform_display",
        period: "\u5F53\u524D\u5546\u54C1\u6807\u7B7E"
      }
    ),
    metric(
      p,
      "ingredients",
      "\u6210\u5206",
      meaningful(p.ingredient) ? p.ingredientZh || p.ingredient : null,
      "\u539F\u6587",
      {
        ...meta,
        collectedAt: fieldTime("ingredient"),
        originalValue: p.ingredientZh ? p.ingredient : "",
        reason: "\u4ECE\u5546\u54C1\u6807\u9898\u3001\u63CF\u8FF0\u6216\u8BE6\u60C5\u63D0\u53D6\u7684\u6210\u5206",
        nature: p.collectionFields?.includes("ingredients") || p.formula?.status === "verified" ? "platform_display" : "unknown",
        period: "\u5F53\u524D\u5546\u54C1\u6807\u7B7E"
      }
    ),
    metric(p, "claim", "\u54C1\u724C\u529F\u6548\u5BA3\u79F0", p.claimZh || p.claim || null, "\u6587\u672C", {
      ...meta,
      collectedAt: fieldTime("claim"),
      originalValue: p.claimZh ? p.claim : "",
      nature: "brand_claim",
      period: "\u5F53\u524D\u54C1\u724C\u63CF\u8FF0",
      reason: p.claim ? "\u54C1\u724C\u8868\u8FF0\uFF0C\u4E0D\u4EE3\u8868\u5DF2\u9A8C\u8BC1\u7597\u6548" : "\u672A\u83B7\u53D6\u54C1\u724C\u5BA3\u79F0"
    }),
    metric(
      p,
      "sellingPoints",
      "\u5356\u70B9",
      p.benefitsZh?.join("\uFF1B") || p.sourceContent?.sellingPoints?.join("\uFF1B") || p.benefits?.join("\uFF1B") || null,
      "\u6587\u672C",
      {
        ...meta,
        collectedAt: fieldTime("benefits"),
        originalValue: p.benefitsZh?.length ? p.benefits?.join("\uFF1B") : "",
        nature: sellingNature,
        period: "\u5F53\u524D\u5546\u54C1\u63CF\u8FF0",
        reason: p.sourceContent?.sellingPoints?.length ? "\u6765\u6E90\u660E\u786E\u8FD4\u56DE\u7684\u5356\u70B9\u539F\u6587\uFF0C\u4E0D\u4EE3\u8868\u7597\u6548\u9A8C\u8BC1" : p.benefitEvidence || "\u672A\u8BB0\u5F55\u5F52\u7EB3\u4F9D\u636E"
      }
    )
  ];
  for (const s of p.decisionData?.series || []) {
    if (s.metric !== "sales_volume" || s.market !== p.market) continue;
    const v = s.points.findLast((v2) => !v2.partial);
    if (v)
      result.push(
        metric(p, "sourceSales", "\u6765\u6E90\u539F\u59CB\u5468\u671F\u9500\u91CF", v.value, "\u4EF6", {
          ...meta,
          source: s.provider,
          nature: "third_party_estimate",
          start: v.start,
          end: v.end,
          period: s.period,
          collectedAt: s.collectedAt,
          reason: s.basis || "\u4FDD\u7559\u539F\u59CB\u7A97\u53E3\uFF0C\u4E0D\u7B49\u540C\u8FD130\u5929"
        })
      );
  }
  const snapshots = (p.coreEvidence?.history || []).filter(
    (s) => s.market === p.market && s.scope === p.sourceProductId && s.source === meta.source && s.soldPrecision === "exact" && validNumber(s.sold)
  );
  const a = snapshots[0];
  const b = snapshots.at(-1);
  if (a && b && a.at !== b.at) {
    const reset = snapshots.some(
      (s, i) => s.sold < (snapshots[i - 1]?.sold ?? s.sold)
    );
    const elapsed = (Date.parse(b.at) - Date.parse(a.at)) / DAY3;
    result.push(
      metric(
        p,
        "observedDelta",
        "\u5B9E\u9645\u89C2\u5BDF\u533A\u95F4\u5C55\u793A\u5DF2\u552E\u589E\u91CF",
        reset ? null : b.sold - a.sold,
        "\u4EF6",
        {
          ...meta,
          nature: "snapshot_delta",
          start: a.at,
          end: b.at,
          period: `\u5B9E\u9645\u89C2\u5BDF${Math.round(elapsed * 100) / 100}\u5929`,
          status: reset ? "unverified" : "available",
          reason: reset ? "\u8BA1\u6570\u56DE\u9000/\u91CD\u7F6E\uFF0C\u589E\u91CF\u65E0\u6548" : "\u9996\u5C3E\u5C55\u793A\u5DEE\u503C\uFF0C\u975E\u51C0\u6210\u4EA4\uFF0C\u4E0D\u5916\u63A8\u4E3A30/90/180/365\u5929\u9500\u91CF"
        }
      )
    );
  }
  if (validNumber(sm?.monthlySales))
    result.push(
      metric(
        p,
        "reportedMonthlySales",
        "\u6765\u6E90\u62A5\u544A\u6708\u9500\u91CF",
        sm.monthlySales,
        "\u4EF6",
        {
          ...meta,
          nature: "third_party_estimate",
          period: "\u6765\u6E90\u6708\u5EA6\u53E3\u5F84\uFF1B\u8D77\u6B62\u65E5\u672A\u63D0\u4F9B",
          reason: "\u4E0D\u80FD\u76F4\u63A5\u5F53\u4F5C\u8FD130\u5929\u9500\u91CF"
        }
      )
    );
  const unclassifiedSales = sm?.unclassifiedSales || (p.sourcePlatform === "TikTok Shop" && validNumber(sm?.reportedSales) && !validNumber(sm?.soldCount) ? String(sm.reportedSales) : "");
  if (unclassifiedSales)
    result.push(
      metric(
        p,
        "unclassifiedSales",
        "\u6765\u6E90\u9500\u552E\u5B57\u6BB5\uFF08\u53E3\u5F84\u672A\u77E5\uFF09",
        unclassifiedSales,
        "\u672A\u786E\u8BA4",
        {
          ...meta,
          nature: "unknown",
          period: "\u7EDF\u8BA1\u7A97\u53E3\u672A\u77E5",
          reason: "\u4E0A\u6E38sales\u6216\u65E7reportedSales\u672A\u4FDD\u7559\u53EF\u6838\u9A8C\u7684\u7D2F\u8BA1/\u5468\u671F/\u4EF6\u6570/\u8BA2\u5355\u53E3\u5F84\uFF0C\u672A\u53C2\u4E0E\u8BA1\u7B97"
        }
      )
    );
  return result;
}
function siteMetrics(s, context = {}) {
  const m = s.metrics?.market === s.market ? s.metrics : void 0;
  const meta = {
    source: m?.source || "Semrush MCP",
    collectedAt: m?.collectedAt || "",
    evidenceUrl: s.evidenceUrl || `https://${s.domain}`,
    nature: "third_party_estimate",
    platform: "Google\u641C\u7D22",
    period: m?.period || "\u6765\u6E90\u6708\u5EA6\u641C\u7D22\u4F30\u7B97\uFF1B\u8D77\u6B62\u65E5\u672A\u63D0\u4F9B",
    status: missingStatus(s.metricsStatus, s.metricsMessage),
    reason: s.metricsMessage || "\u5C1A\u672A\u83B7\u53D6\u8BE5\u5E02\u573A\u7684\u6765\u6E90\u6307\u6807"
  };
  const entries = [
    ["organicTraffic", "\u81EA\u7136\u641C\u7D22\u6D41\u91CF\u4F30\u7B97", m?.organicTraffic, "\u6B21/\u6708\uFF08\u4F30\u7B97\uFF09"],
    ["paidTraffic", "\u4ED8\u8D39\u641C\u7D22\u6D41\u91CF\u4F30\u7B97", m?.paidTraffic, "\u6B21/\u6708\uFF08\u4F30\u7B97\uFF09"],
    ["organicKeywords", "\u81EA\u7136\u641C\u7D22\u5173\u952E\u8BCD\u8986\u76D6", m?.organicKeywords, "\u8BCD"],
    ["paidKeywords", "\u4ED8\u8D39\u641C\u7D22\u5173\u952E\u8BCD\u8986\u76D6", m?.paidKeywords, "\u8BCD"]
  ];
  const result = entries.map(
    ([key, label, v, unit]) => metric(s, key, label, validNumber(v) ? v : null, unit, {
      ...meta,
      ...validNumber(v) ? {
        status: "available",
        reason: key === "paidTraffic" ? "\u4ED8\u8D39\u641C\u7D22\uFF0C\u4E0D\u662FFB/TK\u5E7F\u544A\u6D41\u91CF" : "\u76EE\u6807\u5E02\u573A\u641C\u7D22\u4F30\u7B97\uFF0C\u4E0D\u662F\u5168\u7AD9\u8BBF\u95EE\u91CF"
      } : {}
    })
  );
  const history = s.coreEvidence?.history || [];
  const comparable = history.filter(
    (h) => h.market === s.market && h.source === m?.source && validNumber(h.organicTraffic)
  );
  const a = comparable.at(-2);
  const b = comparable.at(-1);
  result.push(
    metric(
      s,
      "trafficChange",
      "\u81EA\u7136\u641C\u7D22\u6D41\u91CF\u5FEB\u7167\u53D8\u5316",
      a && b ? b.organicTraffic - a.organicTraffic : null,
      "\u4F30\u7B97\u6B21\u6570\u5DEE",
      {
        ...meta,
        status: a && b ? "available" : "accumulating",
        nature: "snapshot_delta",
        start: a?.at,
        end: b?.at,
        period: a && b ? "\u76F8\u90BB\u6765\u6E90\u5FEB\u7167\uFF0C\u975E\u56FA\u5B9A\u5468\u671F\u589E\u957F\u7387" : "\u5F85\u79EF\u7D2F\u53EF\u6BD4\u5FEB\u7167",
        reason: a && b ? "\u540C\u6765\u6E90\u540C\u5E02\u573A\u641C\u7D22\u4F30\u7B97\u53D8\u5316\uFF0C\u975E\u5B9E\u9645\u8BBF\u95EE\u91CF\u589E\u957F" : "\u7F3A\u5C11\u4E24\u4E2A\u540C\u5E02\u573A\u540C\u6765\u6E90\u5FEB\u7167"
      }
    )
  );
  const ads = (context.complete === false ? void 0 : context.ads)?.filter(
    (a2) => a2.market === s.market && a2.siteIds?.includes(s.id)
  );
  const products = (context.complete === false ? void 0 : context.products)?.filter((p) => p.market === s.market && p.siteId === s.id);
  const observed = {
    ...meta,
    source: "\u7CFB\u7EDF\u5173\u8054\u8BB0\u5F55",
    nature: "system_observation",
    period: "\u5F53\u524D\u5DF2\u4FDD\u5B58\u8BB0\u5F55",
    collectedAt: s.lastCollectedAt || m?.collectedAt || ""
  };
  const related = s.coreSummary?.related;
  const adCount = related?.ads ?? ads?.length;
  const productCount = related?.products ?? products?.length;
  result.push(
    metric(s, "linkedAds", "\u5173\u8054\u5E7F\u544A", adCount ?? null, "\u6761\u5DF2\u4FDD\u5B58", {
      ...observed,
      status: adCount !== void 0 ? "available" : "unverified",
      reason: "\u89C2\u5BDF\u6570\u91CF\u4E0D\u4EE3\u8868\u76C8\u5229\u6216\u5168\u91CF\u6295\u653E"
    }),
    metric(s, "linkedProducts", "\u5546\u54C1\u8986\u76D6", productCount ?? null, "\u4EF6\u5DF2\u4FDD\u5B58", {
      ...observed,
      status: productCount !== void 0 ? "available" : "unverified",
      reason: "\u5DF2\u4FDD\u5B58\u5546\u54C1\u8986\u76D6\uFF0C\u4E0D\u662F\u5168\u7AD9\u5546\u54C1\u603B\u6570"
    })
  );
  const uses = [];
  if (related?.hasIngredients ?? products?.some((p) => meaningful(p.ingredient)))
    uses.push("\u914D\u65B9\u53C2\u8003\uFF1A\u6709\u5173\u8054\u5546\u54C1\u6210\u5206\u539F\u6587");
  if (related?.hasPrices ?? products?.some((p) => p.price > 0))
    uses.push("\u4EF7\u683C\u53C2\u8003\uFF1A\u6709\u516C\u5F00\u5546\u54C1\u62A5\u4EF7");
  if (related?.hasCreatives ?? ads?.some((a2) => a2.imageUrls?.length || a2.videoUrls?.length))
    uses.push("\u7D20\u6750\u53C2\u8003\uFF1A\u6709\u53EF\u56DE\u67E5\u5173\u8054\u5E7F\u544A");
  if (s.evidenceUrl || s.domain) uses.push("\u843D\u5730\u9875\u53C2\u8003\uFF1A\u6709\u516C\u5F00\u7AD9\u70B9\u94FE\u63A5");
  uses.push("\u9500\u552E\u53C2\u8003\u5F85\u8BC1\u5B9E\uFF1A\u65E0\u6388\u6743\u7ECF\u8425\u6570\u636E");
  result.push(
    metric(s, "referenceUse", "\u53C2\u8003\u7528\u9014\u53CA\u4F9D\u636E", uses.join("\uFF1B"), "\u7528\u9014", {
      ...observed,
      status: "available",
      reason: "\u7528\u9014\u4E0D\u4EE3\u8868\u7ECF\u8425\u7EE9\u6548\u6216\u5229\u6DA6"
    })
  );
  for (const [key, label, unit] of [
    ["visits", "\u5168\u7AD9\u8BBF\u95EE\u91CF", "\u6B21"],
    ["revenue", "\u5B9E\u9645\u8425\u6536", "\u91D1\u989D"],
    ["conversion", "\u5B9E\u9645\u8F6C\u5316\u7387", "%"],
    ["roas", "\u5B9E\u9645ROAS", "\u500D"]
  ])
    result.push(
      metric(s, key, label, null, unit, {
        ...meta,
        status: "unsupported",
        reason: "\u5F53\u524D\u6765\u6E90\u672A\u63D0\u4F9B\u6388\u6743\u7684\u5168\u7AD9\u5206\u6790\u6216\u7ECF\u8425\u6570\u636E"
      })
    );
  return result;
}
function adMetrics(a, context = {}) {
  const meta = {
    source: a.source || "\u6765\u6E90\u672A\u8BB0\u5F55",
    platform: a.platform,
    collectedAt: a.lastCollectedAt || "",
    evidenceUrl: a.evidenceUrl || "",
    nature: "platform_display",
    period: "\u5F53\u524D\u6765\u6E90\u8BB0\u5F55"
  };
  const result = [
    metric(
      a,
      "status",
      "\u5E7F\u544A\u72B6\u6001",
      a.status === "\u672A\u77E5" ? null : a.status,
      "\u72B6\u6001",
      meta
    ),
    metric(a, "startDate", "\u5E73\u53F0\u5F00\u59CB\u65E5\u671F", a.startDate || null, "\u65E5\u671F", meta),
    metric(a, "firstObserved", "\u7CFB\u7EDF\u9996\u6B21\u89C2\u5BDF", a.firstSeenAt || null, "\u65F6\u95F4", {
      ...meta,
      source: "\u7CFB\u7EDF\u91C7\u96C6\u65E5\u5FD7",
      nature: "system_observation"
    }),
    metric(
      a,
      "lastObserved",
      "\u7CFB\u7EDF\u6700\u8FD1\u89C2\u5BDF",
      a.lastCollectedAt || null,
      "\u65F6\u95F4",
      {
        ...meta,
        source: "\u7CFB\u7EDF\u91C7\u96C6\u65E5\u5FD7",
        nature: "system_observation",
        reason: "\u9996\u5C3E\u8DE8\u5EA6\u4E0D\u4EE3\u8868\u8FDE\u7EED\u5728\u6295"
      }
    ),
    metric(
      a,
      "creative",
      "\u7D20\u6750\u4E0E\u5F62\u5F0F",
      [a.format, ...a.imageUrls || [], ...a.videoUrls || []].filter(Boolean).join("\uFF1B") || null,
      "\u7D20\u6750\u94FE\u63A5",
      meta
    ),
    metric(
      a,
      "sellingPoints",
      "\u7D20\u6750\u5356\u70B9\u4E2D\u6587",
      a.sellingPointZh || null,
      "\u4E2D\u6587\u8BD1\u6587",
      { ...meta, nature: "brand_claim", reason: a.sellingPointZh ? "\u5E7F\u544A\u4E3B\u539F\u6587\u7684\u4E2D\u6587\u8BD1\u6587\uFF0C\u4E0D\u4EE3\u8868\u7597\u6548\u5DF2\u9A8C\u8BC1\uFF1B\u539F\u6587\u89C1\u5E7F\u544A\u8BE6\u60C5" : "\u5C1A\u65E0\u7ECF\u6765\u6E90\u6838\u5BF9\u7684\u4E2D\u6587\u8BD1\u6587\uFF0C\u53EF\u9009\u4E2D\u5E7F\u544A\u4F7F\u7528AI\u6574\u7406\u5B57\u6BB5" }
    ),
    metric(
      a,
      "advertiser",
      "\u5E7F\u544A\u4E3B",
      [a.brand, a.pageId].filter(Boolean).join(" / ") || null,
      "\u540D\u79F0 / ID",
      meta
    ),
    metric(
      a,
      "linkedProducts",
      "\u5173\u8054\u5546\u54C1",
      a.productId ? context.products?.find((p) => p.id === a.productId)?.title || a.productId : null,
      "\u5546\u54C1",
      {
        ...meta,
        nature: "system_observation",
        reason: a.productId ? "\u4FDD\u5B58\u7684\u5546\u54C1\u5173\u8054\uFF1B\u9700\u56DE\u67E5\u843D\u5730\u8BC1\u636E" : "\u6CA1\u6709\u7CBE\u786E\u5546\u54C1\u843D\u5730\u94FE\u63A5\uFF0C\u4E0D\u6309\u540C\u6807\u9898\u81EA\u52A8\u5173\u8054"
      }
    ),
    metric(
      a,
      "landingPages",
      "\u843D\u5730\u9875",
      a.landingUrls?.join("\uFF1B") || null,
      "URL",
      meta
    ),
    metric(
      a,
      "linkedSites",
      "\u5173\u8054\u7AD9\u70B9",
      a.siteIds?.map((id) => context.sites?.find((s) => s.id === id)?.domain || id).join("\uFF1B") || null,
      "\u7AD9\u70B9",
      { ...meta, nature: "system_observation" }
    )
  ];
  const history = a.coreEvidence?.history || [];
  result.push(
    metric(
      a,
      "observations",
      "\u6709\u6548\u89C2\u5BDF\u6B21\u6570",
      a.coreEvidence?.historyCount ?? (history.length > 0 ? history.length : null),
      "\u6B21",
      {
        ...meta,
        source: "\u7CFB\u7EDF\u4FDD\u5B58\u5FEB\u7167",
        nature: "system_observation",
        period: "\u5DF2\u91C7\u96C6\u65F6\u70B9\uFF1B\u95F4\u9694\u5185\u72B6\u6001\u672A\u77E5",
        reason: "\u591A\u6B21\u89C2\u5BDF\u4E0D\u8BC1\u660E\u8FDE\u7EED\u6295\u653E\u6216\u76C8\u5229"
      }
    )
  );
  return result;
}
function normalizedTerm(v) {
  return v.normalize("NFKC").trim().toLowerCase().replaceAll(/\s+/g, " ");
}
var aiSource = /\bAI\b|OpenAI|模型|人工智能/i;
function keywordMetrics(k, days, context = {}) {
  const m = k.metrics?.market === k.market ? k.metrics : void 0;
  const trend = rollingTrendComparison(k, days);
  const meta = {
    source: "Google Trends",
    platform: "Google",
    collectedAt: trend.collectedAt || "",
    evidenceUrl: k.trendSourceUrl || "",
    period: `\u8FD1${days}\u5929\uFF1BGoogle\u76F8\u5BF9\u5C3A\u5EA6`,
    nature: "third_party_estimate",
    start: trend.start,
    end: trend.end,
    timezone: "UTC",
    reason: trend.reason
  };
  const result = [
    metric(
      k,
      "searchVolume",
      "\u76EE\u6807\u5E02\u573A\u6708\u641C\u7D22\u91CF\u4F30\u7B97",
      validNumber(m?.monthlySearchVolume) ? m.monthlySearchVolume : null,
      "\u6B21/\u6708\uFF08\u4F30\u7B97\uFF09",
      {
        source: m?.source || "Semrush MCP",
        platform: "Google\u641C\u7D22",
        collectedAt: m?.collectedAt || k.semrushCollection?.finishedAt || "",
        period: "\u6765\u6E90\u6708\u5EA6\u4F30\u7B97\uFF1B\u8D77\u6B62\u65E5\u672A\u63D0\u4F9B",
        nature: "third_party_estimate",
        status: validNumber(m?.monthlySearchVolume) ? "available" : missingStatus(
          k.semrushCollection?.status,
          k.semrushCollection?.message
        ),
        reason: m ? "\u76EE\u6807\u5E02\u573A\u6765\u6E90\u4F30\u7B97\uFF0C\u4E0D\u662F\u5B9E\u9645\u641C\u7D22\u65E5\u5FD7" : k.semrushCollection?.message || "\u672A\u83B7\u53D6\u8BE5\u5E02\u573A\u641C\u7D22\u91CF\uFF0C\u4E0D\u4F7F\u7528US\u4EE3\u66FF"
      }
    ),
    metric(k, "relativeHeat", "Google\u76F8\u5BF9\u70ED\u5EA6", trend.heat, "0-100", {
      ...meta,
      status: trend.heat === null ? missingStatus(k.trendStatus, k.trendMessage) : "available"
    }),
    metric(k, "trendChange", `\u8FD1${days}\u5929\u76F8\u5BF9\u70ED\u5EA6\u53D8\u5316`, trend.change, "%", {
      ...meta,
      status: trend.change === null ? "accumulating" : "available"
    })
  ];
  const rising = k.trendRelatedRising;
  const top = k.trendRelatedTop;
  for (const [key, label, list] of [
    ["relatedTop", "\u70ED\u95E8\u76F8\u5173\u67E5\u8BE2", top],
    ["relatedRising", "\u4E0A\u5347\u76F8\u5173\u67E5\u8BE2", rising]
  ])
    result.push(
      metric(
        k,
        key,
        label,
        list?.map((v) => `${v.query} (${v.formattedValue})`).join("\uFF1B") || null,
        "\u67E5\u8BE2\u8BCD",
        {
          ...meta,
          collectedAt: k.trendCollectedAt || "",
          period: k.trendInsightsPeriod || "\u6765\u6E90\u76F8\u5173\u67E5\u8BE2\u7A97\u53E3",
          status: list?.length ? "available" : missingStatus(k.trendInsightsStatus, k.trendInsightsMessage),
          reason: list?.length ? "\u6765\u6E90\u76F8\u5173\u67E5\u8BE2\uFF0C\u4E0D\u662F\u5B9E\u9645\u641C\u7D22\u6B21\u6570" : k.trendInsightsMessage || "\u6765\u6E90\u672A\u63D0\u4F9B\u76F8\u5173\u67E5\u8BE2"
        }
      )
    );
  const expanded = k.coreSummary?.related?.expansions ?? (context.complete === false ? void 0 : context.keywords)?.filter(
    (v) => v.market === k.market && normalizedTerm(v.seedTerm || "") === normalizedTerm(k.term) && normalizedTerm(v.term) !== normalizedTerm(k.term)
  );
  const groups = [
    [
      "autocomplete",
      "\u641C\u7D22\u8054\u60F3",
      expanded?.filter((v) => /联想|autocomplete/i.test(v.source)).map((v) => v.term)
    ],
    [
      "aiSuggestions",
      "AI\u5EFA\u8BAE",
      expanded?.filter((v) => aiSource.test(v.source)).map((v) => v.term)
    ],
    [
      "otherExpansion",
      "\u5176\u4ED6\u6765\u6E90\u6269\u8BCD",
      expanded?.filter(
        (v) => !/联想|autocomplete/i.test(v.source) && !aiSource.test(v.source)
      ).map((v) => v.term)
    ]
  ];
  for (const [key, label, list] of groups)
    result.push(
      metric(
        k,
        key,
        label,
        list ? new Set(list.map((v) => normalizedTerm(v))).size : null,
        "\u4E2A\u53BB\u91CD\u8BCD",
        {
          source: "\u7CFB\u7EDF\u5DF2\u4FDD\u5B58\u6269\u8BCD\u53CA\u6765\u6E90\u6807\u7B7E",
          platform: "\u591A\u6765\u6E90",
          collectedAt: k.updatedAt || k.collectedAt || "",
          nature: key === "aiSuggestions" ? "ai_summary" : "system_observation",
          period: "\u5F53\u524D\u4FDD\u5B58\u7684\u540C\u5E02\u573A\u79CD\u5B50\u5173\u7CFB",
          reason: "\u6269\u8BCD\u6570\u91CF\u4E0D\u662F\u641C\u7D22\u6B21\u6570\uFF1B\u6765\u6E90\u7C7B\u578B\u5206\u522B\u4FDD\u7559"
        }
      )
    );
  const all = [
    ...(top || []).map((v) => v.query),
    ...(rising || []).map((v) => v.query),
    ...(expanded || []).map((v) => v.term)
  ];
  result.push(
    metric(
      k,
      "expansionCount",
      "\u53BB\u91CD\u6269\u8BCD\u6570\u91CF",
      expanded || top || rising ? new Set(
        all.map((v) => normalizedTerm(v)).filter((v) => v !== normalizedTerm(k.term))
      ).size : null,
      "\u4E2A\u53BB\u91CD\u8BCD",
      {
        source: "\u7CFB\u7EDF\u4FDD\u5B58\u7684\u76F8\u5173\u67E5\u8BE2/\u8054\u60F3/\u5EFA\u8BAE",
        collectedAt: k.updatedAt || k.collectedAt || "",
        nature: "system_observation",
        period: "\u5F53\u524D\u4FDD\u5B58\u8BB0\u5F55",
        reason: "\u8DE8\u7C7B\u578B\u53BB\u91CD\u8BA1\u6570\uFF0C\u4E0D\u662F\u641C\u7D22\u6B21\u6570\u6216\u5B8C\u6574\u9700\u6C42\u89C4\u6A21"
      }
    )
  );
  for (const [key, label, count] of [
    ["linkedProducts", "\u5173\u8054\u5546\u54C1", k.relatedCounts?.products ?? k.productIds?.length],
    ["linkedSites", "\u5173\u8054\u7AD9\u70B9", k.relatedCounts?.sites ?? k.siteIds?.length]
  ])
    result.push(
      metric(k, key, label, count ?? null, "\u6761\u5DF2\u4FDD\u5B58", {
        source: "\u7CFB\u7EDF\u4FDD\u5B58\u7684\u5173\u8054",
        collectedAt: k.updatedAt || "",
        nature: "system_observation",
        period: "\u5F53\u524D\u5173\u8054\u8BB0\u5F55"
      })
    );
  return result;
}
function coreMetrics(kind, record, days = 30, context = {}) {
  let metrics;
  switch (kind) {
    case "products": {
      metrics = productMetrics(record, days, context).filter((metric2) => !["sales", "dailySales"].includes(metric2.key));
      break;
    }
    case "sites": {
      metrics = siteMetrics(record, context);
      break;
    }
    case "ads": {
      metrics = adMetrics(record, context);
      break;
    }
    default: {
      metrics = keywordMetrics(record, days, context);
    }
  }
  for (const summary of record.coreSummary?.periods?.[days] || []) {
    if (kind === "products" && ["sales", "dailySales"].includes(summary.key)) continue;
    const index = metrics.findIndex((item) => item.key === summary.key);
    if (index < 0) metrics.push(summary);
    else metrics[index] = summary;
  }
  const collectedAt = metrics.map((m) => m.collectedAt).filter((v) => Number.isFinite(Date.parse(v))).toSorted().at(-1) || "";
  const sources = [
    ...new Set(
      metrics.filter((m) => m.value !== null && m.source !== "\u6765\u6E90\u672A\u8BB0\u5F55").map((m) => m.source)
    )
  ].slice(0, 3);
  return [
    ...metrics,
    metric(
      record,
      "sourceContext",
      "\u6765\u6E90 / \u66F4\u65B0\u65F6\u95F4",
      `${sources.join("\uFF1B") || "\u6765\u6E90\u5F85\u6838\u5BF9"} \xB7 ${collectedAt || "\u65F6\u95F4\u672A\u8BB0\u5F55"}`,
      "\u6765\u6E90 / \u65F6\u95F4",
      {
        source: sources.join("\uFF1B") || "\u6765\u6E90\u672A\u8BB0\u5F55",
        collectedAt,
        period: "\u5404\u6307\u6807\u4FDD\u7559\u72EC\u7ACB\u91C7\u96C6\u65F6\u95F4\uFF1B\u6B64\u5904\u5217\u6700\u8FD1\u65F6\u95F4",
        nature: "system_observation",
        reason: "\u9010\u9879\u53E3\u5F84\u53CA\u7F3A\u5931\u539F\u56E0\u89C1\u6307\u6807\u8BC1\u636E"
      }
    )
  ];
}

// workers/site-discovery/src/product-signal-rules.js
function signalText(value) {
  return String(value || "").normalize("NFKC").replaceAll(/\s+/g, " ").trim();
}
function signalKey(value) {
  return signalText(value).toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, " ").trim();
}
var BOILERPLATE = /not (?:been )?evaluated|food and drug administration|not intended to diagnose|diagnose.{0,30}treat.{0,30}cure|consult (?:your |a )?(?:physician|doctor|healthcare)|keep out of reach|if you are (?:pregnant|nursing)|all rights reserved|privacy policy|shipping|add to cart|subscribe|suggested (?:use|usage)|directions for use|daily value|servings? (?:size|per)|warning|disclaimer|advertencia|no (?:ha sido|está) evaluad|no est[aá] destinado|consulte.{0,25}(?:m[eé]dico|profesional)|không phải là thuốc|không có tác dụng thay thế thuốc|tham khảo ý kiến|免责声明|未经.{0,12}(?:评估|评价)|不用于.{0,12}(?:诊断|治疗)|请咨询|注意事项|用法用量|每日参考值/i;
function benefitSignal(value) {
  const text = signalText(value);
  const minimum = /[\p{Script=Han}]/u.test(text) ? 2 : 4;
  if (text.length < minimum || text.length > 240 || BOILERPLATE.test(text)) return "";
  if (/^(?:ingredients?|supplement facts?|nutrition facts?|benefits?|description|product details?|learn more|shop now|成分|营养成分表|商品详情)[\s:：.!*]*$/i.test(
    text
  ))
    return "";
  return text;
}
function ingredientSection(value) {
  return signalText(value).split(
    /\b(?:free (?:of|from)|does not contain|contains no|allergen(?:s| information)?|warnings?|suggested (?:use|usage))\s*[:：]?|不含[:：]?|无添加[:：]?/i
  )[0].trim();
}
function ingredientSignal(value, context = "") {
  const text = signalText(value);
  const key = signalKey(text);
  if (text.length < 2 || text.length > 120 || BOILERPLATE.test(text)) return "";
  if (/\b(?:non[ -]?gmo|gmo[ -]?free|(?:gluten|dairy|sugar|soy|wheat|lactose|allergen)[ -]?free|free (?:from|of)|no added|without|does not contain|contains no|certified|vegan|vegetarian|kosher|halal)\b|非转基因|不含|无麸质|无乳糖|无添加|纯素/i.test(
    text
  ))
    return "";
  if (/\b(?:non gmo|gmo free|(?:gluten|dairy|sugar|soy|wheat|lactose|allergen) free)\b/.test(
    key
  ))
    return "";
  if (/^(?:ingredients?|other ingredients?|supplement facts?|nutrition facts?|未知|待识别|官网未公开|平台未返回|n\/?a|none)$/i.test(
    text
  ))
    return "";
  if (/\b(?:supports?|promotes?|helps?|take|capsules? daily|tablets? daily)\b/i.test(
    text
  ))
    return "";
  const source = signalText(context);
  const positive = ingredientSection(source);
  if (positive !== source && !signalKey(positive).includes(key)) return "";
  const sourceParts = source.split(/[,;:.。；\n]/).map((part) => ` ${signalKey(part)} `);
  if (sourceParts.some(
    (part) => part.includes(` ${key} free `) || part.includes(` without ${key} `) || part.includes(` no ${key} `)
  ))
    return "";
  return text;
}

// apps/web-antd/src/views/intelligence/radar-engine.ts
var RADAR_RULES_VERSION = 2;
var today = () => (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
function clamp2(value) {
  return Math.max(0, Math.min(100, Math.round(value)));
}
function daysSince(value) {
  const time = validDiscoveryDate(value);
  return time === void 0 || Date.parse(value || "") > Date.now() ? Infinity : Math.floor((Date.now() - time) / 864e5);
}
function withinWindow(value, windowDays) {
  return daysSince(value) < windowDays;
}
function keywordGrowth(keywords) {
  const values = keywords.filter((item) => item.growth !== null && Number.isFinite(item.growth)).map((item) => item.growth);
  if (values.length === 0) return null;
  return Math.round(
    values.reduce((sum, value) => sum + value, 0) / values.length * 10
  ) / 10;
}
function linkedKeywords(state, products) {
  const ids = new Set(products.map((product) => product.id));
  return state.keywords.filter((keyword) => keyword.market === products[0]?.market && keyword.productIds?.some((id) => ids.has(id)));
}
function linkedAds(state, products, windowDays, includeDemo) {
  const ids = new Set(products.map((product) => product.id));
  return state.ads.filter((ad) => ad.market === products[0]?.market && ids.has(ad.productId) && (includeDemo || ad.dataNature !== "demo") && withinWindow(ad.firstSeenAt, windowDays) && discoveryDecision(ad, "ad").isNew !== false);
}
function opportunityScore(growth, ads, brands, reviewed) {
  if (growth === null && ads === 0) return null;
  return clamp2(20 + Math.max(-20, Math.min(30, (growth ?? 0) / 2)) + Math.min(20, ads * 8) + Math.min(10, Math.max(0, brands - 1) * 2) + (reviewed ? 10 : 0));
}
function brandCount(products) {
  return new Set(products.map((product) => signalKey(product.brand)).filter((brand) => brand && !/^(?:unknown|n a|品牌待核|品牌待确认|待确认|未知)$/.test(brand))).size;
}
function sourceUrl(product) {
  try {
    return ["http:", "https:"].includes(new URL(product.evidenceUrl || "").protocol);
  } catch {
    return false;
  }
}
function productEvidence2(product, ads, keywords) {
  const relatedAds = ads.filter((ad) => ad.productId === product.id);
  const relatedKeywords = keywords.filter(
    (keyword) => keyword.productIds.includes(product.id)
  );
  const observedAt = product.firstSeenAt || today();
  const evidence = [
    {
      id: `product-${product.id}`,
      kind: "product",
      source: product.sourceProvider ? `${product.sourceProvider} \xB7 ${product.sourcePlatform || "\u5E73\u53F0\u5546\u54C1"}` : product.dataNature === "imported" ? "\u4EBA\u5DE5\u5BFC\u5165\u5546\u54C1\u8D44\u6599" : "\u5B98\u7F51\u5546\u54C1\u9875",
      detail: `${product.title} \xB7 ${product.ingredient} \xB7 ${product.dose}`,
      observedAt,
      url: product.evidenceUrl
    }
  ];
  for (const ad of relatedAds) {
    evidence.push({
      id: `ad-${ad.id}`,
      kind: "ad",
      source: ad.platform,
      detail: `${ad.headline}\uFF1B${ad.copy}`,
      observedAt: ad.firstSeenAt || observedAt,
      url: ad.evidenceUrl
    });
  }
  for (const keyword of relatedKeywords.slice(0, 2)) {
    evidence.push({
      id: `keyword-${keyword.id}`,
      kind: keyword.growth !== null ? "trend" : "keyword",
      source: keyword.source,
      detail: keyword.growth === null ? `${keyword.term}\uFF1A\u7F3A\u5C11\u53EF\u6BD4\u8F83\u8D8B\u52BF` : `${keyword.term}\uFF1A30\u5929\u53D8\u5316 ${keyword.growth > 0 ? "+" : ""}${keyword.growth}%`,
      observedAt: keyword.updatedAt || observedAt
    });
  }
  return evidence;
}
function productFindings(state, windowDays, includeDemo) {
  return state.products.filter((product) => includeDemo || product.dataNature !== "demo").filter((product) => withinWindow(product.firstSeenAt, windowDays)).filter((product) => discoveryDecision(product, "product").isNew !== false).map((product) => {
    const decision = discoveryDecision(product, "product");
    const keywords = linkedKeywords(state, [product]);
    const ads = linkedAds(state, [product], windowDays, includeDemo);
    const evidence = productEvidence2(product, ads, keywords);
    const growth = keywordGrowth(keywords);
    const relatedAds = ads.length;
    const confidence = Math.min(decision.isNew === true ? 95 : 69, clamp2(
      (sourceUrl(product) ? 35 : 10) + (decision.isNew === true ? 25 : 0) + Math.max(0, 10 - daysSince(product.firstSeenAt)) + (relatedAds ? 10 : 0) + (growth !== null ? 10 : 0)
    ));
    const gaps = [
      decision.isNew === true ? "" : "\u7F3A\u5C11\u6709\u6765\u6E90\u7684\u6709\u6548\u4E0A\u67B6\u65E5\u671F\uFF0C\u53EA\u80FD\u8BA4\u5B9A\u4E3A\u8FD1\u671F\u65B0\u53D1\u73B0",
      growth === null && !relatedAds ? "\u7F3A\u5C11\u76F4\u63A5\u5173\u8054\u7684\u6709\u6548\u8D8B\u52BF\u6216\u8FD1\u671F\u5E7F\u544A\uFF0C\u4E0D\u8BA1\u7B97\u7EBF\u7D22\u8BC4\u5206" : "",
      "\u5C1A\u672A\u63A5\u5165MOQ\u3001\u6210\u672C\u3001\u4EA4\u671F\u548C\u76EE\u6807\u5E02\u573A\u5408\u89C4\u7ED3\u8BBA"
    ].filter(Boolean);
    const businessScore = opportunityScore(growth, relatedAds, 1, product.reviewed);
    return {
      id: `radar-product-${product.id}`,
      type: "product",
      title: product.title,
      subtitle: `${product.brand} \xB7 ${product.form} \xB7 ${product.ingredient}`,
      category: product.category,
      market: product.market,
      firstSeenAt: product.firstSeenAt.slice(0, 10),
      status: product.dataNature === "demo" ? "demo" : decision.isNew === true ? "confirmed" : "newly-discovered",
      confidenceScore: confidence,
      businessScore,
      trendGrowth: growth,
      adoptionCount: 1,
      evidence,
      rationale: [
        decision.reason,
        `\u6700\u8FD1 ${daysSince(product.firstSeenAt)} \u5929\u9996\u6B21\u8FDB\u5165\u7CFB\u7EDF\uFF1B\u6700\u8FD1\u53D1\u73B0 ${product.discovery?.lastSeenAt?.slice(0, 10) || "\u672A\u77E5"}`,
        relatedAds ? `\u5173\u8054 ${relatedAds} \u6761\u8FD1\u671F\u5E7F\u544A\u4FE1\u53F7` : "\u6682\u672A\u53D1\u73B0\u5173\u8054\u5E7F\u544A\u4FE1\u53F7",
        growth === null ? "\u7F3A\u5C11\u76F4\u63A5\u5173\u8054\u7684\u53EF\u6BD4\u8F83\u8D8B\u52BF" : `\u76F4\u63A5\u5173\u8054\u5173\u952E\u8BCD30\u5929\u5E73\u5747\u53D8\u5316 ${growth > 0 ? "+" : ""}${growth}%`
      ],
      gaps
    };
  });
}
function conceptFindings(state, windowDays, includeDemo) {
  const groups = /* @__PURE__ */ new Map();
  for (const product of state.products) {
    if (!includeDemo && product.dataNature === "demo") continue;
    if (!withinWindow(product.firstSeenAt, windowDays)) continue;
    if (!sourceUrl(product)) continue;
    for (const benefit of product.benefits) {
      const text = benefitSignal(benefit);
      if (!text) continue;
      const key = `${product.market}:${signalKey(text)}`;
      const existing = groups.get(key) || [];
      if (!existing.some((item) => item.id === product.id)) groups.set(key, [...existing, product]);
    }
  }
  return [...groups.entries()].map(([key, products]) => {
    const conceptKey = key.split(":").slice(1).join(":");
    const product = products[0];
    const concept = product.benefits.find((value) => signalKey(value) === conceptKey);
    const brands = brandCount(products);
    const ads = linkedAds(state, products, windowDays, includeDemo);
    const keywords = linkedKeywords(state, products).filter((keyword) => keyword.growth !== null);
    const growth = keywordGrowth(keywords);
    const evidence = [
      ...products.slice(0, 3).map((item) => ({
        id: `concept-product-${item.id}-${concept}`,
        kind: "product",
        source: "\u5B98\u7F51\u5546\u54C1\u5356\u70B9",
        detail: `${item.brand} \xB7 ${item.title}\uFF1A${item.benefitEvidence}`,
        observedAt: item.firstSeenAt || today(),
        url: item.evidenceUrl
      })),
      ...ads.slice(0, 2).map((ad) => ({
        id: `concept-ad-${ad.id}-${concept}`,
        kind: "ad",
        source: ad.platform,
        detail: `${ad.headline}\uFF1B${ad.copy}`,
        observedAt: ad.firstSeenAt || today(),
        url: ad.evidenceUrl
      })),
      ...keywords.slice(0, 1).map((keyword) => ({
        id: `concept-keyword-${keyword.id}-${concept}`,
        kind: "trend",
        source: keyword.source,
        detail: `${keyword.term} \xB7 30\u5929\u53D8\u5316 ${keyword.growth ?? "\u6570\u636E\u4E0D\u8DB3"}${keyword.growth === null ? "" : "%"}`,
        observedAt: keyword.updatedAt || today()
      }))
    ];
    const sourceKinds = new Set(evidence.map((item) => item.kind)).size;
    const confidence = Math.min(
      brands >= 2 && sourceKinds >= 2 ? 85 : 69,
      clamp2(20 + Math.min(20, brands * 4) + sourceKinds * 12)
    );
    return {
      id: `radar-concept-${product.market}-${conceptKey}`,
      type: "concept",
      title: concept,
      subtitle: `${product.category} \xB7 ${brands} \u4E2A\u54C1\u724C\u91C7\u7528`,
      category: product.category,
      market: product.market,
      firstSeenAt: products.map((item) => item.firstSeenAt || today()).sort().reverse()[0],
      status: products.every((item) => item.dataNature === "demo") ? "demo" : "pending",
      confidenceScore: confidence,
      businessScore: opportunityScore(growth, ads.length, brands, products.some((item) => item.reviewed)),
      trendGrowth: growth,
      adoptionCount: brands,
      evidence,
      rationale: [
        `${products.length} \u4E2A\u5546\u54C1\u3001${brands} \u4E2A\u54C1\u724C\u91C7\u7528\u8BE5\u8868\u8FBE`,
        `${ads.length} \u6761\u8FD1\u671F\u5173\u8054\u5E7F\u544A\uFF0C${sourceKinds} \u7C7B\u8BC1\u636E`,
        growth === null ? "\u6682\u7F3A\u8D8B\u52BF\u9A8C\u8BC1" : `\u76F4\u63A5\u5173\u8054\u5173\u952E\u8BCD30\u5929\u5E73\u5747\u53D8\u5316 ${growth > 0 ? "+" : ""}${growth}%`
      ],
      gaps: [
        "\u4EC5\u4E3A\u89C2\u5BDF\u7A97\u53E3\u5185\u7684\u5356\u70B9\u8868\u8FBE\uFF0C\u672A\u8BC1\u660E\u5C5E\u4E8E\u65B0\u6982\u5FF5",
        brands < 2 ? "\u5C1A\u672A\u8FBE\u5230\u201C\u81F3\u5C112\u4E2A\u54C1\u724C\u91C7\u7528\u201D\u7684\u786E\u8BA4\u95E8\u69DB" : "",
        sourceKinds < 2 ? "\u5C1A\u7F3A\u76F4\u63A5\u5173\u8054\u7684\u8FD1\u671F\u5E7F\u544A\u6216\u6709\u6548\u8D8B\u52BF\u8BC1\u636E" : "",
        growth === null && !ads.length ? "\u7F3A\u5C11\u76F4\u63A5\u5173\u8054\u7684\u6709\u6548\u8D8B\u52BF\u6216\u8FD1\u671F\u5E7F\u544A\uFF0C\u4E0D\u8BA1\u7B97\u7EBF\u7D22\u8BC4\u5206" : ""
      ].filter(Boolean)
    };
  });
}
function ingredientFindings(state, windowDays, includeDemo) {
  const groups = /* @__PURE__ */ new Map();
  for (const product of state.products) {
    if (!includeDemo && product.dataNature === "demo") continue;
    if (!withinWindow(product.firstSeenAt, windowDays)) continue;
    if (!sourceUrl(product)) continue;
    for (const insight of product.ingredientInsights) {
      const text = ingredientSignal(insight.name, product.ingredient);
      if (!text) continue;
      const key = `${product.market}:${signalKey(text)}`;
      const existing = groups.get(key) || [];
      if (!existing.some((item) => item.id === product.id)) groups.set(key, [...existing, product]);
    }
  }
  return [...groups.entries()].map(([key, products]) => {
    const ingredientKey = key.split(":").slice(1).join(":");
    const product = products[0];
    const insight = product.ingredientInsights.find(
      (item) => signalKey(item.name) === ingredientKey
    );
    const brands = brandCount(products);
    const keywords = linkedKeywords(state, products);
    const growth = keywordGrowth(keywords);
    const ads = linkedAds(state, products, windowDays, includeDemo);
    const evidence = products.slice(0, 3).map((item) => {
      const itemInsight = item.ingredientInsights.find(
        (entry) => signalKey(entry.name) === ingredientKey
      );
      return {
        id: `ingredient-${item.id}-${ingredientKey}`,
        kind: "product",
        source: "\u5B98\u7F51\u6210\u5206\u8868 / \u5546\u54C1\u6807\u7B7E",
        detail: `${item.brand} \xB7 ${item.title}\uFF1A${itemInsight.amount}\uFF1B${itemInsight.evidence}`,
        observedAt: item.firstSeenAt || today(),
        url: item.evidenceUrl
      };
    });
    const confidence = Math.min(
      products.some((item) => item.reviewed) ? 85 : 69,
      clamp2(40 + Math.min(15, brands * 3) + (product.reviewed ? 20 : 0))
    );
    return {
      id: `radar-ingredient-${product.market}-${ingredientKey}`,
      type: "ingredient",
      title: insight.name,
      subtitle: `${insight.amount} \xB7 ${product.form}`,
      category: product.category,
      market: product.market,
      firstSeenAt: products.map((item) => item.firstSeenAt || today()).sort().reverse()[0],
      status: products.every((item) => item.dataNature === "demo") ? "demo" : "pending",
      confidenceScore: confidence,
      businessScore: opportunityScore(growth, ads.length, brands, products.some((item) => item.reviewed)),
      trendGrowth: growth,
      adoptionCount: brands,
      evidence,
      rationale: [
        `${products.length} \u4E2A\u5546\u54C1\u6807\u7B7E\u51FA\u73B0\uFF0C\u6D89\u53CA ${brands} \u4E2A\u54C1\u724C`,
        `\u8BB0\u5F55\u5242\u91CF\u53E3\u5F84\uFF1A${insight.amount}`,
        growth === null ? "\u6682\u7F3A\u76F8\u5173\u9700\u6C42\u8D8B\u52BF" : `\u76F4\u63A5\u5173\u8054\u5173\u952E\u8BCD30\u5929\u5E73\u5747\u53D8\u5316 ${growth > 0 ? "+" : ""}${growth}%`
      ],
      gaps: [
        "\u6807\u7B7E\u51FA\u73B0\u4E0D\u8BC1\u660E\u539F\u6599\u9996\u6B21\u4E0A\u5E02\u6216\u5C5E\u4E8E\u65B0\u6210\u5206",
        brands < 2 ? "\u76EE\u524D\u53EA\u6709\u5355\u4E00\u54C1\u724C\u8BC1\u636E\uFF0C\u4ECD\u5C5E\u4E8E\u6210\u5206\u5019\u9009" : "",
        growth === null && !ads.length ? "\u7F3A\u5C11\u76F4\u63A5\u5173\u8054\u7684\u6709\u6548\u8D8B\u52BF\u6216\u8FD1\u671F\u5E7F\u544A\uFF0C\u4E0D\u8BA1\u7B97\u7EBF\u7D22\u8BC4\u5206" : "",
        "\u7F3A\u5C11\u4F9B\u5E94\u5546\u3001MOQ\u3001\u6210\u672C\u3001\u4EA4\u671F\u53CA\u76EE\u6807\u5E02\u573A\u5408\u89C4\u8D44\u6599"
      ].filter(Boolean)
    };
  });
}
function buildRadarFindings(state, windowDays, includeDemo = true) {
  const compared = { ...state, keywords: state.keywords.map((k) => ({ ...k, growth: trendComparisons(k)[0].change })) };
  return [
    ...adFindings(compared, windowDays, includeDemo),
    ...productFindings(compared, windowDays, includeDemo),
    ...conceptFindings(compared, windowDays, includeDemo),
    ...ingredientFindings(compared, windowDays, includeDemo)
  ].sort(
    (a, b) => (b.businessScore ?? -1) - (a.businessScore ?? -1) || b.confidenceScore - a.confidenceScore
  );
}
function adFindings(state, windowDays, includeDemo) {
  return state.ads.filter((ad) => (includeDemo || ad.dataNature !== "demo") && withinWindow(ad.firstSeenAt, windowDays)).filter((ad) => discoveryDecision(ad, "ad").isNew !== false).map((ad) => {
    const decision = discoveryDecision(ad, "ad");
    const keywords = state.keywords.filter((k) => ad.keywordIds?.includes(k.id));
    return {
      id: `radar-ad-${ad.id}`,
      type: "ad",
      title: ad.headline || ad.brand,
      subtitle: `${ad.brand} \xB7 ${ad.platform} \xB7 ${decision.label}`,
      category: keywords[0]?.category || "\u5F85\u5206\u7C7B",
      market: ad.market,
      firstSeenAt: ad.firstSeenAt.slice(0, 10),
      status: ad.dataNature === "demo" ? "demo" : decision.isNew === true ? "confirmed" : "newly-discovered",
      confidenceScore: decision.isNew === true ? 80 : 45,
      businessScore: null,
      trendGrowth: null,
      adoptionCount: keywords.length,
      evidence: [{
        id: `ad-evidence-${ad.id}`,
        kind: "ad",
        source: ad.source || ad.platform,
        detail: ad.copy || ad.headline,
        observedAt: ad.lastCollectedAt || ad.firstSeenAt,
        url: ad.evidenceUrl
      }],
      rationale: [decision.reason, `\u5165\u9009\u5173\u952E\u8BCD\uFF1A${keywords.map((k) => k.term).join("\u3001") || ad.query || "\u5C1A\u672A\u5173\u8054"}`],
      gaps: [decision.isNew === null ? "\u7F3A\u5C11\u53EF\u6838\u9A8C\u7684\u6295\u653E\u5F00\u59CB\u65E5\u671F" : "", "\u5E7F\u544A\u4F20\u64AD\u4E0D\u5355\u72EC\u8BC1\u660E\u6240\u552E\u5546\u54C1\u662F\u65B0\u54C1"].filter(Boolean)
    };
  });
}
function buildCollectedRadarFindings(collector, windowDays) {
  if (!collector) return [];
  return collector.observations.filter((item) => withinWindow(item.firstSeenAt, windowDays)).map((item) => ({ item, decision: discoveryDecision({
    market: item.market,
    firstSeenAt: item.firstSeenAt,
    decisionData: { listing: {
      date: item.publishedAt?.slice(0, 10),
      provider: "\u54C1\u724C\u5B98\u7F51",
      platform: "\u5B98\u7F51\u5546\u54C1\u9875",
      market: item.market,
      collectedAt: item.capturedAt,
      evidenceUrl: item.url
    } }
  }, "product") })).filter(({ decision }) => decision.isNew !== false).map(({ item, decision }) => {
    const observed = item.firstSeenAt.slice(0, 10);
    const confidence = Math.min(decision.isNew === true ? 95 : 69, clamp2(
      35 + Math.max(0, 10 - daysSince(observed)) + (decision.isNew === true ? 25 : 0)
    ));
    return {
      id: `collector-${item.id}`,
      type: "product",
      title: item.title,
      subtitle: `${item.brand} \xB7 \u516C\u5F00\u5B98\u7F51\u81EA\u52A8\u91C7\u96C6`,
      category: "\u5F85\u5206\u7C7B",
      market: item.market,
      firstSeenAt: observed,
      status: decision.isNew === true ? "confirmed" : "newly-discovered",
      confidenceScore: confidence,
      businessScore: null,
      trendGrowth: null,
      adoptionCount: 1,
      evidence: [
        {
          id: `collector-evidence-${item.id}`,
          kind: "product",
          source: "\u54C1\u724C\u5B98\u7F51\u81EA\u52A8\u91C7\u96C6",
          detail: [
            item.description,
            item.price === null ? "" : `\u6807\u4EF7 ${item.price} ${item.currency || ""}`.trim()
          ].filter(Boolean).join("\uFF1B"),
          observedAt: item.capturedAt.slice(0, 10),
          url: item.url
        }
      ],
      rationale: [
        decision.reason,
        item.changeType === "changed" ? "\u672C\u6B21\u91C7\u96C6\u68C0\u6D4B\u5230\u9875\u9762\u5185\u5BB9\u53D8\u5316" : "\u8FC7\u53BB180\u5929\u91C7\u96C6\u57FA\u7EBF\u4E2D\u6CA1\u6709\u76F8\u540C\u5546\u54C1\u6307\u7EB9"
      ],
      gaps: [
        decision.isNew === true ? "" : "\u7F3A\u5C11\u5B98\u7F51\u786E\u8BA4\u53D1\u5E03\u65F6\u95F4\uFF0C\u6682\u6309\u8FD1\u671F\u65B0\u53D1\u73B0\u5904\u7406",
        "\u5C1A\u672A\u5173\u8054\u6709\u6548\u8D8B\u52BF\u6216\u8FD1\u671F\u5E7F\u544A\uFF0C\u56E0\u6B64\u4E0D\u8BA1\u7B97\u7EBF\u7D22\u8BC4\u5206"
      ].filter(Boolean)
    };
  });
}
function freeSignalEvidence(signal) {
  let kind = "research";
  if (signal.kind === "product") kind = "product";
  if (signal.kind === "content" || signal.kind === "news") kind = "content";
  if (signal.kind === "regulatory" || signal.kind === "safety_aggregate")
    kind = "regulatory";
  return {
    id: `public-${signal.id}`,
    kind,
    source: signal.source,
    detail: `${signal.title}\uFF1B${signal.summary}`,
    observedAt: signal.observedAt,
    url: signal.url
  };
}
function buildFreeSourceRadarFindings(data, windowDays) {
  if (!data) return [];
  const findings = [];
  const products = data.signals.filter(
    (signal) => signal.kind === "product" && signal.market === "US" && withinWindow(signal.observedAt, windowDays)
  );
  for (const signal of products) {
    findings.push({
      id: `public-product-${signal.id}`,
      type: "product",
      title: signal.title,
      subtitle: `${signal.brand || "\u54C1\u724C\u5F85\u6838"} \xB7 NIH DSLD\u516C\u5F00\u6807\u7B7E`,
      category: signal.category,
      market: "US",
      firstSeenAt: signal.observedAt,
      status: "pending",
      confidenceScore: Math.min(69, clamp2(45 + Math.max(0, 10 - daysSince(signal.observedAt)))),
      businessScore: null,
      trendGrowth: null,
      adoptionCount: 1,
      evidence: [freeSignalEvidence(signal)],
      rationale: [
        `DSLD\u4E8E ${signal.observedAt} \u6536\u5F55\u8BE5\u5728\u552E\u6807\u7B7E`,
        `\u516C\u5F00\u6807\u7B7E\u5305\u542B ${signal.ingredients?.length || 0} \u4E2A\u5DF2\u63D0\u53D6\u6210\u5206\u540D\u79F0`
      ],
      gaps: [
        "DSLD\u6536\u5F55\u65E5\u671F\u4E0D\u7B49\u4E8E\u9996\u6B21\u4E0A\u5E02\u65E5\u671F",
        "\u5C1A\u672A\u5173\u8054\u6709\u6548\u8D8B\u52BF\u6216\u8FD1\u671F\u5E7F\u544A\uFF0C\u56E0\u6B64\u4E0D\u8BA1\u7B97\u7EBF\u7D22\u8BC4\u5206"
      ]
    });
  }
  const contentGroups = /* @__PURE__ */ new Map();
  for (const signal of data.signals) {
    if (signal.kind !== "content" || signal.market === "GLOBAL") continue;
    if (!withinWindow(signal.observedAt, windowDays)) continue;
    const key = `${signal.market}:${signal.query}`;
    contentGroups.set(key, [...contentGroups.get(key) || [], signal]);
  }
  for (const [key, signals] of contentGroups) {
    const market = key.split(":")[0];
    const first = signals[0];
    findings.push({
      id: `public-content-${key}`,
      type: "concept",
      title: first.query,
      subtitle: `${signals.length} \u6761\u8FD1\u671F\u516C\u5F00\u89C6\u9891\u5185\u5BB9`,
      category: first.category,
      market,
      firstSeenAt: signals.map((item) => item.observedAt).toSorted().at(-1),
      status: "pending",
      confidenceScore: clamp2(28 + Math.min(32, signals.length * 5)),
      businessScore: null,
      trendGrowth: null,
      adoptionCount: signals.length,
      evidence: signals.slice(0, 5).map(freeSignalEvidence),
      rationale: [
        `\u6700\u8FD1\u89C2\u5BDF\u7A97\u53E3\u5185\u51FA\u73B0 ${signals.length} \u6761\u76F8\u5173\u89C6\u9891`,
        "\u5185\u5BB9\u6570\u91CF\u7528\u4E8E\u5224\u65AD\u4F20\u64AD\u6D3B\u8DC3\u5EA6\uFF0C\u4E0D\u4EE3\u8868\u641C\u7D22\u9700\u6C42\u6216\u9500\u552E\u589E\u957F"
      ],
      gaps: ["\u5C1A\u672A\u4E0E\u5B98\u7F51\u5546\u54C1\u3001\u5173\u952E\u8BCD\u8D8B\u52BF\u548C\u5E7F\u544A\u6570\u636E\u4EA4\u53C9\u9A8C\u8BC1"]
    });
  }
  return findings;
}
function buildSourceCoverage(state, collector = null, freeData = null) {
  const latest = (values) => values.filter(Boolean).map((value) => value.slice(0, 10)).sort().reverse()[0] || "\u5C1A\u65E0\u6570\u636E";
  const collectedProducts = collector?.observations || [];
  const realProducts = state.products.filter(
    (item) => item.dataNature !== "demo"
  );
  const realAds = state.ads.filter((item) => item.dataNature !== "demo");
  const realKeywords = state.keywords.filter(
    (item) => item.dataNature !== "demo"
  );
  const trendKeywords = realKeywords.filter((item) => item.series.length >= 2);
  const publicProducts = freeData?.signals.filter((item) => item.kind === "product").length || 0;
  const publicScience = freeData?.signals.filter(
    (item) => ["ingredient_profile", "research", "trial"].includes(item.kind)
  ).length || 0;
  const publicRegulatory = freeData?.signals.filter(
    (item) => ["regulatory", "safety_aggregate"].includes(item.kind)
  ).length || 0;
  const publicContent = freeData?.signals.filter((item) => ["content", "news"].includes(item.kind)).length || 0;
  return [
    {
      key: "products",
      label: "\u5546\u54C1\u4E0E\u516C\u5F00\u6807\u7B7E",
      count: realProducts.length + collectedProducts.length + publicProducts,
      lastUpdated: collectedProducts.length && collector?.generatedAt?.slice(0, 10) || latest(realProducts.map((item) => item.firstSeenAt)),
      status: realProducts.length + collectedProducts.length + publicProducts ? "partial" : "missing",
      automated: realProducts.some((item) => Boolean(item.sourceProvider)) || !!collector?.configuredSites || state.sites.some((site) => site.collectorMode === "automatic"),
      note: "\u5E73\u53F0\u5546\u54C1\u3001\u5B98\u7F51\u4E8B\u5B9E\u4E0ENIH DSLD\u516C\u5F00\u6807\u7B7E\uFF1B\u652F\u6301\u6BCF\u65E5\u5165\u9009\u8BCD\u53D1\u73B0"
    },
    {
      key: "ads",
      label: "\u5E7F\u544A\u4E0E\u843D\u5730\u9875",
      count: realAds.length,
      lastUpdated: latest(realAds.map((item) => item.firstSeenAt)),
      status: realAds.length > 0 ? "partial" : "missing",
      automated: realAds.some((item) => item.dataNature === "collected"),
      note: "\u652F\u6301\u6BCF\u65E5\u5165\u9009\u8BCD\u53D1\u73B0\uFF1B\u5E7F\u544A\u4E0D\u5355\u72EC\u8BC1\u660E\u65B0\u54C1"
    },
    {
      key: "keywords",
      label: "\u5173\u952E\u8BCD",
      count: realKeywords.length,
      lastUpdated: latest(realKeywords.map((item) => item.updatedAt)),
      status: realKeywords.length > 0 ? "partial" : "missing",
      automated: false,
      note: "\u7528\u6237\u8868\u8FBE\u3001\u5173\u8054\u5546\u54C1\u548C\u7AD9\u70B9\u8986\u76D6"
    },
    {
      key: "trends",
      label: "\u8D8B\u52BF\u65F6\u5E8F",
      count: trendKeywords.length,
      lastUpdated: latest(trendKeywords.map((item) => item.updatedAt)),
      status: trendKeywords.length > 0 ? "partial" : "missing",
      automated: false,
      note: "\u9700\u6C42\u53D8\u5316\u9A8C\u8BC1\uFF1B\u7F51\u9875\u7AEF\u6570\u636E\u6309\u67E5\u8BE2\u6279\u6B21\u89E3\u91CA"
    },
    {
      key: "science",
      label: "\u79D1\u7814\u4E0E\u6210\u5206\u6863\u6848",
      count: publicScience,
      lastUpdated: freeData?.generatedAt?.slice(0, 10) || "\u5C1A\u65E0\u6570\u636E",
      status: publicScience > 0 ? "available" : "missing",
      automated: true,
      note: "PubMed\u3001ClinicalTrials.gov\u4E0EPubChem"
    },
    {
      key: "regulatory",
      label: "\u76D1\u7BA1\u4E0E\u5B89\u5168\u7EBF\u7D22",
      count: publicRegulatory,
      lastUpdated: freeData?.generatedAt?.slice(0, 10) || "\u5C1A\u65E0\u6570\u636E",
      status: publicRegulatory > 0 ? "available" : "missing",
      automated: true,
      note: "openFDA\u53EC\u56DE\u4E0ECAERS\u6C47\u603B"
    },
    {
      key: "content",
      label: "\u65B0\u95FB\u4E0E\u5185\u5BB9\u4FE1\u53F7",
      count: publicContent,
      lastUpdated: freeData?.generatedAt?.slice(0, 10) || "\u5C1A\u65E0\u6570\u636E",
      status: publicContent > 0 ? "partial" : "missing",
      automated: true,
      note: "GDELT\u4E0E\u53EF\u9009YouTube\u514D\u8D39\u914D\u989D"
    },
    {
      key: "supply",
      label: "\u4F9B\u5E94\u94FE\u53EF\u884C\u6027",
      count: 0,
      lastUpdated: "\u5C1A\u672A\u63A5\u5165",
      status: "missing",
      automated: false,
      note: "MOQ\u3001\u6210\u672C\u3001\u4EA4\u671F\u3001\u539F\u6599\u3001\u8BA4\u8BC1\u548C\u5408\u89C4"
    }
  ];
}
function buildRadarReport(findings, windowDays, marketLabel, appName = "\u8DE8\u5883\u9009\u54C1\u76D1\u63A7\u5E73\u53F0") {
  const products = findings.filter((item) => item.type === "product");
  const concepts = findings.filter((item) => item.type === "concept");
  const ingredients3 = findings.filter((item) => item.type === "ingredient");
  const ads = findings.filter((item) => item.type === "ad");
  const strongest = [...findings].filter((item) => item.businessScore !== null).sort((a, b) => (b.businessScore || 0) - (a.businessScore || 0))[0];
  return [
    `${appName} \xB7 \u65B0\u54C1\u96F7\u8FBE${windowDays}\u5929\u5206\u6790\u62A5\u544A`,
    `\u5E02\u573A\uFF1A${marketLabel}`,
    `\u751F\u6210\u65F6\u95F4\uFF1A${(/* @__PURE__ */ new Date()).toLocaleString("zh-CN")}`,
    "",
    `\u53D1\u73B0\u6982\u51B5\uFF1A${products.length}\u4E2A\u5546\u54C1\u53D1\u73B0\uFF08${products.filter((item) => item.status === "confirmed").length}\u4E2A\u6765\u6E90\u786E\u8BA490\u5929\u5185\u4E0A\u67B6\uFF09\uFF0C${ads.length}\u6761\u65B0\u5E7F\u544A\u7EBF\u7D22\uFF0C${concepts.length}\u4E2A\u5356\u70B9/\u8BDD\u9898\u7EBF\u7D22\uFF0C${ingredients3.length}\u4E2A\u6210\u5206\u7EBF\u7D22\u3002`,
    strongest ? `\u5F53\u524D\u7EBF\u7D22\u8BC4\u5206\u8F83\u9AD8\u9879\uFF1A${strongest.title}\uFF08\u8BC1\u636E\u5B8C\u6574\u5EA6${strongest.confidenceScore}\uFF0C\u7EBF\u7D22\u8BC4\u5206${strongest.businessScore}\uFF09\u3002` : findings.length ? "\u5F53\u524D\u5019\u9009\u7F3A\u5C11\u76F4\u63A5\u5173\u8054\u7684\u6709\u6548\u8D8B\u52BF\u6216\u8FD1\u671F\u5E7F\u544A\uFF0C\u7EBF\u7D22\u8BC4\u5206\u4E3A\u6570\u636E\u4E0D\u8DB3\u3002" : "\u5F53\u524D\u6CA1\u6709\u8FBE\u5230\u89C2\u5BDF\u7A97\u53E3\u548C\u5E02\u573A\u6761\u4EF6\u7684\u5019\u9009\u3002",
    "",
    "\u5224\u65AD\u53E3\u5F84\uFF1A\u9996\u6B21\u53D1\u73B0\u4E0D\u7B49\u4E8E\u9996\u6B21\u4E0A\u5E02\uFF1B\u5356\u70B9\u548C\u6210\u5206\u51FA\u73B0\u4E0D\u8BC1\u660E\u65B0\u9896\u6027\uFF1B\u5E7F\u544A\u4E0D\u5355\u72EC\u8BC1\u660E\u65B0\u54C1\u3002\u7EBF\u7D22\u8BC4\u5206\u4EC5\u53C2\u8003\u76F4\u63A5\u5173\u8054\u7684\u8D8B\u52BF\u3001\u8FD1\u671F\u5E7F\u544A\u4E0E\u54C1\u724C\u91C7\u7528\uFF0C\u4E0D\u5305\u542B\u6210\u672C\u3001\u5229\u6DA6\u3001\u4F9B\u5E94\u94FE\u6216\u5408\u89C4\u7ED3\u8BBA\u3002",
    "",
    ...findings.slice(0, 10).flatMap((item, index) => [
      `${index + 1}. [${item.type === "ad" ? "\u5E7F\u544A" : item.type === "product" ? "\u5546\u54C1" : item.type === "concept" ? "\u6982\u5FF5" : "\u6210\u5206"}] ${item.title}`,
      `   ${item.subtitle}\uFF5C\u8BC1\u636E\u5B8C\u6574\u5EA6 ${item.confidenceScore}\uFF5C\u7EBF\u7D22\u8BC4\u5206 ${item.businessScore ?? "\u6570\u636E\u4E0D\u8DB3"}`,
      `   \u4F9D\u636E\uFF1A${item.rationale.join("\uFF1B")}`,
      item.gaps.length > 0 ? `   \u6570\u636E\u7F3A\u53E3\uFF1A${item.gaps.join("\uFF1B")}` : "   \u6570\u636E\u7F3A\u53E3\uFF1A\u65E0\u5173\u952E\u7F3A\u53E3"
    ]),
    "",
    "\u8BF4\u660E\uFF1A\u6F14\u793A\u6837\u672C\u53EA\u7528\u4E8E\u9A8C\u8BC1\u4EA4\u4E92\u548C\u8BA1\u7B97\u89C4\u5219\uFF0C\u4E0D\u6784\u6210\u771F\u5B9E\u5E02\u573A\u7ED3\u8BBA\u3002\u6B63\u5F0F\u62A5\u544A\u5E94\u5173\u95ED\u201C\u5305\u542B\u6F14\u793A\u6837\u672C\u201D\u3002"
  ].join("\n");
}

// server/product-names.mjs
var ingredients2 = {
  "dihydromyricetin (dhm)": "\u4E8C\u6C22\u6768\u6885\u7D20 (DHM)",
  "dihydromyricetin dhm": "\u4E8C\u6C22\u6768\u6885\u7D20 (DHM)",
  dihydromyricetin: "\u4E8C\u6C22\u6768\u6885\u7D20",
  "cissus quadrangularis": "\u56DB\u68F1\u767D\u7C89\u85E4",
  "huperzine a": "\u77F3\u6749\u78B1\u7532",
  "nootropic stack": "\u4FC3\u667A\u914D\u65B9\u7EC4\u5408",
  "alpha gpc": "\u7518\u6CB9\u78F7\u9178\u80C6\u78B1",
  "alpha-gpc": "\u7518\u6CB9\u78F7\u9178\u80C6\u78B1",
  uridine: "\u5C3F\u82F7",
  dhea: "\u8131\u6C22\u8868\u96C4\u916E",
  dhm: "\u4E8C\u6C22\u6768\u6885\u7D20 (DHM)",
  "magnesium glycinate": "\u7518\u6C28\u9178\u9541",
  "magnesium citrate": "\u67E0\u6AAC\u9178\u9541",
  "creatine monohydrate": "\u4E00\u6C34\u808C\u9178",
  "apple cider vinegar": "\u82F9\u679C\u918B",
  "fish oil": "\u9C7C\u6CB9",
  "omega 3": "Omega-3\u8102\u80AA\u9178",
  "omega-3": "Omega-3\u8102\u80AA\u9178",
  "vitamin d3": "\u7EF4\u751F\u7D20D3",
  "vitamin b12": "\u7EF4\u751F\u7D20B12",
  "vitamin c": "\u7EF4\u751F\u7D20C",
  "vitamin d": "\u7EF4\u751F\u7D20D",
  "protein powder": "\u86CB\u767D\u7C89",
  "whey protein": "\u4E73\u6E05\u86CB\u767D",
  "l-theanine": "L-\u8336\u6C28\u9178",
  "n-acetyl cysteine": "N-\u4E59\u9170\u534A\u80F1\u6C28\u9178",
  "n-acetyl-l-cysteine": "N-\u4E59\u9170\u534A\u80F1\u6C28\u9178",
  creatine: "\u808C\u9178",
  magnesium: "\u9541",
  collagen: "\u80F6\u539F\u86CB\u767D",
  probiotics: "\u76CA\u751F\u83CC",
  prebiotics: "\u76CA\u751F\u5143",
  melatonin: "\u892A\u9ED1\u7D20",
  ashwagandha: "\u5357\u975E\u9189\u8304",
  berberine: "\u5C0F\u6A97\u78B1",
  turmeric: "\u59DC\u9EC4",
  curcumin: "\u59DC\u9EC4\u7D20",
  multivitamins: "\u590D\u5408\u7EF4\u751F\u7D20",
  multivitamin: "\u590D\u5408\u7EF4\u751F\u7D20",
  electrolytes: "\u7535\u89E3\u8D28",
  electrolyte: "\u7535\u89E3\u8D28",
  protein: "\u86CB\u767D\u8D28",
  zinc: "\u950C",
  iron: "\u94C1",
  calcium: "\u9499",
  fiber: "\u81B3\u98DF\u7EA4\u7EF4",
  psyllium: "\u6D0B\u8F66\u524D\u5B50",
  coq10: "\u8F85\u9176Q10"
};
var descriptors = {
  "dietary supplements": "\u81B3\u98DF\u8865\u5145\u5242",
  "dietary supplement": "\u81B3\u98DF\u8865\u5145\u5242",
  supplements: "\u8865\u5145\u5242",
  supplement: "\u8865\u5145\u5242",
  extracts: "\u63D0\u53D6\u7269",
  extract: "\u63D0\u53D6\u7269",
  softgels: "\u8F6F\u80F6\u56CA",
  capsules: "\u80F6\u56CA",
  capsule: "\u80F6\u56CA",
  tablets: "\u7247\u5242",
  tablet: "\u7247\u5242",
  gummies: "\u8F6F\u7CD6",
  gummy: "\u8F6F\u7CD6",
  powder: "\u7C89\u5242",
  drops: "\u6EF4\u5242",
  liquid: "\u6DB2\u4F53"
};
var escape = (value) => value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
function glossaryPattern(glossary2) {
  const terms = Object.keys(glossary2).sort((a, b) => b.length - a.length).map(escape).join("|");
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${terms})(?![\\p{L}\\p{N}])`, "giu");
}
var ingredientPattern = glossaryPattern(ingredients2);
var descriptorPattern = glossaryPattern(descriptors);
function productChineseName(record) {
  if (typeof record?.titleZh === "string" && record.titleZh.trim())
    return record.titleZh.trim();
  if (typeof record?.title !== "string" || !record.title.trim()) return "";
  const title = record.title.trim();
  const brand = typeof record.brand === "string" ? record.brand.trim() : "";
  const parts = brand ? title.split(new RegExp(`(${escape(brand)})`, "giu")) : [title];
  let matched = false;
  const translated = parts.map((part, index) => {
    if (brand && index % 2) return part;
    return part.replace(ingredientPattern, (word) => {
      matched = true;
      return ingredients2[word.toLowerCase()];
    });
  });
  if (!matched) return /\p{Script=Han}/u.test(title) ? title : "";
  return translated.map((part, index) => brand && index % 2 ? part : part.replace(descriptorPattern, (word) => descriptors[word.toLowerCase()])).join("").replaceAll(/([\p{Script=Han}])\s+(?=[\p{Script=Han}])/gu, "$1");
}

// apps/web-antd/src/views/intelligence/keyword-names.ts
var glossary = {
  "l theanine": "L-\u8336\u6C28\u9178",
  "l-theanine": "L-\u8336\u6C28\u9178",
  "prebiotic fiber": "\u76CA\u751F\u5143\u81B3\u98DF\u7EA4\u7EF4",
  "vitamin b": "\u7EF4\u751F\u7D20B",
  "goat milk formula": "\u7F8A\u5976\u914D\u65B9",
  "infant formula": "\u5A74\u513F\u914D\u65B9\u5976\u7C89",
  "electrolyte powder": "\u7535\u89E3\u8D28\u7C89",
  "pre-workout": "\u8FD0\u52A8\u524D\u8865\u5145\u5242",
  "\u0111\u1ED3ng h\u1ED3": "\u624B\u8868",
  menopause: "\u66F4\u5E74\u671F",
  supplements: "\u8865\u5145\u5242",
  supplement: "\u8865\u5145\u5242",
  prebiotic: "\u76CA\u751F\u5143",
  probiotic: "\u76CA\u751F\u83CC",
  "magnesium glycinate": "\u7518\u6C28\u9178\u9541",
  "magnesium citrate": "\u67E0\u6AAC\u9178\u9541",
  "creatine monohydrate": "\u4E00\u6C34\u808C\u9178",
  "fish oil": "\u9C7C\u6CB9",
  "omega 3": "Omega-3\u8102\u80AA\u9178",
  "omega-3": "Omega-3\u8102\u80AA\u9178",
  "long ch\xE2u": "Long Ch\xE2u\u836F\u623F",
  "d\u1EA7u c\xE1": "\u9C7C\u6CB9",
  nh\u1EADt: "\u65E5\u672C",
  "side effects": "\u526F\u4F5C\u7528",
  "sugar free": "\u65E0\u7CD6",
  "sugar-free": "\u65E0\u7CD6",
  "no sugar": "\u65E0\u7CD6",
  "weight loss": "\u4F53\u91CD\u7BA1\u7406",
  "apple cider vinegar": "\u82F9\u679C\u918B",
  "vitamin d3": "\u7EF4\u751F\u7D20D3",
  "vitamin c": "\u7EF4\u751F\u7D20C",
  "vitamin d": "\u7EF4\u751F\u7D20D",
  "vitamin b12": "\u7EF4\u751F\u7D20B12",
  "for women": "\u9002\u7528\u4E8E\u5973\u6027",
  "for men": "\u9002\u7528\u4E8E\u7537\u6027",
  "for kids": "\u9002\u7528\u4E8E\u513F\u7AE5",
  "for sleep": "\u7528\u4E8E\u7761\u7720",
  "for anxiety": "\u7528\u4E8E\u7126\u8651\u76F8\u5173\u641C\u7D22",
  "gut health": "\u80A0\u9053\u5065\u5EB7",
  "protein powder": "\u86CB\u767D\u7C89",
  electrolyte: "\u7535\u89E3\u8D28",
  electrolytes: "\u7535\u89E3\u8D28",
  "dietary supplement": "\u81B3\u98DF\u8865\u5145\u5242",
  "dietary supplements": "\u81B3\u98DF\u8865\u5145\u5242",
  "nsf certified": "NSF\u8BA4\u8BC1",
  "third party tested": "\u7B2C\u4E09\u65B9\u68C0\u6D4B",
  creatine: "\u808C\u9178",
  creatina: "\u808C\u9178",
  magnesium: "\u9541",
  magnesio: "\u9541",
  magie: "\u9541",
  gummies: "\u8F6F\u7CD6",
  gummy: "\u8F6F\u7CD6",
  gomitas: "\u8F6F\u7CD6",
  "k\u1EB9o d\u1EBBo": "\u8F6F\u7CD6",
  capsules: "\u80F6\u56CA",
  capsule: "\u80F6\u56CA",
  tablets: "\u7247\u5242",
  tablet: "\u7247\u5242",
  powder: "\u7C89\u5242",
  pills: "\u4E38\u5242",
  liquid: "\u6DB2\u4F53",
  drops: "\u6EF4\u5242",
  collagen: "\u80F6\u539F\u86CB\u767D",
  col\u00E1geno: "\u80F6\u539F\u86CB\u767D",
  probiotics: "\u76CA\u751F\u83CC",
  prebiotics: "\u76CA\u751F\u5143",
  melatonin: "\u892A\u9ED1\u7D20",
  ashwagandha: "\u5357\u975E\u9189\u8304",
  berberine: "\u5C0F\u6A97\u78B1",
  turmeric: "\u59DC\u9EC4",
  curcumin: "\u59DC\u9EC4\u7D20",
  multivitamin: "\u590D\u5408\u7EF4\u751F\u7D20",
  multivitamins: "\u590D\u5408\u7EF4\u751F\u7D20",
  protein: "\u86CB\u767D\u8D28",
  whey: "\u4E73\u6E05",
  zinc: "\u950C",
  iron: "\u94C1",
  calcium: "\u9499",
  fiber: "\u81B3\u98DF\u7EA4\u7EF4",
  psyllium: "\u6D0B\u8F66\u524D\u5B50",
  coq10: "\u8F85\u9176Q10",
  vegan: "\u7EAF\u7D20",
  organic: "\u6709\u673A",
  benefits: "\u4F5C\u7528\u76F8\u5173\u4FE1\u606F",
  dosage: "\u7528\u91CF",
  reviews: "\u8BC4\u4EF7",
  review: "\u8BC4\u4EF7",
  best: "\u6700\u4F73",
  vs: "\u5BF9\u6BD4",
  versus: "\u5BF9\u6BD4",
  sleep: "\u7761\u7720",
  women: "\u5973\u6027",
  men: "\u7537\u6027",
  kids: "\u513F\u7AE5"
};
var escape2 = (value) => value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
var patterns = Object.entries(glossary).toSorted((a, b) => b[0].length - a[0].length).map(
  ([word, name]) => [
    new RegExp(
      `(?<![\\p{L}\\p{N}])${escape2(word)}(?![\\p{L}\\p{N}])`,
      "giu"
    ),
    name
  ]
);
function keywordChineseName(record) {
  if (record.termZh?.trim()) return record.termZh.trim();
  let text = record.term.normalize("NFKC").trim();
  if (/^đồng hồ omega$/iu.test(text)) return "\u6B27\u7C73\u8304\u624B\u8868";
  if (/^omega[- ]?3\s+6\s+9$/i.test(text)) return "Omega-3-6-9\u8102\u80AA\u9178";
  if (/^uống mấy viên (.+) mỗi ngày\??$/iu.test(text))
    text = text.replace(
      /^uống mấy viên (.+) mỗi ngày\??$/iu,
      "\u6BCF\u5929\u670D\u7528\u51E0\u7C92 $1"
    );
  else if (/^(.+) có tác dụng gì\??$/iu.test(text))
    text = text.replace(/^(.+) có tác dụng gì\??$/iu, "$1 \u6709\u4EC0\u4E48\u4F5C\u7528");
  else if (/^tác dụng của (.+)$/iu.test(text))
    text = text.replace(/^tác dụng của (.+)$/iu, "$1 \u7684\u4F5C\u7528");
  else if (/^tác dụng (.+)$/iu.test(text))
    text = text.replace(/^tác dụng (.+)$/iu, "$1 \u7684\u4F5C\u7528");
  else if (/^thuốc (.+)$/iu.test(text))
    text = text.replace(/^thuốc (.+)$/iu, "$1 \u5236\u5242");
  else if (/^what is (.+) good for\??$/i.test(text))
    text = text.replace(/^what is (.+) good for\??$/i, "$1 \u6709\u4EC0\u4E48\u4F5C\u7528");
  else if (/^what is (.+)\??$/i.test(text))
    text = text.replace(/^what is (.+?)\??$/i, "\u4EC0\u4E48\u662F $1");
  else if (/^how much (.+) should i take\??$/i.test(text))
    text = text.replace(/^how much (.+) should i take\??$/i, "$1 \u5E94\u6444\u5165\u591A\u5C11");
  for (const [pattern, name] of patterns) text = text.replace(pattern, name);
  return /[\p{Script=Han}]/u.test(text) ? text.replaceAll(/([\p{Script=Han}])\s+(?=[\p{Script=Han}])/gu, "$1") : "";
}

// apps/web-antd/src/views/intelligence/opportunity-text.ts
var marketNames = { US: "\u7F8E\u56FD", MX: "\u58A8\u897F\u54E5", VN: "\u8D8A\u5357" };
function opportunityChineseName(title, saved, tab) {
  if (saved?.trim()) return saved.trim();
  if (tab === "site") return "";
  if (tab === "keyword") {
    const parts = /^(.*) · (US|MX|VN)$/.exec(title);
    const term = parts?.[1] || title;
    const name2 = keywordChineseName({ term });
    return name2 ? `${name2}${parts ? ` \xB7 ${marketNames[parts[2]]}` : ""}` : "";
  }
  if (/\p{Script=Han}/u.test(title)) return "";
  const name = tab === "new" ? productChineseName({ title }) : keywordChineseName({ term: title });
  return name === title ? "" : name;
}

// apps/web-antd/src/views/intelligence/statistics-engine.ts
var marketName = (market) => ({ US: "\u7F8E\u56FD", MX: "\u58A8\u897F\u54E5", VN: "\u8D8A\u5357" })[market] || market;
function opportunityRows(state, tab) {
  const counts = /* @__PURE__ */ new Map();
  for (const p of state.products) counts.set(p.siteId, (counts.get(p.siteId) || 0) + 1);
  if (tab === "keyword") return state.keywords.filter((k) => (k.growth || 0) > 20).map((k) => {
    const title = `${k.term} \xB7 ${k.market}`;
    const titleZh = opportunityChineseName(title, k.termZh?.trim() ? `${k.termZh.trim()} \xB7 ${marketName(k.market)}` : void 0, tab);
    return { id: k.id, title, ...titleZh ? { titleZh } : {}, count: 1, description: `${k.category} \xB7 \u540C\u5E02\u573A\u8D8B\u52BF\u4E0A\u5347\u4FE1\u53F7\uFF0C\u4ECD\u9700\u72EC\u7ACB\u6765\u6E90\u9A8C\u8BC1\u3002` };
  });
  if (tab === "site") return state.sites.map((s) => ({ id: s.id, title: s.brand, ...s.brandZh?.trim() ? { titleZh: s.brandZh.trim() } : {}, count: counts.get(s.id) || 0, description: `${marketName(s.market)} \xB7 \u76EE\u524D\u53EA\u6709\u9996\u6B21\u6837\u672C\uFF0C\u5C1A\u4E0D\u80FD\u786E\u8BA4\u6301\u7EED\u6210\u957F\u3002` }));
  if (tab === "new") return state.products.map((p) => {
    const titleZh = opportunityChineseName(p.title, p.titleZh, tab);
    return { id: p.id, title: p.title, ...titleZh ? { titleZh } : {}, count: 1, description: `${p.brand} \xB7 ${marketName(p.market)} \xB7 \u65B0\u53D1\u73B0\u4E0D\u7B49\u4E8E\u65B0\u4E0A\u5E02\u3002` };
  });
  const groups = /* @__PURE__ */ new Map();
  const translations = /* @__PURE__ */ new Map();
  for (const p of state.products) {
    const key = (tab === "ingredient" ? p.ingredient : tab === "claim" ? p.claim : p.category) || "\u5F85\u8865\u5145";
    groups.set(key, (groups.get(key) || 0) + 1);
    const original = tab === "ingredient" ? p.ingredient : tab === "claim" ? p.claim : p.category;
    const translated = tab === "ingredient" ? p.ingredientZh : tab === "claim" ? p.claimZh : p.categoryZh;
    if (original && translated?.trim() && !translations.has(key)) translations.set(key, translated.trim());
  }
  return [...groups].map(([title, count]) => {
    const titleZh = opportunityChineseName(title, translations.get(title), tab);
    return { id: title, title, ...titleZh ? { titleZh } : {}, count, description: tab === "claim" ? "\u7ADE\u54C1\u6587\u6848\u8868\u8FBE\uFF0C\u4E0D\u80FD\u636E\u6B64\u8BA4\u5B9A\u79D1\u5B66\u529F\u6548\u3002" : "\u5DF2\u6574\u7406\u5173\u8054\u5546\u54C1\u6837\u672C\uFF0C\u5EFA\u8BAE\u8865\u5145\u8D8B\u52BF\u3001\u914D\u65B9\u4E0E\u5E02\u573A\u53CD\u9988\u3002" };
  }).sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));
}
function formulaOf(product) {
  if (product.formula?.fingerprint) return product.formula;
  const ingredients3 = (product.ingredientInsights || []).map((item) => item.name.trim()).filter(Boolean).map((name) => ({ name, amount: "", raw: name }));
  return { status: ingredients3.length ? product.reviewed ? "verified" : "observed" : "unknown", fingerprint: [...new Set(ingredients3.map((item) => item.name.toLowerCase()))].sort().join("|"), ingredients: ingredients3 };
}
function formulaStatistics(products) {
  const groups = /* @__PURE__ */ new Map();
  let observed = 0;
  let verified = 0;
  for (const product of products) {
    const formula = formulaOf(product);
    if (!formula.fingerprint || formula.status === "unknown") continue;
    observed++;
    if (formula.status === "verified") verified++;
    const item = groups.get(formula.fingerprint) || { ingredients: formula.ingredients.map((i) => i.name), products: 0, brands: /* @__PURE__ */ new Set(), markets: /* @__PURE__ */ new Set(), verified: 0, signal: 0 };
    item.products++;
    item.brands.add(product.brand);
    item.markets.add(product.market);
    if (formula.status === "verified") item.verified++;
    item.signal += Math.log10(1 + Math.max(0, Number(product.sourceMetrics?.reviewCount) || 0)) * 10;
    groups.set(formula.fingerprint, item);
  }
  const rows = [...groups].map(([key, item]) => ({ id: key, key, ingredients: item.ingredients, brands: [...item.brands], markets: [...item.markets], products: item.products, verified: item.verified, score: Math.round(item.products * 20 + item.brands.size * 10 + Math.min(50, Math.log10(1 + item.signal) * 15)) })).sort((a, b) => b.score - a.score || b.products - a.products || a.id.localeCompare(b.id));
  return { rows, coverage: { total: products.length, observed, verified, percent: products.length ? Math.round(observed / products.length * 100) : 0 } };
}
function radarStatistics(findings) {
  const counts = { ad: 0, product: 0, concept: 0, ingredient: 0, verified: 0 };
  const activity = {};
  let confirmedProducts = 0;
  let scored = 0;
  let sum = 0;
  for (const item of findings) {
    counts[item.type]++;
    if (item.type === "product" && item.status === "confirmed") confirmedProducts++;
    if (item.confidenceScore >= 70) counts.verified++;
    if (item.businessScore !== null) {
      sum += item.businessScore;
      scored++;
    }
    const day3 = item.firstSeenAt.slice(0, 10);
    activity[day3] ||= {};
    activity[day3][item.type] = (activity[day3][item.type] || 0) + 1;
  }
  return { counts, confirmedProducts, scored, averageScore: scored ? Math.round(sum / scored) : null, activity };
}

// apps/web-antd/src/views/intelligence/product-decisions.ts
function productDataSource(product) {
  if (product.sourceProvider)
    return `${product.sourceProvider} \xB7 ${product.sourcePlatform || "\u5E73\u53F0\u5546\u54C1"}`;
  if (product.dataNature === "demo") return "\u6F14\u793A\u6837\u672C";
  return product.siteId ? "\u5B98\u7F51\u5B9E\u91C7" : "\u4EBA\u5DE5\u5BFC\u5165 / \u6765\u6E90\u5F85\u786E\u8BA4";
}
var DAY4 = 864e5;
var day2 = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return Number.NaN;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value ? parsed : Number.NaN;
};
var sourceOf = (value) => `${value.provider} \xB7 ${value.platform} \xB7 ${value.market}`;
var periodName = { day: "\u65E5", week: "\u5468", month: "\u6708" };
function validPoint(point, period, now) {
  const start = day2(point.start), end = day2(point.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || end + DAY4 > now || point.partial || typeof point.value !== "number" || !Number.isFinite(point.value) || point.value < 0)
    return false;
  if (period === "day") return start === end;
  if (period === "week") return end - start === 6 * DAY4;
  const date2 = new Date(start);
  return date2.getUTCDate() === 1 && end === Date.UTC(date2.getUTCFullYear(), date2.getUTCMonth() + 1, 0);
}
function productDecisions(product, now = Date.now()) {
  if (product.listSummary && product.decisionTags) return product.decisionTags;
  const result = [];
  const data = product.decisionData;
  const listing = data?.listing;
  if (listing && discoveryDecision(product, "product", now).isNew === true) {
    result.push({
      key: "new_product",
      label: "\u65B0\u54C1",
      color: "purple",
      reason: `\u5E73\u53F0\u4E0A\u67B6\u65E5\u671F ${listing.date}\uFF0C\u8DDD\u89C2\u5BDF\u65E5\u4E0D\u8D85\u8FC790\u5929\uFF1B\u4E0D\u4EE3\u8868\u54C1\u724C\u9996\u6B21\u63A8\u51FA\u3002`,
      source: sourceOf(listing),
      date: listing.collectedAt,
      evidenceUrl: listing.evidenceUrl
    });
  }
  let hasTrend = false, stale = false;
  const seen = /* @__PURE__ */ new Set();
  for (const series of [...data?.series || []].toSorted(
    (a, b) => Date.parse(b.collectedAt) - Date.parse(a.collectedAt)
  )) {
    if (!series.provider || !series.platform || !series.productId || series.market !== product.market || ![
      "sales_volume",
      "sales_rank",
      "shopping_rank",
      "keywords_count",
      "review_count"
    ].includes(series.metric) || !["day", "week", "month"].includes(series.period) || !Array.isArray(series.points) || !Number.isFinite(Date.parse(series.collectedAt)) || Date.parse(series.collectedAt) > now)
      continue;
    const identity = [
      series.provider,
      series.platform,
      series.market,
      series.productId,
      series.metric,
      series.period
    ].join(":");
    if (seen.has(identity)) continue;
    seen.add(identity);
    const duplicates = /* @__PURE__ */ new Map();
    for (const point of series.points)
      duplicates.set(point.start, (duplicates.get(point.start) || 0) + 1);
    const points = series.points.filter(
      (p) => duplicates.get(p.start) === 1 && validPoint(p, series.period, now)
    ).toSorted((a, b) => day2(a.start) - day2(b.start));
    const current = points.at(-1), previous = points.at(-2);
    if (!current || !previous || day2(current.start) !== day2(previous.end) + DAY4)
      continue;
    if (now - day2(current.end) > { day: 7, week: 21, month: 45 }[series.period] * DAY4) {
      stale = true;
      continue;
    }
    if (["sales_rank", "shopping_rank"].includes(series.metric) && (!current.value || !previous.value))
      continue;
    hasTrend = true;
    const suffix = `${series.platform}${periodName[series.period]}`;
    const detail = `${previous.start}\uFF5E${previous.end}\uFF1A${previous.value}\uFF1B${current.start}\uFF5E${current.end}\uFF1A${current.value}\u3002`;
    const add = (key, label, color, reason, change) => result.push({
      key,
      label,
      color,
      reason: `${detail}${reason}`,
      source: sourceOf(series),
      date: series.collectedAt,
      evidenceUrl: series.evidenceUrl,
      change
    });
    const tail = [current];
    for (let i = points.length - 2; i >= 0 && tail.length < 12; i--) {
      const point = points[i];
      const firstPoint = tail[0];
      if (!point || !firstPoint || day2(firstPoint.start) !== day2(point.end) + DAY4)
        break;
      tail.unshift(point);
    }
    if (series.metric === "sales_volume" && tail.length >= 4 && tail.slice(0, -1).every((p) => p.value === 0) && current.value > 0) {
      add(
        "emerging",
        `${suffix}\u9500\u91CF\u65B0\u51FA\u73B0\u4FE1\u53F7`,
        "cyan",
        "\u6B64\u524D\u81F3\u5C11\u4E09\u4E2A\u5B8C\u6574\u5468\u671F\u9500\u91CF\u6307\u6807\u4E3A0\uFF0C\u6700\u8FD1\u51FA\u73B0\u6B63\u503C\uFF1B\u4E0D\u8BA1\u7B97\u96F6\u57FA\u6570\u589E\u957F\u7387\uFF0C\u4E5F\u4E0D\u636E\u6B64\u8BA4\u5B9A\u65B0\u54C1\u3002"
      );
      continue;
    }
    const growth = previous.value > 0 ? (current.value - previous.value) / previous.value * 100 : void 0;
    if (growth === void 0 || !Number.isFinite(growth)) {
      add(
        "low_base",
        `${suffix}\u96F6\u57FA\u6570`,
        "orange",
        "\u524D\u671F\u57FA\u6570\u4E3A0\uFF0C\u4E0D\u80FD\u8BA1\u7B97\u767E\u5206\u6BD4\uFF1B\u5F53\u524D\u6570\u636E\u4E0D\u7B49\u540C\u4E8E\u8FDE\u7EED\u589E\u957F\u3002"
      );
      continue;
    }
    if (series.metric === "sales_rank" || series.metric === "shopping_rank") {
      if (growth <= -20)
        add(
          "rank_improving",
          `${suffix}${series.metric === "shopping_rank" ? "Shopping" : "\u9500\u91CF"}\u6392\u540D\u6539\u5584`,
          "blue",
          "\u6392\u540D\u6570\u5B57\u964D\u4F4E\u8868\u793A\u4F4D\u7F6E\u6539\u5584\uFF0C\u4E0D\u7B49\u4E8E\u9500\u91CF\u589E\u957F\u3002",
          growth
        );
      else if (growth >= 20)
        add(
          "rank_declining",
          `${suffix}\u6392\u540D\u56DE\u843D`,
          "orange",
          "\u6392\u540D\u6570\u5B57\u589E\u52A0\u8868\u793A\u4F4D\u7F6E\u56DE\u843D\u3002",
          growth
        );
      else
        add(
          "rank_stable",
          `${suffix}\u6392\u540D\u53D8\u5316\u6709\u9650`,
          "default",
          "\u6392\u540D\u53D8\u5316\u672A\u8FBE\u523020%\u7684\u63D0\u793A\u9608\u503C\u3002",
          growth
        );
      continue;
    }
    if (series.metric === "review_count") {
      add(
        "review_activity",
        `${suffix}\u8BC4\u8BBA\u6570${growth > 0 ? "\u589E\u52A0" : growth < 0 ? "\u51CF\u5C11" : "\u4E0D\u53D8"}`,
        "blue",
        `\u8BC4\u8BBA\u6570\u7531${previous.value}\u53D8\u4E3A${current.value}\uFF0C\u53D8\u5316${growth.toFixed(1)}%\uFF1B\u8BC4\u8BBA\u6307\u6807\u4E0D\u7B49\u4E8E\u9500\u91CF\u3002`,
        growth
      );
      continue;
    }
    if (series.metric === "keywords_count") {
      if (growth >= 20)
        add(
          "coverage_growing",
          `${suffix}\u641C\u7D22\u8986\u76D6\u6269\u5927`,
          "blue",
          "\u5546\u54C1\u8986\u76D6\u5173\u952E\u8BCD\u6570\u589E\u52A0\uFF0C\u4E0D\u7B49\u4E8E\u9500\u91CF\u6216\u70B9\u51FB\u589E\u957F\u3002",
          growth
        );
      else if (growth <= -20)
        add(
          "coverage_declining",
          `${suffix}\u641C\u7D22\u8986\u76D6\u7F29\u5C0F`,
          "orange",
          "\u5546\u54C1\u8986\u76D6\u5173\u952E\u8BCD\u6570\u51CF\u5C11\u3002",
          growth
        );
      else
        add(
          "coverage_stable",
          `${suffix}\u641C\u7D22\u8986\u76D6\u53D8\u5316\u6709\u9650`,
          "default",
          "\u8986\u76D6\u53D8\u5316\u672A\u8FBE\u523020%\u7684\u63D0\u793A\u9608\u503C\u3002",
          growth
        );
      continue;
    }
    const peakIndex = tail.length - 3;
    const baseline = tail.slice(0, peakIndex);
    const baselineValues = baseline.map((p) => p.value).toSorted((a, b) => a - b);
    const median = baselineValues[Math.floor(baselineValues.length / 2)] || 0;
    const peak = tail[peakIndex];
    if (peak && baseline.length >= 3 && median >= 20 && peak.value >= median * 3 && tail.slice(peakIndex + 1).every((p) => p.value <= median * 1.5)) {
      add(
        "spike",
        `${suffix}\u9500\u91CF\u5076\u53D1\u5C16\u5CF0`,
        "orange",
        `\u5CF0\u503C\u5468\u671F ${peak.start} \u6307\u6807${peak.value}\uFF0C\u81F3\u5C11\u662F\u524D\u671F\u4E2D\u4F4D\u6570${median}\u76843\u500D\uFF0C\u540E\u4E24\u4E2A\u5468\u671F\u5DF2\u56DE\u843D\u81F3\u4E2D\u4F4D\u65701.5\u500D\u4EE5\u5185\u3002`
      );
      continue;
    }
    const sign = growth >= 0 ? "+" : "";
    if (growth >= 20 && previous.value < 20)
      add(
        "low_base",
        `${suffix}\u9500\u91CF\u4F4E\u57FA\u6570\u589E\u957F`,
        "orange",
        `\u53D8\u5316${sign}${growth.toFixed(1)}%\uFF0C\u524D\u671F\u6307\u6807\u4E0D\u8DB320\uFF0C\u4E0D\u6807\u8BB0\u6301\u7EED\u589E\u957F\u3002`,
        growth
      );
    else if (growth >= 20) {
      add(
        "growing",
        `${suffix}\u9500\u91CF\u8FD1\u671F\u589E\u957F`,
        "green",
        `\u53D8\u5316${sign}${growth.toFixed(1)}%\uFF0C\u8FBE\u523020%\u7684\u63D0\u793A\u9608\u503C\u3002\u9500\u91CF\u53E3\u5F84\u4EE5\u5E73\u53F0\u4E3A\u51C6\u3002`,
        growth
      );
      const last = tail.slice(-4);
      if (last.length === 4 && (last[0]?.value ?? 0) >= 20 && last.slice(1).every((p, i) => last[i] !== void 0 && p.value > last[i].value))
        add(
          "sustained",
          `${suffix}\u9500\u91CF\u6301\u7EED\u589E\u957F`,
          "green",
          "\u6700\u8FD1\u56DB\u4E2A\u5B8C\u6574\u89C2\u6D4B\u503C\u8FDE\u7EED\u4E0A\u5347\uFF0C\u5F62\u6210\u4E09\u4E2A\u8FDE\u7EED\u589E\u957F\u5468\u671F\u3002"
        );
    } else if (growth <= -20)
      add(
        "declining",
        `${suffix}\u9500\u91CF\u8FD1\u671F\u56DE\u843D`,
        "orange",
        `\u53D8\u5316${growth.toFixed(1)}%\uFF0C\u8FBE\u5230-20%\u7684\u63D0\u793A\u9608\u503C\u3002`,
        growth
      );
    else
      add(
        "stable",
        `${suffix}\u9500\u91CF\u53D8\u5316\u6709\u9650`,
        "default",
        `\u53D8\u5316${sign}${growth.toFixed(1)}%\uFF0C\u672A\u8FBE\u5230\u589E\u957F\u6216\u56DE\u843D\u9608\u503C\u3002`,
        growth
      );
  }
  const first = Date.parse(product.firstSeenAt || "");
  if (Number.isFinite(first) && first <= now && now - first < 14 * DAY4)
    result.push({
      key: "first_seen",
      label: "\u9996\u6B21\u53D1\u73B0",
      color: "default",
      reason: "\u7CFB\u7EDF\u5728\u6700\u8FD114\u5929\u9996\u6B21\u91C7\u96C6\u5230\u8BE5\u5546\u54C1\uFF0C\u4E0D\u8868\u793A\u5546\u54C1\u521A\u4E0A\u67B6\u3002",
      source: "\u7CFB\u7EDF\u91C7\u96C6\u8BB0\u5F55",
      date: new Date(first).toISOString()
    });
  if (!hasTrend) {
    const steps = Object.entries(product.dataCompletion || {}).filter(
      ([key]) => key.startsWith("trend")
    );
    const states = steps.map(([, value]) => value);
    let label = stale ? "\u8D8B\u52BF\u6570\u636E\u8FC7\u65E7" : "\u8D8B\u52BF\u672A\u8BF7\u6C42";
    let reason = stale ? "\u5386\u53F2\u6570\u636E\u5DF2\u8D85\u8FC7\u65F6\u6548\u7A97\u53E3\uFF0C\u6682\u4E0D\u7528\u4E8E\u5F53\u524D\u8D8B\u52BF\u5224\u65AD\u3002" : "\u8BE5\u5546\u54C1\u5C1A\u672A\u5B8C\u6210\u5386\u53F2\u8BF7\u6C42\uFF1B\u5546\u54C1\u91C7\u96C6\u65F6\u4F1A\u81EA\u52A8\u6574\u7406\u53EF\u7528\u8D44\u6599\u3002";
    if (states.some((s) => ["queued", "running"].includes(s.status))) {
      label = "\u8D8B\u52BF\u8865\u5168\u4E2D";
      reason = "\u5DF2\u8FDB\u5165\u540E\u53F0\u8865\u5168\u961F\u5217\uFF0C\u5173\u95ED\u9875\u9762\u540E\u7EE7\u7EED\u6267\u884C\u3002";
    } else if (states.some((s) => ["failed", "unknown", "cancelled"].includes(s.status))) {
      label = "\u8D8B\u52BF\u91C7\u96C6\u672A\u5B8C\u6210";
      reason = states.filter((s) => ["failed", "unknown", "cancelled"].includes(s.status)).map((s) => s.message).join("\uFF1B");
    } else if (states.length > 0 && states.every((s) => s.status === "unsupported")) {
      label = "\u6765\u6E90\u4E0D\u63D0\u4F9B\u5386\u53F2";
      reason = states.map((s) => s.message).join("\uFF1B");
    } else if (states.length > 0 && states.every((s) => s.status === "empty")) {
      label = "\u5E73\u53F0\u6682\u65E0\u6709\u6548\u5386\u53F2";
      reason = states.map((s) => s.message).join("\uFF1B");
    } else if ((data?.series?.length || 0) > 0 && !stale) {
      label = "\u5386\u53F2\u5468\u671F\u4E0D\u8DB3";
      reason = "\u5DF2\u6709\u5386\u53F2\uFF0C\u4F46\u7F3A\u5C11\u540C\u5546\u54C1\u3001\u540C\u5E02\u573A\u3001\u540C\u6307\u6807\u7684\u76F8\u90BB\u5B8C\u6574\u5468\u671F\uFF1B\u53EF\u5728\u8BE6\u60C5\u67E5\u770B\u5B9E\u9645\u8FD4\u56DE\u503C\u3002";
    }
    result.push({
      key: stale ? "stale" : "insufficient",
      label,
      color: "default",
      reason,
      source: "\u7CFB\u7EDF\u89C4\u5219",
      date: new Date(now).toISOString()
    });
  }
  return result;
}

// apps/web-antd/src/views/intelligence/advertisers.ts
function groupAdvertisers(ads, sites) {
  const groups = /* @__PURE__ */ new Map();
  const knownSites = new Map(sites.map((s) => [s.id, s]));
  const sorted = [...ads].toSorted(
    (a, b) => (b.lastCollectedAt || "").localeCompare(a.lastCollectedAt || "")
  );
  for (const ad of sorted) {
    if (!/^\d{1,40}$/.test(String(ad.pageId || ""))) continue;
    const id = `${ad.market}:${ad.pageId}`;
    const row = groups.get(id) || {
      id,
      pageId: String(ad.pageId),
      market: ad.market,
      name: ad.brand || `\u5E7F\u544A\u4E3B ${ad.pageId}`,
      nameZh: ad.brandZh,
      adId: ad.id,
      adIds: [],
      active: 0,
      stopped: 0,
      siteIds: [],
      domains: [],
      collectedAt: void 0,
      dataNature: ad.dataNature
    };
    if (row.adIds.includes(ad.id)) continue;
    if (row.dataNature === "demo" && ad.dataNature !== "demo") {
      row.adId = ad.id;
      row.dataNature = ad.dataNature;
      row.name = ad.brand || row.name;
      row.nameZh = ad.brandZh || row.nameZh;
    }
    if (!row.nameZh && ad.brandZh) row.nameZh = ad.brandZh;
    row.adIds.push(ad.id);
    if (ad.status === "\u6295\u653E\u4E2D") row.active++;
    if (ad.status === "\u5DF2\u505C\u6B62") row.stopped++;
    for (const siteId of ad.siteIds || []) {
      const site = knownSites.get(siteId);
      if (site?.market === ad.market && !row.siteIds.includes(siteId)) {
        row.siteIds.push(siteId);
        row.domains.push(site.domain);
      }
    }
    if (ad.lastCollectedAt && Number.isFinite(Date.parse(ad.lastCollectedAt)) && (!row.collectedAt || Date.parse(ad.lastCollectedAt) > Date.parse(row.collectedAt)))
      row.collectedAt = ad.lastCollectedAt;
    groups.set(id, row);
  }
  return [...groups.values()];
}

// apps/web-antd/src/views/intelligence/site-discovery.ts
function trendRecordFields(trend) {
  return {
    growth: trend.growth,
    series: trend.series,
    trendPoints: trend.points,
    trendDailyPoints: trend.dailyPoints || [],
    trendDailyCollectedAt: trend.dailyCollectedAt,
    trendHistoryPoints: trend.historyPoints || [],
    trendHistoryResolution: trend.resolution,
    trendHistoryCollectedAt: trend.historyPoints?.length ? trend.collectedAt : void 0,
    trendHistorySourceUrl: trend.historyPoints?.length ? trend.sourceUrl : void 0,
    trendResolution: trend.resolution || "unknown",
    trendPeriod: trend.period,
    trendSourceUrl: trend.sourceUrl,
    trendCollectedAt: trend.collectedAt,
    trendDailyMessage: trend.dailyMessage,
    trendStatus: trend.series.length > 0 ? "collected" : "failed",
    trendMessage: trend.message || trend.dailyMessage || "\u5DF2\u91C7\u96C6\u4E00\u5E74\u8D8B\u52BF",
    trendRegions: trend.regions || [],
    trendRelatedTop: trend.relatedTop || [],
    trendRelatedRising: trend.relatedRising || [],
    trendInsightsStatus: trend.insightsStatus,
    trendInsightsMessage: trend.insightsMessage,
    trendInsightsPeriod: trend.insightsPeriod
  };
}
function classifyKeyword(...values) {
  const text = values.join(" ").toLocaleLowerCase();
  const rules = [
    [
      /probiotic|prebiotic|gut|digest|inulin|psyllium|fiber|fibre|men vi sinh|đường ruột|chất xơ|probiótico|digestiv/,
      "\u80A0\u9053\u4E0E\u76CA\u751F\u83CC"
    ],
    [
      /women|woman|female|menopause|prenatal|fertility|inositol|phụ nữ|nội tiết|mujer|femenin/,
      "\u5973\u6027\u5065\u5EB7"
    ],
    [
      /collagen|skin|beauty|hair|nail|anti-aging|anti aging|làm đẹp|da tóc|belleza/,
      "\u7F8E\u5BB9\u4E0E\u6297\u8870"
    ],
    [
      /weight|slim|metabolism|fat burn|keto|giảm cân|control de peso/,
      "\u4F53\u91CD\u7BA1\u7406"
    ],
    [/sleep|stress|calm|melatonin|ashwagandha|ngủ|estrés|sueño/, "\u7761\u7720\u4E0E\u538B\u529B"],
    [/protein|creatine|bcaa|workout|sport|gym|thể thao|deport/, "\u8FD0\u52A8\u8425\u517B"],
    [
      /multivitamin|vitamin|mineral|magnesium|omega|zinc|supplement|thực phẩm bổ sung|vitamina|suplemento/,
      "\u529F\u80FD\u6027\u8425\u517B"
    ]
  ];
  return rules.find(([pattern]) => pattern.test(text))?.[1] || "\u5F85\u5206\u7C7B";
}
export {
  KEYWORD_MODEL_VERSION,
  RADAR_RULES_VERSION,
  assessKeyword,
  buildCollectedRadarFindings,
  buildFreeSourceRadarFindings,
  buildRadarFindings,
  buildRadarReport,
  buildSourceCoverage,
  classifyKeyword,
  coreMetrics,
  formulaStatistics,
  fourPeriodComparisons,
  groupAdvertisers,
  opportunityRows,
  productDataSource,
  productDecisions,
  radarStatistics,
  rollingTrendComparison,
  trendComparisons,
  trendRecordFields
};
