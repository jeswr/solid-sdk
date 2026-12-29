// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// Shown while the browser follows the redirect, and as a fallback link if it doesn't.

export function MovedNotice({ href }: { href: string }) {
  return (
    <main className="moved-notice">
      <h1>Access Manager is now part of Solid Suite</h1>
      <p>Access requests and everything you share now live in Permissions.</p>
      <p>
        Anything you approved here before the move stays in your storage and still works, but
        Permissions doesn’t list it in History.
      </p>
      <p>
        <a href={href}>Open Permissions in Solid Suite</a>
      </p>
    </main>
  );
}
