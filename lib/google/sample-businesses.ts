/**
 * Realistic sample inboxes for the demo, picked by the test email:
 *   portea...@    a home healthcare company selling to employers, insurers, hospitals and senior living
 *   coaching...@  an AI coaching and workshop business selling to companies, business schools and startups
 *
 * Every client and prospect here is fictional: invented companies and people on .test domains.
 * The threads read like real B2B mail (proposals, signed agreements, purchase orders, invoices in INR,
 * monthly reviews, replies to first outreach) so discovery, the ICP and voice learning have real material.
 */

export type SampleMessage = { from: "me" | "them"; body: string; daysAgo: number };
export type SampleThread = { subject: string; messages: SampleMessage[] };
export type SampleClient = {
  company: string;
  domain: string;
  contact: { name: string; email: string; title: string };
  threads: SampleThread[];
  /** Recurring meetings with this client, for Calendar evidence. */
  meetings?: { title: string; count: number; firstDaysAgo: number };
};
export type SampleOutreach = {
  name: string;
  title: string;
  company: string;
  domain: string;
  subject: string;
  body: string;
  reply: string;
  daysAgo: number;
};
/** The (fictional) person sending from the sample account, used for draft sign offs. */
export type SampleBusiness = { sender: { name: string; signature: string }; clients: SampleClient[]; outreach: SampleOutreach[] };

/* ---------------------------------------------------------------- Home healthcare (portea@) */

const HOME_HEALTH: SampleBusiness = {
  sender: { name: "Ananya Rao", signature: "Ananya Rao\nCorporate Partnerships, Portea Medical" },
  clients: [
    {
      company: "Veridian Infotech",
      domain: "veridian-infotech.test",
      contact: { name: "Nandini Rao", email: "nandini.rao@veridian-infotech.test", title: "CHRO" },
      threads: [
        {
          subject: "Proposal: parent care benefit for Veridian employees",
          messages: [
            { from: "me", daysAgo: 210, body: "Hi Nandini,\n\nAs discussed, attached is our proposal for a parent care benefit for Veridian's 4,200 employees in Bengaluru and Hyderabad. It covers home nursing, physiotherapy, doctor visits and lab tests at home for employees' parents, wherever they live in India.\n\nPricing: INR 1,450 per enrolled parent per year, with a care manager for every family.\n\nHappy to walk your benefits team through it on Thursday.\n\nRegards,\nAtishay" },
            { from: "them", daysAgo: 203, body: "Atishay, we reviewed this with finance. Approved for a 12 month contract starting 1 June. Signed agreement attached. Please share the onboarding plan." },
          ],
        },
        {
          subject: "Invoice INV-PC-1043 for Veridian Infotech, Q3",
          messages: [{ from: "me", daysAgo: 75, body: "Hi Nandini, please find attached invoice INV-PC-1043 for INR 9,86,000 covering 680 enrolled parents for July to September. Utilisation report attached as well." }],
        },
      ],
      meetings: { title: "Veridian parent care quarterly review", count: 3, firstDaysAgo: 170 },
    },
    {
      company: "Kaveri Assure Insurance",
      domain: "kaveri-assure.test",
      contact: { name: "Rajesh Menon", email: "rajesh.menon@kaveri-assure.test", title: "Head of Provider Network" },
      threads: [
        {
          subject: "Signed MoU: cashless home care for Kaveri Assure policyholders",
          messages: [
            { from: "me", daysAgo: 260, body: "Hi Rajesh, sharing the MoU for cashless home care (nursing, physiotherapy and post-hospitalisation care at home) for Kaveri Assure retail health policyholders in Mumbai, Pune and Bengaluru. Rate card attached." },
            { from: "them", daysAgo: 250, body: "MoU signed by our Chief Medical Officer, copy attached. We will list you on the network from next month." },
          ],
        },
        {
          subject: "Purchase order PO-KA-2291 for home care claims audit",
          messages: [{ from: "them", daysAgo: 95, body: "Raising purchase order PO-KA-2291 for INR 4,20,000 for the home care claims audit support for Q2." }],
        },
      ],
    },
    {
      company: "Nilgiri Health TPA",
      domain: "nilgiri-tpa.test",
      contact: { name: "Farah Siddiqui", email: "farah.s@nilgiri-tpa.test", title: "VP, Partnerships" },
      threads: [
        {
          subject: "Agreement for home healthcare network empanelment",
          messages: [
            { from: "me", daysAgo: 190, body: "Hi Farah, attached is the empanelment agreement for home nursing and physiotherapy across your corporate group health book. Turnaround on pre-authorisation is 4 hours." },
            { from: "them", daysAgo: 182, body: "Signed agreement attached. Our corporate clients in Chennai and Coimbatore will be the first to get access." },
          ],
        },
      ],
      meetings: { title: "Nilgiri TPA monthly ops review", count: 4, firstDaysAgo: 150 },
    },
    {
      company: "Shalimar Multispeciality Hospital",
      domain: "shalimar-hospital.test",
      contact: { name: "Dr. Kavita Joshi", email: "kavita.joshi@shalimar-hospital.test", title: "Medical Director" },
      threads: [
        {
          subject: "SOW: post-discharge care programme, Pune",
          messages: [
            { from: "me", daysAgo: 160, body: "Dear Dr. Joshi, sharing the statement of work for the post-discharge care programme: nurse visits, wound care and physiotherapy at home for orthopaedic and cardiac patients for 30 days after discharge." },
            { from: "them", daysAgo: 154, body: "SOW signed. We would like to start with the orthopaedic ward from the 15th. Our discharge coordinator will be your contact." },
          ],
        },
        {
          subject: "Invoice INV-PD-0877, Shalimar post-discharge care, October",
          messages: [{ from: "me", daysAgo: 40, body: "Dear Dr. Joshi, invoice INV-PD-0877 for INR 6,12,500 for 214 patients covered in October. Readmission numbers for the cohort are in the attached summary." }],
        },
      ],
    },
    {
      company: "Banyan Grove Senior Living",
      domain: "banyan-grove.test",
      contact: { name: "Thomas Kurian", email: "thomas.kurian@banyan-grove.test", title: "COO" },
      threads: [
        {
          subject: "Contract for on-site nursing and physiotherapy, Chennai campus",
          messages: [
            { from: "me", daysAgo: 230, body: "Hi Thomas, the services contract for a 24x7 nursing station and daily physiotherapy at the Chennai campus (180 residents) is attached via DocuSign." },
            { from: "them", daysAgo: 224, body: "Signed and returned the services contract. Residents' families have been asking for this for a while." },
          ],
        },
        {
          subject: "Invoice INV-SL-0412, Banyan Grove, November",
          messages: [{ from: "me", daysAgo: 12, body: "Hi Thomas, invoice INV-SL-0412 for INR 7,40,000 for November on-site care is attached." }],
        },
      ],
      meetings: { title: "Banyan Grove care committee", count: 3, firstDaysAgo: 120 },
    },
    {
      company: "Ridgeway Pharma",
      domain: "ridgeway-pharma.test",
      contact: { name: "Sandeep Reddy", email: "sandeep.reddy@ridgeway-pharma.test", title: "Head of HR, Manufacturing" },
      threads: [
        {
          subject: "Purchase order PO-RP-5520 for plant health camps and lab tests",
          messages: [{ from: "them", daysAgo: 120, body: "Please find purchase order PO-RP-5520 for INR 3,10,000 for health camps and lab tests at our Hyderabad and Visakhapatnam plants for 1,800 workers." }],
        },
      ],
    },
    {
      company: "Lotus Lane Retail",
      domain: "lotuslane-retail.test",
      contact: { name: "Meghna Shah", email: "meghna.shah@lotuslane-retail.test", title: "Head of Total Rewards" },
      threads: [
        {
          subject: "Proposal: elder care benefit pilot for store managers",
          messages: [
            { from: "me", daysAgo: 140, body: "Hi Meghna, attached is a proposal for a 6 month elder care benefit pilot for 900 store managers across Mumbai and Ahmedabad. INR 1,200 per parent per year, with monthly usage reports." },
            { from: "them", daysAgo: 133, body: "Approved for the pilot. Signed proposal attached. Let's launch it with the Diwali benefits communication." },
          ],
        },
        {
          subject: "Invoice INV-PC-1101 for Lotus Lane, pilot months 1 to 3",
          messages: [{ from: "me", daysAgo: 30, body: "Hi Meghna, invoice INV-PC-1101 for INR 2,34,000 for the first three months of the pilot." }],
        },
      ],
    },
    {
      company: "Silverbirch Residences",
      domain: "silverbirch.test",
      contact: { name: "Anil Bhatia", email: "anil.bhatia@silverbirch.test", title: "Director, Resident Services" },
      threads: [
        {
          subject: "Invoice INV-SL-0398 for Silverbirch, doctor visits and physiotherapy",
          messages: [{ from: "me", daysAgo: 55, body: "Hi Anil, invoice INV-SL-0398 for INR 3,65,000 for doctor visits and physiotherapy at Silverbirch Gurugram in September and October." }],
        },
      ],
      meetings: { title: "Silverbirch resident care review", count: 4, firstDaysAgo: 140 },
    },
    {
      company: "Tamarind Finserv",
      domain: "tamarind-finserv.test",
      contact: { name: "Pooja Iyer", email: "pooja.iyer@tamarind-finserv.test", title: "Head of Benefits" },
      threads: [
        {
          subject: "Signed agreement: employee and parent home care benefit",
          messages: [
            { from: "me", daysAgo: 100, body: "Hi Pooja, the benefit agreement for Tamarind's 2,600 employees and their parents is attached, with the INR 1,350 per member rate we agreed." },
            { from: "them", daysAgo: 96, body: "Signed agreement attached. Go live on 1 January please." },
          ],
        },
      ],
    },
  ],
  outreach: [
    {
      name: "Ritika", title: "CHRO", company: "Halcyon Software", domain: "halcyon-software.test",
      subject: "Parents of Halcyon's new joiners in Noida",
      body: "Hi Ritika,\n\nSaw Halcyon added about 600 people in Noida this year. Many of them have parents in other cities, and a parent's illness is one of the biggest reasons people take long leave.\n\nWe run a parent care benefit: nurses, physiotherapists and doctor visits at home for employees' parents, with a care manager for each family. Veridian rolled it out to 4,200 people last year.\n\nWould love to do a 20 minute discovery call to understand where you are with the benefits plan and find ways to work together.\n\nAtishay",
      reply: "Hi Atishay, this is timely, we are redoing our benefits for April. Can you do Thursday 4pm?", daysAgo: 30,
    },
    {
      name: "Vivek", title: "Head of Total Rewards", company: "Saffire Logistics", domain: "saffire-logistics.test",
      subject: "Elder care for Saffire's warehouse managers",
      body: "Hi Vivek,\n\nYour warehouse managers in Bhiwandi and Hosur work long shifts far from home. When a parent falls ill, they often have no one on the ground.\n\nWe arrange nursing, physiotherapy and lab tests at home for their parents, booked through one care manager. Lotus Lane started a pilot for 900 store managers in October.\n\nI'd love to do a 20 minute call to understand where you are and see if a pilot makes sense for Saffire.\n\nAtishay",
      reply: "Yes, please send a note I can share with our CFO, and let's speak next week.", daysAgo: 42,
    },
    {
      name: "Dr. Arvind", title: "Medical Superintendent", company: "Greenfield Hospitals", domain: "greenfield-hospitals.test",
      subject: "Fewer readmissions after knee replacements",
      body: "Dear Dr. Arvind,\n\nShalimar in Pune cut readmissions for knee replacement patients by sending nurses and physiotherapists home for 30 days after discharge.\n\nWe run that programme end to end and share outcomes every month. Would it be useful to compare notes for your orthopaedic unit in Nagpur?\n\nRegards,\nAtishay",
      reply: "Dear Atishay, please come by on Monday, our orthopaedic head will join.", daysAgo: 55,
    },
    {
      name: "Shreya", title: "Head of Provider Network", company: "Meridian General Insurance", domain: "meridian-general.test",
      subject: "Cashless home care for Meridian policyholders",
      body: "Hi Shreya,\n\nHome care after hospitalisation is now one of the most asked for add-ons in retail health policies. Kaveri Assure lists us for cashless nursing and physiotherapy in Mumbai, Pune and Bengaluru.\n\nCould we show your network team how the claims flow works? 30 minutes is enough.\n\nAtishay",
      reply: "Happy to look at it. Our team is free on the 12th, will send an invite.", daysAgo: 65,
    },
    {
      name: "Gayatri", title: "Director, Resident Care", company: "Evergreen Retirement Homes", domain: "evergreen-homes.test",
      subject: "On-site nursing for Evergreen's Coimbatore residents",
      body: "Hi Gayatri,\n\nCongratulations on the new Coimbatore campus. We staff 24x7 nursing stations and daily physiotherapy for senior living communities, including Banyan Grove's 180 residents in Chennai, where families get a weekly update on each parent.\n\nWould a walkthrough of how we run it be useful before you open your first wing?\n\nAtishay",
      reply: "Yes, very. Our COO and I can meet next Wednesday.", daysAgo: 78,
    },
    {
      name: "Manish", title: "VP, HR", company: "Brightwater Engineering", domain: "brightwater-eng.test",
      subject: "Health camps and lab tests at Brightwater's plants",
      body: "Hi Manish,\n\nWe run annual health camps and on-site lab tests for manufacturing teams, like Ridgeway Pharma's 1,800 workers in Hyderabad and Vizag. Reports go to each worker on their phone, and HR gets a summary.\n\nWould love to do a 20 minute call to understand where you are with next year's camps.\n\nAtishay",
      reply: "Sure, send me some dates in the first week of next month.", daysAgo: 90,
    },
  ],
};

/* ---------------------------------------------------------------- AI coaching and workshops (coaching@) */

const AI_COACHING: SampleBusiness = {
  sender: { name: "Kabir Mehta", signature: "Kabir Mehta\nAI workshops and coaching for leadership teams" },
  clients: [
    {
      company: "Ashoka Ridge Capital",
      domain: "ashoka-ridge.test",
      contact: { name: "Neha Kapoor", email: "neha.kapoor@ashoka-ridge.test", title: "Head of L&D" },
      threads: [
        {
          subject: "Proposal: Gen AI for leaders workshop, Mumbai",
          messages: [
            { from: "me", daysAgo: 180, body: "Hi Neha,\n\nAttached is the proposal for a one day Gen AI for leaders workshop for your 35 senior leaders in Mumbai: what AI changes in their teams' work, live use cases from your own reports, and a 30 day plan per function.\n\nFee: INR 3,50,000 plus GST, including two follow up clinics.\n\nAtishay" },
            { from: "them", daysAgo: 172, body: "Approved by our MD. Signed proposal attached. Can we do the second week of next month?" },
          ],
        },
        {
          subject: "Invoice INV-AI-0214 for Ashoka Ridge leadership workshop",
          messages: [{ from: "me", daysAgo: 140, body: "Hi Neha, invoice INV-AI-0214 for INR 4,13,000 (including GST) for the leadership workshop and clinics is attached." }],
        },
      ],
    },
    {
      company: "Westbrook School of Management",
      domain: "westbrook-som.test",
      contact: { name: "Prof. Sunil Deshpande", email: "sunil.d@westbrook-som.test", title: "Programme Director, Executive Education" },
      threads: [
        {
          subject: "Agreement for AI for Managers elective, executive MBA",
          messages: [
            { from: "me", daysAgo: 220, body: "Dear Prof. Deshpande, sharing the teaching agreement for the 8 session AI for Managers elective for the Pune executive MBA cohort, with the case exercises we discussed." },
            { from: "them", daysAgo: 213, body: "Signed agreement attached. Students rated the pilot session highly, so we have added a second section." },
          ],
        },
      ],
      meetings: { title: "Westbrook AI elective planning", count: 3, firstDaysAgo: 200 },
    },
    {
      company: "Foundry Ninety",
      domain: "foundry-ninety.test",
      contact: { name: "Aditya Varma", email: "aditya@foundry-ninety.test", title: "Founder and Programme Lead" },
      threads: [
        {
          subject: "Purchase order PO-F90-118 for founder AI sprint series",
          messages: [{ from: "them", daysAgo: 110, body: "Raising purchase order PO-F90-118 for INR 1,80,000 for the 4 part AI sprint series for our Bengaluru cohort of 24 founders." }],
        },
      ],
      meetings: { title: "Foundry Ninety cohort AI clinic", count: 4, firstDaysAgo: 100 },
    },
    {
      company: "Marigold Consumer Goods",
      domain: "marigold-cg.test",
      contact: { name: "Rashmi Pillai", email: "rashmi.pillai@marigold-cg.test", title: "CHRO" },
      threads: [
        {
          subject: "SOW: AI fluency programme for sales and marketing leaders",
          messages: [
            { from: "me", daysAgo: 150, body: "Hi Rashmi, the statement of work for the 3 session AI fluency programme for 60 sales and marketing leaders is attached: prompts for briefs and decks, AI in demand planning, and team adoption plans." },
            { from: "them", daysAgo: 143, body: "SOW signed. We will run session one at the Mumbai office and the rest online." },
          ],
        },
        {
          subject: "Invoice INV-AI-0251 for Marigold AI fluency programme",
          messages: [{ from: "me", daysAgo: 70, body: "Hi Rashmi, invoice INV-AI-0251 for INR 5,90,000 for the AI fluency programme is attached." }],
        },
      ],
    },
    {
      company: "Tessellate Analytics",
      domain: "tessellate-analytics.test",
      contact: { name: "Kiran Rao", email: "kiran.rao@tessellate-analytics.test", title: "VP Engineering" },
      threads: [
        {
          subject: "Invoice INV-AI-0233 for Tessellate hands-on AI tools bootcamp",
          messages: [{ from: "me", daysAgo: 95, body: "Hi Kiran, invoice INV-AI-0233 for INR 2,95,000 for the two day hands-on AI tools bootcamp for your Hyderabad engineering and product teams." }],
        },
      ],
      meetings: { title: "Tessellate bootcamp follow up", count: 2, firstDaysAgo: 85 },
    },
    {
      company: "Lakeshore Logistics",
      domain: "lakeshore-logistics.test",
      contact: { name: "Venkat Subramanian", email: "venkat.s@lakeshore-logistics.test", title: "Head of Learning" },
      threads: [
        {
          subject: "Quotation for AI in operations workshop, Chennai",
          messages: [
            { from: "me", daysAgo: 125, body: "Hi Venkat, quotation for a half day AI in operations workshop for 40 hub managers in Chennai: INR 1,60,000 plus GST." },
            { from: "them", daysAgo: 120, body: "Approved. Purchase order follows from procurement this week." },
          ],
        },
      ],
    },
    {
      company: "Monsoon Ventures Community",
      domain: "monsoon-ventures.test",
      contact: { name: "Ira Malhotra", email: "ira@monsoon-ventures.test", title: "Community Director" },
      threads: [
        {
          subject: "Invoice INV-AI-0262 for Monsoon monthly AI clinics",
          messages: [{ from: "me", daysAgo: 25, body: "Hi Ira, invoice INV-AI-0262 for INR 90,000 for the September to November AI clinics for portfolio founders." }],
        },
      ],
      meetings: { title: "Monsoon Ventures monthly AI clinic", count: 4, firstDaysAgo: 110 },
    },
    {
      company: "Riverstone Business School",
      domain: "riverstone-bschool.test",
      contact: { name: "Dr. Leena Thomas", email: "leena.thomas@riverstone-bschool.test", title: "Dean, Executive Programmes" },
      threads: [
        {
          subject: "Signed contract: AI strategy module for senior executives, Kochi",
          messages: [
            { from: "me", daysAgo: 85, body: "Dear Dr. Thomas, the contract for the 2 day AI strategy module in your senior executive programme is attached." },
            { from: "them", daysAgo: 80, body: "Signed contract attached. We have 42 participants confirmed." },
          ],
        },
      ],
    },
    {
      company: "Ironwood Auto Components",
      domain: "ironwood-auto.test",
      contact: { name: "Prakash Natarajan", email: "prakash.n@ironwood-auto.test", title: "General Manager, HR" },
      threads: [
        {
          subject: "Purchase order PO-IW-3307 for two AI workshops",
          messages: [{ from: "them", daysAgo: 60, body: "Please find purchase order PO-IW-3307 for INR 2,40,000 for two AI workshops for our plant leadership in Chennai and Pune." }],
        },
      ],
    },
  ],
  outreach: [
    {
      name: "Smita", title: "Head of L&D", company: "Northgate Insurance", domain: "northgate-insurance.test",
      subject: "Gen AI for Northgate's branch heads",
      body: "Hi Smita,\n\nSaw Northgate announced an AI first claims process. The branch heads who have to make it work usually get the least time to learn it.\n\nI run a one day workshop for leaders: what changes in their team's work, use cases built from your own reports, and a 30 day plan. Ashoka Ridge ran it for 35 leaders last quarter.\n\nWould love to do a 20 minute discovery call to understand where you are with the branch heads and find ways to work together.\n\nAtishay",
      reply: "Hi Atishay, yes, this is on our list for Q1. Does Friday 11am work?", daysAgo: 28,
    },
    {
      name: "Rohit", title: "CHRO", company: "Peregrine Pharma", domain: "peregrine-pharma.test",
      subject: "AI fluency for Peregrine's medical reps managers",
      body: "Hi Rohit,\n\nYour field managers write call notes, plans and reports every week, which is where AI saves the most time first.\n\nI ran a 3 session AI fluency programme for 60 sales and marketing leaders at Marigold, with an adoption plan per team. Happy to share what changed after 30 days.\n\nI'd love to do a 20 minute call to understand where you are and find ways to work together.\n\nAtishay",
      reply: "Interesting. Please share the Marigold outcomes and let's talk Tuesday.", daysAgo: 40,
    },
    {
      name: "Prof. Anand", title: "Programme Director", company: "Eastfield Institute of Management", domain: "eastfield-im.test",
      subject: "An AI for Managers elective for Eastfield's EMBA",
      body: "Dear Prof. Anand,\n\nI teach an 8 session AI for Managers elective with live case exercises; Westbrook added a second section after the pilot.\n\nIf you are planning next year's EMBA electives, I would be glad to share the outline and student feedback.\n\nRegards,\nAtishay",
      reply: "Dear Atishay, please send the outline. Our committee meets on the 20th.", daysAgo: 52,
    },
    {
      name: "Tanvi", title: "Founder", company: "Launchpad Collective", domain: "launchpad-collective.test",
      subject: "AI sprints for Launchpad's next cohort",
      body: "Hi Tanvi,\n\nCongrats on the new cohort. Founders get the most out of AI when they build with it on their own product in week one, not in theory.\n\nI run a 4 part AI sprint series for founder cohorts, like Foundry Ninety's 24 founders in Bengaluru. Would love to do a 20 minute call to understand where you are with the cohort calendar.\n\nAtishay",
      reply: "Yes, would love this for the January cohort. Calling you tomorrow.", daysAgo: 66,
    },
    {
      name: "Harish", title: "VP, Operations", company: "Kingfisher Freight", domain: "kingfisher-freight.test",
      subject: "AI for Kingfisher's hub managers",
      body: "Hi Harish,\n\nHub managers spend hours on shift plans and exception reports. A half day workshop on AI in operations helped Lakeshore's 40 hub managers in Chennai cut that time.\n\nWould love to do a 20 minute discovery call to understand where you are with the hubs and find ways to work together.\n\nAtishay",
      reply: "Sure, send me a couple of slots next week.", daysAgo: 81,
    },
  ],
};

export const SAMPLE_BUSINESSES = { portea: HOME_HEALTH, coaching: AI_COACHING } as const;
export type SampleBusinessKey = keyof typeof SAMPLE_BUSINESSES;
