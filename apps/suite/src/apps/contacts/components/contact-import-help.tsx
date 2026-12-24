// AUTHORED-BY Claude Opus 5.6
const GUIDES = [
  {
    name: "Google",
    steps: [
      "On a computer, open contacts.google.com.",
      "Choose Export, then Google CSV or vCard. Both work here.",
      "Choose Export again to save the file.",
    ],
  },
  {
    name: "iPhone",
    steps: [
      "Open Contacts and choose Lists.",
      "Touch and hold a list, such as All iCloud, then choose Export.",
      "Save the file to Files, then choose it here.",
    ],
  },
  {
    name: "iCloud",
    steps: [
      "On a computer, open icloud.com/contacts.",
      "Select one contact, then press Ctrl+A (Command+A on a Mac) to select everyone.",
      "Choose the Share button, then Export vCard.",
    ],
  },
  {
    name: "Outlook",
    steps: [
      "On the web, open People.",
      "Choose Manage contacts, then Export contacts.",
      "Save the CSV file.",
    ],
  },
  {
    name: "Android",
    steps: [
      "Open Contacts and choose Organise, or Manage contacts on a Samsung phone.",
      "Choose Export to file.",
      "Save the .vcf file, then choose it here.",
    ],
  },
] as const;

/** Where to find a file to import, for each place people keep contacts. */
export function ContactExportHelp() {
  return (
    <details className="con-import-help">
      <summary>How to export from Google, iPhone or iCloud, Outlook, Android</summary>
      {GUIDES.map(({ name, steps }) => (
        <section key={name} aria-label={name}>
          <h3>{name}</h3>
          <ol>
            {steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </section>
      ))}
    </details>
  );
}
