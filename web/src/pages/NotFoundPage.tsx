import { Link } from '../router';

export function NotFoundPage({ path }: { path: string }) {
  return (
    <section className="wrap band page-short">
      <h1>There is no page here.</h1>
      <p className="lede">
        Nothing is published at <code>{path}</code>. The address may have a typing mistake, or the page may
        have moved.
      </p>
      <ul className="plain-links">
        <li>
          <Link to="/findings">Search the findings</Link>
        </li>
        <li>
          <Link to="/projects">See what is being checked</Link>
        </li>
        <li>
          <Link to="/graveyard">Look through retracted findings</Link>
        </li>
        <li>
          <Link to="/">Go to the homepage</Link>
        </li>
      </ul>
    </section>
  );
}
