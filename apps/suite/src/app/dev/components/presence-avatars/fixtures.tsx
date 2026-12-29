// AUTHORED-BY Claude Opus 5.5
import { PresenceAvatars, type PresencePerson } from "@jeswr/suite-ui";

/** One viewer and one editor: both fit, so every avatar is drawn. */
export const presencePair: readonly PresencePerson[] = [
  { id: "https://avery.example/profile/card#me", name: "Avery Reed", activity: "viewing" },
  { id: "https://robin.example/profile/card#me", name: "Robin Fern", activity: "editing" },
];

/** Six people with max 4: three avatars and a "+3" entry naming the rest. */
export const presenceCrowd: readonly PresencePerson[] = [
  ...presencePair,
  { id: "https://sam.example/profile/card#me", name: "Sam Okafor", activity: "editing" },
  { id: "https://jo.example/profile/card#me", name: "Jo Lindqvist", activity: "viewing" },
  { id: "https://kai.example/profile/card#me", name: "Kai Moreno" },
  { id: "https://lee.example/profile/card#me", name: "Lee Hart", activity: "viewing" },
];

const examples = [
  { title: "Viewing and editing", people: presencePair, max: 4 },
  { title: "Overflow (+3)", people: presenceCrowd, max: 4 },
] as const;

export function PresenceAvatarsFixture() {
  return (
    <main id="main-content" tabIndex={-1} className="fixture-page">
      <div className="fixture-heading">
        <p className="eyebrow">Solid Suite · Design system</p>
        <h1>presence-avatars</h1>
        <a href="/dev/components">All component fixtures</a>
      </div>
      <div className="sample-grid">
        {(["comfortable", "compact"] as const).map((density) => (
          <section
            key={density}
            data-density={density}
            aria-label={`${density} fixtures`}
            className="fixture-density"
          >
            <h2>{density === "compact" ? "Compact" : "Comfortable"}</h2>
            {examples.map((example) => (
              <section
                key={example.title}
                className="foundation-card fixture-component"
                data-fixture={`presence-${example.people.length}`}
              >
                <h3>{example.title}</h3>
                <div className="fixture-row">
                  <PresenceAvatars people={example.people} max={example.max} />
                  <PresenceAvatars people={example.people} max={example.max} size="sm" />
                </div>
              </section>
            ))}
          </section>
        ))}
      </div>
    </main>
  );
}
