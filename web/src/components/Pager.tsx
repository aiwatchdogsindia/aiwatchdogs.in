import { Link } from '../router';

/** Previous and next, with the page number between them. Nothing when there is only one page. */
export function Pager({
  page,
  lastPage,
  href,
  label,
}: {
  page: number;
  lastPage: number;
  /** The address of a page, counted from 1. */
  href: (page: number) => string;
  label: string;
}) {
  if (lastPage <= 1 && page <= 1) return null;
  return (
    <nav className="pager" aria-label={label}>
      {page > 1 ? (
        <Link to={href(page - 1)} rel="prev">
          Previous
        </Link>
      ) : (
        <span className="quiet">Previous</span>
      )}
      <span className="num">
        Page {Math.min(page, lastPage).toLocaleString('en-IN')} of {lastPage.toLocaleString('en-IN')}
      </span>
      {page < lastPage ? (
        <Link to={href(page + 1)} rel="next">
          Next
        </Link>
      ) : (
        <span className="quiet">Next</span>
      )}
    </nav>
  );
}
