import { useId, useRef, useState, type CSSProperties, type FocusEvent, type PointerEvent } from 'react';
import type { ChartBar, ChartSpec } from '../../lib/projectCharts';
import { Link } from '../../router';

/** Custom properties for one row, read by charts.css. */
function shares(values: Record<`--${string}`, number | string>): CSSProperties {
  return values as CSSProperties;
}

interface Tip {
  bar: ChartBar;
  x: number;
  y: number;
  isBelow: boolean;
}

/** In a crowded row of years, "2016-17" is followed by "17-18", "18-19" and so on. */
function shortYear(label: string, index: number, total: number): string | null {
  return index > 0 && total > 8 && /^\d{4}-\d{2}$/.test(label) ? label.slice(2) : null;
}

/** Room for the sticky header above a tip, before it flips under its row. */
const TIP_CLEARANCE = 170;

function YearLabel({ text, short }: { text: string; short: string | null }) {
  if (!short) return <>{text}</>;
  return (
    <>
      <span className="chart-long">{text}</span>
      <span className="chart-short" aria-hidden="true">
        {short}
      </span>
    </>
  );
}

function Legend({ spec }: { spec: ChartSpec }) {
  if (!spec.legend && !spec.mark) return null;
  return (
    <ul className="chart-legend">
      {spec.legend && (
        <>
          <li>
            <span className="chart-key" aria-hidden="true" />
            {spec.legend.strong}
          </li>
          <li>
            <span className="chart-key" data-kind="soft" aria-hidden="true" />
            {spec.legend.soft}
          </li>
        </>
      )}
      {spec.mark && (
        <li>
          <span className="chart-key" data-kind="line" aria-hidden="true" />
          {spec.mark.text}
        </li>
      )}
    </ul>
  );
}

/**
 * One chart. It is a real table underneath (row name, value, detail), drawn as bars or as columns
 * by charts.css, so what a screen reader reads and what the eye sees can never disagree.
 */
export function Chart({ spec, headingLevel: Heading = 'h2' }: { spec: ChartSpec; headingLevel?: 'h2' | 'h3' }) {
  const titleId = useId();
  const frameRef = useRef<HTMLElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [hasDetails, setHasDetails] = useState(false);
  const [tip, setTip] = useState<Tip | null>(null);

  const { bars, form, mark } = spec;
  const limit = spec.shown ?? bars.length;
  const visible = isOpen ? bars : bars.slice(0, limit);
  // The scale covers every row, so opening the rest does not redraw the first ones.
  const top = Math.max(...bars.map((b) => b.of ?? b.value), mark?.value ?? 0, 0) || 1;
  const longest = Math.max(...bars.map((b) => b.text.length));
  const longestLabel = Math.max(...bars.map((b) => b.label.length));

  const showTip = (bar: ChartBar, el: Element, clientX?: number) => {
    const frame = frameRef.current?.getBoundingClientRect();
    if (!frame) return;
    const row = el.getBoundingClientRect();
    const isBelow = row.top < TIP_CLEARANCE;
    setTip({
      bar,
      x: (clientX ?? row.left + row.width / 2) - frame.left,
      y: (isBelow ? row.bottom : row.top) - frame.top,
      isBelow,
    });
  };
  const hideTip = () => setTip(null);
  const hover = (bar: ChartBar) => ({
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType !== 'touch') showTip(bar, e.currentTarget, e.clientX);
    },
    onPointerLeave: hideTip,
    onFocus: (e: FocusEvent<HTMLElement>) => showTip(bar, e.currentTarget),
    onBlur: hideTip,
  });

  return (
    <figure ref={frameRef} className="chart" aria-labelledby={titleId}>
      <figcaption className="chart-head">
        <Heading id={titleId} className="chart-title">
          {spec.title}
        </Heading>
        {spec.lede && <p className="chart-lede">{spec.lede}</p>}
        <Legend spec={spec} />
      </figcaption>

      <table
        role="table"
        className="chart-table"
        aria-labelledby={titleId}
        data-form={form}
        data-stacked={spec.isStacked || undefined}
        data-details={hasDetails || undefined}
        style={shares({
          '--tip': `${longest + 1}ch`,
          '--label': `${longestLabel}ch`,
          '--rows': visible.length,
          ...(mark ? { '--mark': mark.value / top } : {}),
        })}
        data-mark={mark ? '' : undefined}
      >
        <thead role="rowgroup" className="sr-only">
          <tr role="row">
            <th role="columnheader" scope="col">
              {spec.rowName}
            </th>
            <th role="columnheader" scope="col">
              {spec.valueName}
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {visible.map((bar, i) => (
            <tr
              key={bar.id}
              role="row"
              className="chart-row"
              data-context={bar.isContext || undefined}
              data-active={tip?.bar.id === bar.id || undefined}
              {...hover(bar)}
            >
              <th role="rowheader" scope="row" className="chart-label">
                {bar.href ? <Link to={bar.href}>{bar.label}</Link> : <YearLabel text={bar.label} short={form === 'years' ? shortYear(bar.label, i, visible.length) : null} />}
                {bar.sub && <span className="chart-sub"> {bar.sub}</span>}
              </th>
              <td role="cell" className="chart-cell">
                <span
                  className="chart-track"
                  aria-hidden="true"
                  style={shares({
                    '--size': (bar.of ?? bar.value) / top,
                    '--part': bar.of ? bar.value / bar.of : 1,
                  })}
                >
                  {bar.of !== undefined && <span className="chart-whole" />}
                  {bar.value > 0 && <span className="chart-part" />}
                </span>
                <span className="chart-value">{bar.text}</span>
                {bar.detail && <span className="chart-detail">{bar.detail}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {(bars.length > limit || bars.some((b) => b.detail)) && (
        <p className="chart-actions">
          {bars.length > limit && (
            <button type="button" className="btn-text" aria-expanded={isOpen} onClick={() => setIsOpen((v) => !v)}>
              {isOpen ? 'Show fewer' : `Show all ${bars.length.toLocaleString('en-IN')}`}
            </button>
          )}
          {bars.some((b) => b.detail) && (
            <button
              type="button"
              className="btn-text"
              aria-pressed={hasDetails}
              onClick={() => setHasDetails((v) => !v)}
            >
              {hasDetails ? 'Hide details' : 'Show details'}
            </button>
          )}
        </p>
      )}

      {spec.note && <p className="chart-note">{spec.note}</p>}

      {tip && (
        <div
          className="chart-tip"
          aria-hidden="true"
          data-below={tip.isBelow || undefined}
          style={shares({ '--x': `${tip.x}px`, '--y': `${tip.y}px` })}
        >
          <strong>{tip.bar.text}</strong>
          <span>{tip.bar.label}</span>
          {tip.bar.detail && <span className="quiet">{tip.bar.detail}</span>}
        </div>
      )}
    </figure>
  );
}
