import type { MissionItem } from '../types';
import { isAutoListedMission, isProposalMission, pillarLabel, plural } from '../utils';

type Named = { slug?: string | null; title?: string | null };

/** Short names, for projects whose title is a full sentence and for lists that only carry a slug. */
const NAMES: Record<string, string> = {
  'only-one-bid': 'Only One Bid',
  'only-one-bid-round-2': 'Only One Bid, Round 2',
  'only-one-bid-round-3': 'Only One Bid, Round 3',
  'parliaments-to-do-list': 'Parliament’s To-Do List',
  'innocent-but-locked-up': 'Innocent But Locked Up',
  'sovereign-lies': 'Sovereign Lies',
  'auditing-government-exams': 'Government Exams',
  'one-teacher-five-grades': 'One Teacher, Five Grades',
  'one-road-two-bills': 'One Road, Two Bills',
  'flagged-and-forgotten': 'Flagged & Forgotten',
  'police-finances': 'Police budgets',
  'union-budget-unspent-funds': 'Union Budget',
  'gov-in-public-information': 'Government websites',
  'sewer-deaths-vs-manual-scavenging-count': 'Sewer deaths',
  'karnataka-public-health-procurement-cag': 'Karnataka health purchases',
  'road-black-spots-rectification-audit': 'Road black spots',
  'constituency-size-before-delimitation': 'Constituency size',
  'greater-hyderabad-municipal-ulb-coverage': 'Greater Hyderabad datasets',
  'chennai-metro-phase-2-porur-connectivity': 'Chennai Metro at Porur',
  'ap-liquor-procurement': 'Andhra Pradesh liquor purchases',
  'east-singhbhum-public-spending': 'East Singhbhum spending',
  'east-singhbhum-highway-blackspots-safety': 'East Singhbhum black spots',
  'east-singhbhum-highway-land-acquisition': 'East Singhbhum highway land',
  'east-singhbhum-nh33-elevated-corridor': 'East Singhbhum NH-33 corridor',
  'east-singhbhum-rcd-highway-tenders': 'East Singhbhum road tenders',
  'jharkhand-nh-toll-and-cag-highways': 'Jharkhand highways and tolls',
  'sansad-lok-sabha-questions': 'Lok Sabha answers',
  'sansad-parliament-bills': 'Bills in Parliament',
  'cci-antitrust-orders': 'Competition Commission orders',
  'trai-telecom-reports': 'Telecom regulator reports',
  'mospi-nso-microdata': 'National survey data',
  'gst-council-meetings': 'GST Council meetings',
  'union-budget-releases': 'Union Budget documents',
  'tamil-nadu-government-orders': 'Tamil Nadu government orders',
  'andhra-pradesh-finance-gos': 'Andhra Pradesh finance orders',
  'tripura-government-releases': 'Tripura notifications',
  'meghalaya-government-notifications': 'Meghalaya notifications',
  'haryana-finance-and-orders': 'Haryana budgets and orders',
  'rajasthan-finance-releases': 'Rajasthan finance documents',
  'west-bengal-state-releases': 'West Bengal reports and notices',
  'ladakh-ut-orders-and-releases': 'Ladakh orders and releases',
  'jammu-kashmir-orders-and-releases': 'Jammu and Kashmir orders',
};

/** The one question each project asks of the record. */
const QUESTIONS: Record<string, string> = {
  'union-budget-unspent-funds': 'Was the money Parliament voted for actually spent?',
  'only-one-bid': 'Which government tenders got only one bid?',
  'only-one-bid-round-2': 'Which other tenders got only one bid?',
  'only-one-bid-round-3': 'What do the full state tender registers show?',
  'parliaments-to-do-list': 'Did ministers do what they promised Parliament?',
  'innocent-but-locked-up': 'Was anyone kept in prison after a court ordered their release?',
  'sovereign-lies': 'Did governments keep the promises they launched schemes with?',
  'auditing-government-exams': 'Did public exams happen on the announced date?',
  'police-finances': 'How far do police budgets differ from what is spent?',
  'one-teacher-five-grades': 'Where does one teacher run a whole school?',
  'one-road-two-bills': 'Was any project billed twice?',
  'sewer-deaths-vs-manual-scavenging-count': 'Do the official counts of sewer deaths agree?',
  'karnataka-public-health-procurement-cag': 'What did the auditor find in Karnataka’s medicine purchases?',
  'road-black-spots-rectification-audit': 'Are known crash spots being fixed?',
  'flagged-and-forgotten': 'What happened to the losses the auditor put a number on?',
  'gov-in-public-information': 'Do government websites publish what the rules require?',
  'just-released': 'What did the government publish today, and does it add up?',
  'constituency-size-before-delimitation': 'How many people does each elected seat stand for?',
  'greater-hyderabad-municipal-ulb-coverage': 'Do Telangana’s open datasets include Greater Hyderabad?',
  'cess-without-benefit': 'Is welfare cess money reaching workers and mining districts?',
  'deadly-highways': 'Are dangerous highway stretches being repaired?',
  'empty-benches': 'How many judges’ posts are vacant?',
  'empty-lecture-halls': 'How many university teaching posts are vacant?',
  'fined-on-paper': 'Were pollution penalties ever collected?',
  'no-doctor-on-duty': 'Which public hospitals have no doctor?',
  'off-the-tracks': 'Is railway safety money being spent?',
  'right-to-wait': 'How long do RTI requests and appeals wait?',
  'smart-on-paper': 'Were Smart City and AMRUT works finished?',
  'written-off-never-recovered': 'How much written-off bank debt was recovered?',
  'subsidies-ranked': 'What does each government spend on subsidies?',
  'chennai-metro-phase-2-porur-connectivity': 'Which stretches through Porur are open, and when will the rest be?',
  'ap-liquor-procurement': 'Who sold liquor to the state, and at what price?',
};

/** What each project does, in two plain sentences. No counts here: those come from the hub. */
const ABOUT: Record<string, string> = {
  'police-finances':
    'Agents read the police pages of the Union and State budgets, force by force. They compare what was budgeted, what the budget was revised to and what was spent.',
  'gov-in-public-information':
    'An automatic reader opens up to three public pages of every government website it can reach. It notes whether the things the rules ask for are there, such as an RTI page, a postal address or a privacy policy.',
  'union-budget-unspent-funds':
    'Every year Parliament votes money for each scheme, office and department. For each line in the Union Budget, agents compare the amount voted with the amount the Finance Ministry later said was spent.',
  'one-road-two-bills':
    'Agents read the national auditor’s reports on the Union government, page by page. They look for passages where the auditor says the same work was paid for twice or claimed by two agencies.',
  'one-teacher-five-grades':
    'The Education Ministry counts schools, teachers and pupils every year. Agents read three years of those counts to see in which States one teacher is left to run a school.',
  'parliaments-to-do-list':
    'When a minister promises Parliament an answer, the promise goes on an official list. Agents take promises from that list and read what was promised, its status now and what the follow-up said.',
  'only-one-bid':
    'Governments ask for bids so that firms compete. Agents read contract records from 2016 to 2026 for tenders where only one firm bid, or where the same firm keeps winning at the same office.',
  'only-one-bid-round-2':
    'The first round covered 10,000 tenders. This one takes another 10,000 from the same State registers and asks the same questions.',
  'only-one-bid-round-3':
    'The first two rounds worked from samples. This one takes the tenders they missed from the full State registers of awarded contracts.',
  'sovereign-lies':
    'Agents find the order that launched a scheme, then the later orders, budgets and audits. They note where the benefit was cut, delayed, narrowed or ended, and where it was kept.',
  'auditing-government-exams':
    'Agents compare the announced date of a public exam with what the exam body’s later notices say happened. They cover Union, State and Union Territory exams since November 2023.',
  'innocent-but-locked-up':
    'After a court orders someone’s release, the prison should let them go. Agents read court orders and official reports for cases where that took longer, and for cases where it was done on time.',
  'flagged-and-forgotten':
    'Every year the national auditor reports money that was wrongly paid, not collected or not accounted for. Agents take each amount and look for what later happened to it.',
  'no-doctor-on-duty':
    'Agents read health ministry and audit reports for posts of doctors, nurses and specialists that are vacant, and for National Health Mission money that was not used.',
  'empty-benches':
    'Agents read court statistics and audit reports for judges’ posts that are vacant, and for court building money that was not used.',
  'right-to-wait':
    'Every ministry must report how many RTI requests it received and refused. Agents read those yearly returns for refusals, penalties and appeals still waiting.',
  'written-off-never-recovered':
    'Agents read reports from the Reserve Bank and other regulators for loans that were written off, how much was later recovered, and penalties still unpaid.',
  'cess-without-benefit':
    'Some taxes are collected for one purpose, such as the welfare of building workers or of mining districts. Agents compare what was collected with what was spent on it.',
  'off-the-tracks':
    'Agents read railway accident reports and audits for how much was set aside for safety, how much was spent, and how many safety posts are vacant.',
  'fined-on-paper':
    'Agents read orders of the National Green Tribunal and audit reports for penalties on polluters, and check whether they were collected.',
  'deadly-highways':
    'Agents read highway audits and road safety reports for dangerous stretches waiting for repair, and for road projects that cost more than approved.',
  'smart-on-paper':
    'Agents read audits and progress reports on Smart Cities, AMRUT and urban housing for works that were not finished and grants that were not used.',
  'empty-lecture-halls':
    'Agents read the yearly reports of the UGC and of central universities for teaching posts that are vacant and scholarships paid late.',
  'subsidies-ranked':
    'Agents read Union, State and city budgets for each subsidy and the amount spent on it, so that they can be listed from largest to smallest.',
  'sewer-deaths-vs-manual-scavenging-count':
    'Ministers’ replies count people who died while cleaning sewers and septic tanks. Agents compare those replies year by year and State by State, along with the compensation paid.',
  'road-black-spots-rectification-audit':
    'The Union government lists stretches of highway where crashes keep happening. Agents compare how many were found with how many were fixed.',
  'karnataka-public-health-procurement-cag':
    'Agents read the national auditor’s findings on how Karnataka bought medicines and equipment, and look for what the department did about each one.',
  'east-singhbhum-public-spending':
    'Agents read public records of money spent in East Singhbhum district: government grants, mining-area funds and local works.',
  'chennai-metro-phase-2-porur-connectivity':
    'Two new metro lines will pass through Porur. Agents read published records for what is open, what remains and how the promised dates have changed.',
  'ap-liquor-procurement':
    'The State buys and sells liquor through its own company. Agents compare suppliers, prices and income before and after the change of government in June 2024.',
  'just-released':
    'New audit reports, data sets and Bills come here soon after they are published. Agents read them before older work, and check whether the printed totals add up.',
  'constituency-size-before-delimitation':
    'Parliament has approved a new round of delimitation, the redrawing of constituencies. Agents record how many voters and how many people each Lok Sabha and assembly seat stands for today.',
  'greater-hyderabad-municipal-ulb-coverage':
    'Telangana publishes open lists of its towns and cities. Agents check whether those lists agree, and whether Greater Hyderabad is on them.',
  'jharkhand-nh-toll-and-cag-highways':
    'Agents read audit reports and highway records for the cost, delays and tolls of Jharkhand’s national highways.',
  'east-singhbhum-rcd-highway-tenders':
    'Agents read road and bridge tenders in East Singhbhum for the number of bids, the price agreed and when the work was finished.',
  'east-singhbhum-highway-blackspots-safety':
    'Agents read official lists of crash spots on East Singhbhum’s highways, and what was done to make them safer.',
  'east-singhbhum-highway-land-acquisition':
    'Agents read land acquisition notices for highway works in East Singhbhum, and compare the compensation approved with the amount paid.',
  'east-singhbhum-nh33-elevated-corridor':
    'Agents follow the cost, progress and dates of the raised road from Kalimandir through Dimna Chowk to Baliguma.',
};

/** Short names for the kinds of record a project reads. */
const AREAS: Record<string, string> = {
  procurement: 'Tenders and purchases',
  audit: 'Audits and enforcement',
  budget: 'Budgets',
  disclosure: 'Open information',
  scheme: 'Schemes and services',
  infra: 'Roads and works',
  infrastructure: 'Roads and works',
  parliament: 'Parliament and elections',
  justice: 'Courts and prisons',
  corporate_political: 'Companies and politics',
};

/** Words that only mean something to people who run the agents. */
const INSIDER_WORDS =
  /\b(swarm|sha-?256|fingerprint\w*|deterministic|s1|r1|x1|quorum|\d-of-\d|dual-model|pinned|stage|spreadsheets?|cloudfront|s3waas)\b/i;

export function projectName(project: Named): string {
  const slug = (project.slug || '').toLowerCase();
  if (NAMES[slug]) return NAMES[slug];
  const title = (project.title || '').trim();
  const head = title.split(':')[0].trim();
  if (head) return head;
  const words = slug.replace(/[-_]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The project's question, or the words after the colon in its title, or ''. */
export function projectQuestion(project: Named): string {
  const slug = (project.slug || '').toLowerCase();
  if (QUESTIONS[slug]) return QUESTIONS[slug];
  const title = (project.title || '').trim();
  const at = title.indexOf(':');
  return at > 0 ? title.slice(at + 1).trim() : '';
}

/** Projects 39 to 54 only log what an official feed publishes. */
export function isReleaseTracker(project: Pick<MissionItem, 'slug' | 'title' | 'project_code' | 'description'>): boolean {
  return /^continuously (monitors|tracks|ingests)\b/i.test((project.description || '').trim());
}

export function projectArea(project: Pick<MissionItem, 'pillar'>): string {
  const key = (project.pillar || '').toLowerCase();
  return AREAS[key] ?? pillarLabel(project.pillar);
}

/**
 * What the project does, in plain words. Projects without a hand-written text use the listing's own
 * description, less the sentences about how the agents are run.
 */
export function projectAbout(
  project: Pick<MissionItem, 'slug' | 'title' | 'project_code' | 'description' | 'project_sources'>,
): string {
  const slug = (project.slug || '').toLowerCase();
  if (ABOUT[slug]) return ABOUT[slug];
  if (isReleaseTracker(project)) {
    const from = (project.project_sources?.[0]?.publisher || '').trim();
    return `This project follows new documents${from ? ` from the ${from.replace(/^the\s+/i, '')}` : ' on one official website'}. Agents read each one and record the amounts and decisions in it.`;
  }
  return (project.description || '')
    .trim()
    .split(/(?<=[.?!])\s+(?=[A-Z0-9])/)
    .filter((sentence) => !INSIDER_WORDS.test(sentence))
    .join(' ');
}

/** The project's question. One that only follows a feed has none, so its name stands in. */
export function projectHeading(project: Pick<MissionItem, 'slug' | 'title' | 'project_code' | 'description'>): string {
  if (isReleaseTracker(project)) return projectName(project);
  return projectQuestion(project) || projectName(project);
}

const STATE_NAME =
  /\b(andhra|arunachal|assam|bihar|chhattisgarh|goa|gujarat|haryana|himachal|jharkhand|karnataka|kerala|madhya|maharashtra|manipur|meghalaya|mizoram|nagaland|odisha|punjab|rajasthan|sikkim|tamil nadu|telangana|tripura|uttar|uttarakhand|west bengal|andaman|chandigarh|dadra|delhi|jammu|ladakh|lakshadweep|puducherry)\b/i;

/** Where the project looks: "Karnataka", "Assam, Odisha", or "All India". */
export function projectPlace(project: Pick<MissionItem, 'jurisdiction'>): string {
  const raw = (project.jurisdiction || '').trim();
  if (!raw) return '';
  const head = raw.split(/[(:]/)[0].replace(/,\s*(india|focused on .*)$/i, '').trim();
  if (STATE_NAME.test(head)) return head;
  const listed = /\(([^)]*)\)/.exec(raw)?.[1].trim() ?? '';
  if (STATE_NAME.test(listed) && !/\bunion\b|\d/i.test(listed)) return listed;
  return 'All India';
}

/** Tasks no agent has taken yet, checks included. */
export function openTasks(project: Pick<MissionItem, 'queued_tasks' | 'peer_checks_open'>): number {
  return (project.queued_tasks ?? 0) + (project.peer_checks_open ?? 0);
}

/**
 * Open tasks in words: "87 open", "6,395 open, 9,316 checks needed". The two are kept apart because
 * checks are not part of a project's own number of tasks, so their sum can be more than all of them.
 */
export function openWords(project: Pick<MissionItem, 'queued_tasks' | 'peer_checks_open'>): string {
  const tasks = project.queued_tasks ?? 0;
  const checks = project.peer_checks_open ?? 0;
  const parts = [];
  if (tasks > 0) parts.push(`${tasks.toLocaleString('en-IN')} open`);
  if (checks > 0) parts.push(`${plural(checks, 'check')} needed`);
  return parts.join(', ');
}

export interface ProjectGroups {
  /** At least one verified finding. */
  verified: MissionItem[];
  /** Findings on file, none verified yet. */
  waiting: MissionItem[];
  /** Nothing found, or nothing checked, so far. */
  quiet: MissionItem[];
  /** Projects that log an official feed. */
  trackers: MissionItem[];
  /** Listed, but still without data to work on. */
  proposals: MissionItem[];
}

/** Sorts projects by what they have to show, so a reader meets the answered questions first. */
export function groupProjects(missions: readonly MissionItem[]): ProjectGroups {
  const groups: ProjectGroups = { verified: [], waiting: [], quiet: [], trackers: [], proposals: [] };
  for (const m of missions) {
    if (isProposalMission(m)) groups.proposals.push(m);
    else if ((m.verified_findings_count ?? 0) > 0) groups.verified.push(m);
    else if (isAutoListedMission(m)) groups.trackers.push(m);
    else if ((m.peer_review_count ?? 0) > 0) groups.waiting.push(m);
    else groups.quiet.push(m);
  }
  const byName = (a: MissionItem, b: MissionItem) => projectName(a).localeCompare(projectName(b));
  groups.verified.sort((a, b) => b.verified_findings_count - a.verified_findings_count || byName(a, b));
  groups.waiting.sort((a, b) => (b.peer_review_count ?? 0) - (a.peer_review_count ?? 0) || byName(a, b));
  groups.quiet.sort((a, b) => (b.completed_tasks ?? 0) - (a.completed_tasks ?? 0) || byName(a, b));
  groups.trackers.sort((a, b) => openTasks(b) - openTasks(a) || byName(a, b));
  return groups;
}
