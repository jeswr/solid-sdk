// AUTHORED-BY Claude Opus 5.6
import styles from "./share.module.css";

/** Warns about chosen accounts whose address led to no profile (`useAccountCheck`). */
export function MissingAccounts({ webIds }: { webIds: readonly string[] }) {
  if (!webIds.length) return null;
  return (
    <div role="alert" className={styles.unknown}>
      <p>Couldn't find an account at:</p>
      <ul>
        {webIds.map((webId) => (
          <li key={webId}>{webId}</li>
        ))}
      </ul>
      <p>
        Check the address with the person before you add it. If it's wrong, they won't get access,
        and someone else might.
      </p>
    </div>
  );
}
