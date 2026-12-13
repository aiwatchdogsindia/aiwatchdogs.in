import { BarChart3, ExternalLink } from 'lucide-react';
import { useMemo } from 'react';
import {
  FINDING_TAGS,
  TASK_TAGS,
  getFindingTag,
  getWorkTypeTag,
} from '../../lib/tags';
import type { MissionItem, ProjectVisualSummary } from '../../types';
import { safeInternalPath } from '../../utils';
import {
  fmtFixed,
  fmtCount,
  calcPct,
  fmtPct,
  resolveMissionDataUrl,
  safeNum,
} from './shared';

/* ---------- 3E. P5 One Teacher, Five Grades: single-teacher & primary staffing concentration ---------- */

const P5_METHOD_URL =
  'https://github.com/aiwatchdogsindia/aiwatchdogs.in/blob/main/projects/one-teacher-five-grades/METHODOLOGY.md';

function p5SignalLabel(signal: string): string {
  if (signal === 'severe_concentration_and_overcrowding') return 'High share and overcrowding';
  if (signal === 'high_concentration_and_understaffing') return 'High share and low primary staffing';
  if (signal === 'high_single_teacher_concentration') return 'High single-teacher share (>=10%)';
  if (signal === 'severe_single_teacher_overcrowding') return 'Overcrowded (>30 pupils/teacher)';
  if (signal === 'gov_primary_understaffed') return 'Gov primary avg <2 teachers';
  return signal || 'Staffing signal';
}

export function OneTeacherFiveGradesVisualizer({
  mission,
  visualSummary,
  onSelectFinding,
  onFilterTasks,
}: {
  mission: MissionItem;
  visualSummary?: ProjectVisualSummary;
  onSelectFinding?: (id: string | number) => void;
  onFilterTasks?: (text: string) => void;
}) {
  const p5 = visualSummary?.one_teacher_five_grades;
  const workTag = getWorkTypeTag(undefined, mission.methodology_code);
  const slugPath = encodeURIComponent(mission.slug);

  const years = p5?.years ?? [];
  const rawTopStates = p5?.top_states;
  const topStates = useMemo(
    () =>
      [...(rawTopStates ?? [])].sort(
        (a, b) =>
          safeNum(b.single_teacher_share_pct) - safeNum(a.single_teacher_share_pct) ||
          safeNum(b.single_teacher_schools) - safeNum(a.single_teacher_schools),
      ),
    [rawTopStates],
  );
  const base = p5?.national_baseline;
  const leads = Math.max(0, safeNum(p5?.leads, 0));
  const statesCovered =
    p5?.states_covered != null && Number.isFinite(Number(p5.states_covered))
      ? Math.max(0, Number(p5.states_covered))
      : new Set(topStates.map((row) => row.state_name).filter(Boolean)).size;
  const baselineYear =
    base?.academic_year ||
    p5?.academic_years?.[p5.academic_years.length - 1] ||
    years[years.length - 1]?.year ||
    '';
  const isFlaggedSubsetBaseline = Boolean(
    base?.is_flagged_subset ||
      base?.scope === 'flagged_states' ||
      (base?.scope !== 'all_india' && base?.total_schools == null && leads > 0 && statesCovered > 0 && leads < statesCovered),
  );
  const reviewedCounts = years.some((y) => y.reviewed_state_years != null);
  const baselineScopeLabel = isFlaggedSubsetBaseline
    ? baselineYear
      ? `${baselineYear} flagged states`
      : 'flagged states'
    : baselineYear
      ? `${baselineYear} All-India`
      : 'All-India';
  const verified = Math.max(0, safeNum(p5?.verified ?? mission.verified_findings_count, 0));
  const inReview = Math.max(0, safeNum(p5?.peer_review ?? mission.peer_review_count, 0));
  const documentsUrl = resolveMissionDataUrl(
    safeInternalPath(p5?.documents_url),
    `/api/missions/${slugPath}/documents.csv`,
  );
  const coverageUrl = resolveMissionDataUrl(
    safeInternalPath(p5?.coverage_url),
    `/api/missions/${slugPath}/coverage.json`,
  );
  const maxShare = Math.max(
    10,
    ...topStates.map((s) => Math.max(0, safeNum(s.single_teacher_share_pct, 0))),
  );

  return (
    <section className="card card-pad pv-results" aria-label="One Teacher Five Grades results">
      <div className="pv-results-head">
        <div className="pv-results-title-wrap">
          <span className="kicker">
            <BarChart3 size={12} aria-hidden="true" />
            Live results · {workTag.label}
          </span>
          <h2 className="pv-results-title">Single-teacher &amp; primary staffing concentration</h2>
        </div>

        <div className="pv-summary-pills tabular">
          {statesCovered > 0 ? (
            <span className="tag-mono">{fmtCount(statesCovered)} States &amp; UTs</span>
          ) : null}
          {base?.single_teacher_schools != null ? (
            <span className="tag-mono">
              {fmtCount(base.single_teacher_schools)} single-teacher schools ({baselineScopeLabel})
            </span>
          ) : null}
          {base?.single_teacher_enrolments != null ? (
            <span className="tag-mono">{fmtCount(base.single_teacher_enrolments)} pupils</span>
          ) : null}
          <span className="tag-mono">
            {fmtCount(leads)} {leads === 1 ? 'report' : 'reports'}
          </span>
          {verified > 0 ? (
            <span className={FINDING_TAGS.verified.badgeClass}>
              {fmtCount(verified)} {FINDING_TAGS.verified.label}
            </span>
          ) : null}
          {inReview > 0 ? (
            <span className={FINDING_TAGS.in_review.badgeClass}>
              {fmtCount(inReview)} {FINDING_TAGS.in_review.label}
            </span>
          ) : null}
        </div>
      </div>

      <div className="pv-results-split">
        <div className="pv-chart-card">
          <div className="pv-chart-subhead">
            <h3>Academic cycle by cycle</h3>
            <div className="pv-mini-legend">
              <span>
                <i className="pv-dot pv-dot--verified" aria-hidden="true" /> {TASK_TAGS.done.label}
              </span>
              <span>
                <i className="pv-dot pv-dot--claimed" aria-hidden="true" /> {TASK_TAGS.in_progress.label}
              </span>
              <span>
                <i className="pv-dot pv-dot--open" aria-hidden="true" /> {TASK_TAGS.open.label}
              </span>
            </div>
          </div>

          {years.length > 0 ? (
            <div className="pv-ub-years-wrap">
              <table className="pv-ub-table pv-ub-years">
                <caption className="pv-ub-caption">
                  UDISE+ state and territory checks by academic year. Counts cover all India where available.
                  {onFilterTasks ? ' Choose a year to filter tasks.' : ''}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Year</th>
                    <th scope="col">Checked</th>
                    <th scope="col" className="num">
                      Single-teacher schools
                    </th>
                    <th scope="col" className="num">
                      {reviewedCounts ? 'Flagged States/UTs' : 'Reports'}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {years.map((y) => {
                    const total = Math.max(0, safeNum(y.tasks, 0));
                    const donePct = calcPct(y.done, total);
                    const claimedPct = calcPct(y.claimed, total);
                    const openPct = Math.max(0, 100 - donePct - claimedPct);
                    const official = y.has_official_all_india_baseline === true;
                    const subset = y.has_official_all_india_baseline === false;
                    // Older responses put the subset in the national fields without the baseline flag.
                    const schools = subset
                      ? y.flagged_single_teacher_schools ?? y.all_india_single_teacher_schools
                      : y.all_india_single_teacher_schools;
                    const pupils = subset
                      ? y.flagged_single_teacher_enrolments ?? y.all_india_single_teacher_enrolments
                      : y.all_india_single_teacher_enrolments;
                    const hasCounts =
                      schools != null && pupils != null &&
                      (official ||
                        safeNum(y.reviewed_state_years) > 0 ||
                        (y.reviewed_state_years == null && safeNum(schools) > 0));
                    return (
                      <tr key={y.year}>
                        <th scope="row" className="pv-ub-year">
                          {onFilterTasks ? (
                            <button
                              type="button"
                              className="pv-ub-link"
                              onClick={() => onFilterTasks(y.year)}
                              aria-label={`Show tasks for ${y.year}`}
                            >
                              {y.year}
                            </button>
                          ) : (
                            <span>{y.year}</span>
                          )}
                        </th>
                        <td className="pv-ub-years-checked">
                          <span
                            className="pv-ub-bar"
                            role="img"
                            aria-label={`${fmtCount(y.done)} of ${fmtCount(total)} checks ${TASK_TAGS.done.label}, ${fmtCount(y.claimed)} ${TASK_TAGS.in_progress.label}`}
                          >
                            {donePct > 0 ? (
                              <span
                                className="pv-ub-bar-seg pv-ub-bar-seg--done"
                                style={{ flex: `${donePct} 1 0%`, minWidth: '2px' }}
                              />
                            ) : null}
                            {claimedPct > 0 ? (
                              <span
                                className="pv-ub-bar-seg pv-ub-bar-seg--claimed"
                                style={{ flex: `${claimedPct} 1 0%`, minWidth: '2px' }}
                              />
                            ) : null}
                            {openPct > 0 ? (
                              <span
                                className="pv-ub-bar-seg pv-ub-bar-seg--spacer"
                                style={{ flex: `${openPct} 1 0%` }}
                                aria-hidden="true"
                              />
                            ) : null}
                          </span>
                          <span className="pv-ub-sub tabular">
                            {fmtCount(y.done)}/{fmtCount(total)} · {fmtPct(donePct)}
                            {y.claimed > 0 ? ` · ${fmtCount(y.claimed)} running` : ''}
                          </span>
                        </td>
                        <td
                          className="num pv-ub-years-lines"
                          data-label="Single-teacher schools"
                        >
                          {hasCounts ? (
                            <>
                              <span className="pv-ub-cell-val">
                                {fmtCount(schools)} schools
                              </span>
                              <span className="pv-ub-sub">
                                {fmtCount(pupils)} students
                                {official
                                  ? ' (All-India)'
                                  : subset
                                    ? ' (flagged states only)'
                                    : ''}
                              </span>
                            </>
                          ) : (
                            <span className="pv-ub-cell-val">—</span>
                          )}
                        </td>
                        <td className="num pv-ub-years-below" data-label={reviewedCounts ? 'Flagged States/UTs' : 'Reports'}>
                          {y.reviewed_state_years != null ? (
                            <>
                              <span className="pv-ub-cell-val">{fmtCount(y.reviewed_state_years)} flagged</span>
                              <span className="pv-ub-sub">{fmtCount(y.leads)} {y.leads === 1 ? 'report' : 'reports'}</span>
                            </>
                          ) : (
                            <span className="pv-ub-cell-val">{fmtCount(y.leads)} {y.leads === 1 ? 'report' : 'reports'}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="pv-empty-box">
              Academic-year progress appears here once the hub loads the UDISE+ booklet index.
            </div>
          )}
        </div>

        <div className="pv-chart-card pv-ub-guide">
          <div className="pv-chart-subhead">
            <h3>How to read this</h3>
          </div>
          <p>
            Table 2.2 counts single-teacher schools across all managements. Tables 3.3, 4.3 and 5.2
            give government school, teacher and enrolment counts.
          </p>
          <p>
            A state or territory is flagged if at least 100 single-teacher schools make up 10% or
            more of its schools, or if at least 500 single-teacher schools average over 30 pupils each.
            A separate check flags fewer than two teachers per school on average across at least 100
            government primary schools serving grades I–V.
          </p>
          {reviewedCounts ? (
            <p>Reports include pending reviews. The ranking counts each reviewed state or territory once per year.</p>
          ) : null}
          <div className="pv-ub-links">
            <a className="inline-link" href={documentsUrl}>
              UDISE+ booklets (CSV)
            </a>
            <a className="inline-link" href={coverageUrl}>
              Coverage (JSON)
            </a>
            <a className="inline-link" href={P5_METHOD_URL} target="_blank" rel="noopener noreferrer">
              Method <ExternalLink size={11} aria-hidden="true" className="pv-ub-ext" />
            </a>
          </div>
          {p5?.generated_on ? (
            <p className="pv-chart-note">UDISE+ index built {p5.generated_on}.</p>
          ) : null}
        </div>
      </div>

      <div className="pv-ub-leads">
        <div className="pv-chart-subhead">
          <h3>Highest single-teacher school concentrations flagged so far</h3>
          {topStates.length > 0 ? (
            <span className="pv-chart-note">Ranked by single-teacher share (%) &amp; count</span>
          ) : null}
        </div>
        {topStates.length > 0 ? (
          <div className="table-wrap pv-ub-leads-wrap">
            <table className="ledger-table pv-ub-table pv-ub-leads-table">
              <caption className="pv-ub-caption">
                States and UTs flagged from official UDISE+ Tables 2.2, 3.3, 4.3, and 5.2.
                {onSelectFinding ? ' Open a row to inspect full school, teacher, and enrolment counts.' : ''}
              </caption>
              <thead>
                <tr>
                  <th scope="col">State / UT</th>
                  <th scope="col">Year</th>
                  <th scope="col" className="num">
                    Single-teacher
                  </th>
                  <th scope="col" className="num">
                    Share (%)
                  </th>
                  <th scope="col" className="num">
                    Students / school
                  </th>
                  <th scope="col" className="num">
                    Gov Primary avg teachers
                  </th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {topStates.map((st) => {
                  const tag = getFindingTag(st.status);
                  const share = safeNum(st.single_teacher_share_pct);
                  const barPct =
                    share > 0 ? Math.min(100, Math.max(4, (share / maxShare) * 100)) : 0;
                  return (
                    <tr key={st.finding_id}>
                      <td className="pv-ub-line">
                        {onSelectFinding ? (
                          <button
                            type="button"
                            className="pv-ub-link"
                            onClick={() => onSelectFinding(st.finding_id)}
                          >
                            {st.state_name}
                          </button>
                        ) : (
                          <span>{st.state_name}</span>
                        )}
                        <span className="pv-ub-sub">{p5SignalLabel(st.signal_category)}</span>
                      </td>
                      <td className="tabular pv-ub-lead-year" data-label="Year">
                        {st.academic_year}
                      </td>
                      <td className="num tabular" data-label="Single-teacher">
                        <strong>{fmtCount(st.single_teacher_schools)}</strong>
                        <span className="pv-ub-sub">{fmtCount(st.single_teacher_enrolments)} pupils</span>
                      </td>
                      <td className="num pv-ub-lead-below" data-label="Share (%)">
                        {(st.total_schools == null || safeNum(st.total_schools) > 0) &&
                        st.single_teacher_share_pct != null &&
                        Number.isFinite(Number(st.single_teacher_share_pct)) ? (
                          <>
                            <strong>{fmtFixed(st.single_teacher_share_pct, 1)}%</strong>
                            <span className="pv-ub-mini-track" aria-hidden="true">
                              <span className="pv-ub-mini-fill" style={{ width: `${barPct}%` }} />
                            </span>
                          </>
                        ) : (
                          <span>—</span>
                        )}
                      </td>
                      <td className="num tabular" data-label="Students / school">
                        {st.single_teacher_schools > 0 && st.students_per_single_teacher != null &&
                        Number.isFinite(Number(st.students_per_single_teacher))
                          ? fmtFixed(st.students_per_single_teacher, 1)
                          : '—'}
                      </td>
                      <td className="num tabular" data-label="Gov Primary avg teachers">
                        {safeNum(st.gov_primary_schools) > 0 &&
                        st.gov_primary_teachers_per_school != null &&
                        Number.isFinite(Number(st.gov_primary_teachers_per_school))
                          ? `${fmtFixed(st.gov_primary_teachers_per_school, 2)}`
                          : '—'}
                      </td>
                      <td className="pv-ub-lead-status">
                        <span className={tag.badgeClass} title={tag.description}>
                          {tag.label}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="pv-empty-box">
            State and territory results will appear here once the school counts have been reviewed.
          </div>
        )}
      </div>
    </section>
  );
}


export default OneTeacherFiveGradesVisualizer;
