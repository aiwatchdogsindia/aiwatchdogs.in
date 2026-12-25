import { Fragment } from 'react';

/** Facts about a finding on one line. Short ones ("2014-15") stay in one piece when the line wraps. */
export function MetaLine({
  items,
  className,
}: {
  items: ReadonlyArray<string | null | undefined>;
  className?: string;
}) {
  const facts = items.filter((item): item is string => Boolean(item));
  if (facts.length === 0) return null;
  return (
    <p className={className ? `meta ${className}` : 'meta'}>
      {facts.map((fact, i) => (
        <Fragment key={`${fact}-${i}`}>
          {i > 0 && ' '}
          <span className={fact.length <= 28 ? 'nowrap' : undefined}>{fact}</span>
        </Fragment>
      ))}
    </p>
  );
}
