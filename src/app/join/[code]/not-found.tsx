import Link from "next/link";

/** An unknown or revoked code. Both look the same, so a code reveals nothing. */
export default function JoinNotFound() {
  return (
    <main id="main" className="page">
      <div className="stack narrow">
        <section className="card stack" aria-labelledby="join-missing">
          <h1 id="join-missing">This code doesn&apos;t work</h1>
          <p>
            Check that it was typed exactly as your tutor gave it. If it was, your tutor may have
            stopped sharing this set; ask them for a new link.
          </p>
          <Link className="btn" href="/">
            Go to your courses
          </Link>
        </section>
      </div>
    </main>
  );
}
