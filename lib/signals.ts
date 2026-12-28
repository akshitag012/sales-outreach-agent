/**
 * The kind of news a lead was picked for. It gives each lead a label, colour and icon on the Outreach AI page.
 * The company lookup names it (stored as reasonKind); until then it is read from the words of the reason.
 */
export const SIGNALS = ["funding", "leader", "hiring", "expansion", "award", "event", "people", "launch", "results"] as const;
export type Signal = (typeof SIGNALS)[number];

/** What each kind covers, for the model that names it. */
export const SIGNAL_MEANS: Record<Signal, string> = {
  funding: "raised money, an investment, an IPO",
  leader: "a new or promoted leader",
  hiring: "hiring people, a growing team",
  expansion: "a new office, site or market, more capacity, buying a company",
  award: "an award, ranking or certification",
  event: "a summit, offsite, conference or other event",
  people: "a programme, benefit or policy for its own staff",
  launch: "a new product, service, course or partnership",
  results: "revenue, profit or growth figures",
};

const PEOPLE_CHIEF = "(?:ceo|cfo|coo|cto|chro|cpo|cmo|chief [a-z&, ]{2,40}? officer|managing director|md|president|vice president|vp|head of [a-z&]+|director|chairman|chairperson|chair)";
const RULES: [Signal, RegExp][] = [
  ["funding", /\b(?:series [a-h]\b|seed (?:round|funding)|raised? (?:about |over |nearly |around )?(?:usd|inr|rs\.?|[$€£₹]|\d)|funding round|raises? .{0,30}\b(?:million|crore|billion|mn|cr)\b|(?:closed|led|joined) .{0,30}\b(?:round|series)\b|anchor investors|fundrais|ipo\b|initial public offering|drhp|goes? public|secured? .{0,30}\b(?:funding|investment)|acquir(?:es|ed|ing) .{0,30}stake)/],
  ["leader", new RegExp(`\\b(?:appoint(?:s|ed|ment)?|designat(?:es|ed)|names?|named|elevat(?:es|ed)|promot(?:es|ed)|joins?|joined|takes? over|took over|hires?|hired)\\b.{0,80}\\b${PEOPLE_CHIEF}\\b|\\b(?:new|incoming) ${PEOPLE_CHIEF}\\b|\\btook charge\\b|\\bassumed (?:charge|office)\\b`)],
  ["award", /\b(?:awards?|awarded|great place to work|best (?:workplaces?|employers?|places? to work)|top employers?|recogni[sz]ed as|ranked|certified as|accolade)\b/],
  ["event", /\b(?:summit|conference|offsite|off-site|town hall|annual day|hackathon|conclave|webinar|meetup|festival|marathon|symposium|roadshow|retreat|convention|workshop series)\b/],
  ["hiring", /\b(?:hir(?:e|es|ing)|recruit(?:s|ing|ment)?|job openings?|open (?:roles|positions)|vacanc(?:y|ies)|headcount|new jobs|campus placements?|(?:add|adding|adds|create|creating) .{0,30}\b(?:jobs|roles|people|employees|staff)|doubl(?:e|ing) its (?:team|workforce|staff)|onboard(?:ed|ing) .{0,20}\d)\b/],
  ["people", /\b(?:employee|employees'|its employees|for (?:its )?(?:employees|staff)|staff|workforce|workplace|wellbeing|well-being|wellness|leadership (?:program|programme|development)|upskilling|reskilling|training (?:program|programme|academy)|culture|parental leave|maternity|engagement|learning academy|diversity|attrition)\b/],
  ["expansion", /\b(?:expan(?:d|ds|ded|ding|sion)|open(?:s|ed|ing)? .{0,60}\b(?:office|hospital|store|stores|branch|branches|centre|center|centres|centers|campus|plant|factory|facility|warehouse|clinic|clinics|outlet|outlets|unit|location|locations|hub)|new (?:office|hospital|branch|centre|center|campus|plant|factory|facility|warehouse|clinic|hub|city|cities|market|markets)|acquir(?:es|ed|ing)|acquisition|merger|merged|enters?|entered|greenfield|brownfield|added? .{0,20}\bbeds)\b/],
  ["launch", /\b(?:launch(?:es|ed|ing)?|introduc(?:es|ed|ing)|unveil(?:s|ed|ing)?|roll(?:s|ed|ing)? out|partner(?:s|ed|ing|ship)?|tie-?up|signed|collaborat(?:es|ed|ion)|starts?|started)\b/],
  ["results", /\b(?:revenue|profit|turnover|quarterly|results|growth|grew|sales (?:rose|grew|up))\b/],
];

/** From the first sentence that says something clear: later ones often add background. Null when none does. */
export function signalOf(reason: string | null | undefined): Signal | null {
  for (const s of (reason ?? "").split(/(?<=[a-z)\d][.!?])\s+(?=[A-Z])/)) {
    const text = s.toLowerCase().replace(/\s+/g, " ");
    const hit = RULES.find(([, re]) => re.test(text));
    if (hit) return hit[0];
  }
  return null;
}
