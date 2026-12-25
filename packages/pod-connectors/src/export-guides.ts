// AUTHORED-BY Claude Opus 5.6
/**
 * How a person gets the file each adapter reads: the steps on the service's own site or app,
 * where to start, how long it usually takes and which file to choose. Shown before the file
 * picker. This is a data file: change it when a service moves a menu, and update the source.
 *
 * `source.basis` is honest about what was read on `source.checkedAt`:
 *   - "official": the service's own help or product page states these steps.
 *   - "community": the service's staff or users state them on the service's own forum.
 *   - "general": the service's page could not be read without signing in or running its
 *     scripts, so the steps name the place in general words and quote no menu we did not see.
 */

export interface ExportGuideSource {
  readonly url: string;
  /** ISO date on which the source was last checked. */
  readonly checkedAt: string;
  readonly basis: "official" | "community" | "general";
}

export interface ExportGuideVariant {
  readonly name: string;
  readonly steps: readonly string[];
  readonly source: ExportGuideSource;
}

export interface ExportGuide {
  /** What a recognised file is called, as in "This looks like your Netflix viewing history". */
  readonly recognisedAs: string;
  readonly steps: readonly string[];
  /** The page to start on; absent when the export starts inside an app. */
  readonly requestUrl?: string;
  /** How long until there is a file, as a sentence. */
  readonly wait: string;
  /** Which of the downloaded files to choose, as a sentence. */
  readonly chooseFile: string;
  /** Something that a person should know before they start or import. */
  readonly note?: string;
  /** How to bring what was added up to date, months later; absent when the service has closed. */
  readonly later?: string;
  /** The same kind of file from particular providers (banks). */
  readonly variants?: readonly ExportGuideVariant[];
  readonly source: ExportGuideSource;
}

const CHECKED = "2026-12-23";
const LATER =
  "To bring it up to date later, get a new file and add it here. What you already have is not added twice.";
const official = (url: string, checkedAt = CHECKED): ExportGuideSource => ({
  url,
  checkedAt,
  basis: "official",
});
const community = (url: string): ExportGuideSource => ({
  url,
  checkedAt: CHECKED,
  basis: "community",
});
const general = (url: string): ExportGuideSource => ({ url, checkedAt: CHECKED, basis: "general" });

export const EXPORT_GUIDES: Readonly<Record<string, ExportGuide>> = {
  spotify: {
    recognisedAs: "your Spotify listening history",
    steps: [
      "Open Account privacy on the Spotify website and sign in.",
      "Find “Download your data”.",
      "Tick “Extended streaming history” for everything you have played, or “Account data” for about the last year.",
      "Send the request, then download the ZIP when Spotify says it is ready.",
    ],
    requestUrl: "https://www.spotify.com/account/privacy/",
    wait: "Spotify prepares the file and tells you when it is ready. It is not instant.",
    chooseFile: "Choose the ZIP as it is. You do not need to unzip it.",
    note: "Plays from private sessions, and details such as your IP address, are left out.",
    later: LATER,
    source: official("https://support.spotify.com/us/article/data-rights-and-privacy-settings/"),
  },
  netflix: {
    recognisedAs: "your Netflix viewing history",
    steps: [
      "Sign in to Netflix in a web browser and open your Account page.",
      "Choose Profiles, then the profile you want.",
      "Open Viewing activity.",
      "Scroll to the bottom and choose “Download all”.",
    ],
    requestUrl: "https://www.netflix.com/viewingactivity",
    wait: "The file downloads straight away.",
    chooseFile: "Choose the CSV file that Netflix downloads.",
    note: "Each profile has its own file. You can add several, and they are listed together.",
    later: LATER,
    source: official("https://help.netflix.com/en/node/101917", "2026-12-24"),
  },
  "amazon-orders": {
    recognisedAs: "your Amazon order history",
    steps: [
      "Open Request your data on Amazon and sign in.",
      "Choose your orders, or all of your data, and submit the request.",
      "Confirm using the link in the email Amazon sends you.",
      "Download the files when Amazon emails you again.",
    ],
    requestUrl: "https://www.amazon.com/hz/privacy-central/data-requests/preview.html",
    wait: "Amazon prepares the files and emails you. This often takes a few days.",
    chooseFile: "Choose the ZIP that holds your orders, or the order history CSV inside it.",
    note: "If you shop on another Amazon site, sign in there and look for the same request in your account. You can add both files.",
    later: LATER,
    source: official(
      "https://www.amazon.com/gp/help/customer/display.html?nodeId=TP1zlemejtTn6pwYKS",
    ),
  },
  uber: {
    recognisedAs: "your Uber trips",
    steps: [
      "Open Uber’s download page and sign in.",
      "Request a copy of your data.",
      "Download the ZIP when Uber tells you it is ready.",
    ],
    requestUrl: "https://myprivacy.uber.com/privacy/exploreyourdata/download",
    wait: "Uber lets you know when the download is ready.",
    chooseFile: "Choose the ZIP, or the trips file in its Rider folder.",
    later: LATER,
    source: official("https://help.uber.com/h/3d476006-87a4-4404-ac1e-216825414e05"),
  },
  "apple-health": {
    recognisedAs: "your Apple Health export",
    steps: [
      "Open the Health app on your iPhone.",
      "Tap your picture or initials at the top right.",
      "Tap Export All Health Data.",
      "Save the file somewhere you can reach from this device, such as Files or iCloud Drive.",
    ],
    wait: "Your iPhone makes the file while you wait. Years of data can take a few minutes.",
    chooseFile: "Choose the ZIP as it is. You do not need to unzip it.",
    note: "Workouts are added. Steps, heart rate and other measurements are not.",
    later: LATER,
    source: official("https://support.apple.com/guide/iphone/iph5ede58c3d/ios"),
  },
  whatsapp: {
    recognisedAs: "a WhatsApp chat",
    steps: [
      "Open the chat in WhatsApp on your phone.",
      "Open the chat’s menu and choose Export chat. On Android it is under More options, then More.",
      "Choose Without media.",
      "Save or send the file to this device.",
    ],
    wait: "WhatsApp makes the file straight away.",
    chooseFile: "Choose the text file, or the ZIP if WhatsApp gives you one.",
    note: "Each file holds one chat. You can add several, and a newer file of the same chat adds only what is new. Keep the name WhatsApp gives the file, because it names the chat.",
    later: LATER,
    source: official("https://faq.whatsapp.com/1180414079177245"),
  },
  goodreads: {
    recognisedAs: "your Goodreads library",
    steps: [
      "Sign in to Goodreads in a web browser and open its Import and export page.",
      "Choose “Export Library”.",
      "Download the file when Goodreads has prepared it.",
    ],
    requestUrl: "https://www.goodreads.com/review/import",
    wait: "A large library can take a few minutes.",
    chooseFile: "Choose the CSV file you download.",
    later: LATER,
    source: general("https://help.goodreads.com/s/article/000001100"),
  },
  steam: {
    recognisedAs: "your Steam games",
    steps: [
      "Open Steam’s account data page and sign in.",
      "Ask for a copy of your data, or open the part that lists your games.",
      "Download it when Steam says it is ready.",
    ],
    requestUrl: "https://help.steampowered.com/en/accountdata",
    wait: "Steam says on the page how long it needs.",
    chooseFile: "Choose the ZIP, or the JSON file that lists your games.",
    later: LATER,
    source: general("https://help.steampowered.com/en/accountdata"),
  },
  chatgpt: {
    recognisedAs: "your ChatGPT conversations",
    steps: [
      "Open ChatGPT and go to Settings, then Data controls.",
      "Choose Export data, then Confirm export.",
      "Download the ZIP from the link ChatGPT sends you.",
    ],
    requestUrl: "https://chatgpt.com",
    wait: "It can take up to 7 days. The link arrives by email or text, and stops working after 24 hours.",
    chooseFile: "Choose the ZIP as it is. You do not need to unzip it.",
    later: LATER,
    source: official("https://help.openai.com/en/articles/7260999", "2026-12-24"),
  },
  "bank-statements": {
    recognisedAs: "a bank statement",
    steps: [
      "Sign in to your bank’s website or app.",
      "Open the account and look for Statements, Export or Download.",
      "Choose the dates you want.",
      "Choose CSV. If your bank offers OFX or QFX instead, that works too.",
    ],
    wait: "Most banks give you the file straight away.",
    chooseFile: "Choose the CSV, OFX or QFX file. A PDF statement cannot be read.",
    note: "Download one account at a time.",
    later:
      "To bring it up to date later, download the days since then and add them here. The dates can overlap: payments that are already there are not added twice.",
    variants: [
      {
        name: "Monzo",
        steps: [
          "Tap the three dots on your card, then Bank statements.",
          "Choose the dates, then CSV.",
        ],
        source: official(
          "https://monzo.com/help/budgeting-overdrafts-savings/exporting-my-transactions",
        ),
      },
      {
        name: "Revolut",
        steps: [
          "On Home, choose Accounts, then the currency.",
          "Choose More, then Statement.",
          "Choose Excel and the dates, then Generate.",
        ],
        source: official(
          "https://help.revolut.com/en-US/help/profile-and-plan/managing-my-account/account-statement-per-chosen-currency/",
        ),
      },
      {
        name: "HSBC UK",
        steps: [
          "Log on to online banking on the website and choose the account.",
          "Choose Search and filter, set the dates, then Search.",
          "Choose Download, then CSV, then Continue.",
        ],
        source: official("https://www.hsbc.co.uk/help/banking-made-easy/online-statements/"),
      },
      {
        name: "Starling",
        steps: ["Ask for a statement in the app, and choose CSV as the format."],
        source: general(
          "https://help.starlingbank.com/joint/topics/account-support/can-i-get-a-csv-statement/",
        ),
      },
    ],
    source: general(
      "https://monzo.com/help/budgeting-overdrafts-savings/exporting-my-transactions",
    ),
  },
  "google-takeout": {
    recognisedAs: "a Google Takeout archive",
    steps: [
      "Open Google Takeout and sign in.",
      "Choose the Google products to include. Calendar, contacts, mail, Drive, activity, location and Fit can be read here.",
      "Leave Mail out if you have thousands of messages, or add it later in an export of its own. Each message is saved and checked separately, so 3,000 can take an hour.",
      "Choose Next step, then ZIP as the file type.",
      "Choose Create export.",
      "Download the ZIP from the email Google sends you.",
    ],
    requestUrl: "https://takeout.google.com",
    wait: "Google says most exports arrive the same day, though large ones can take several days.",
    chooseFile: "Choose the ZIP as it is. If Google split it into parts, add them one at a time.",
    note: "The download link stops working after about a week. Contacts are listed in Home; to have them in the Contacts app too, open the ZIP and add its contacts file there.",
    later:
      "To bring it up to date later, choose scheduled exports: Google makes a new file every 2 months for a year. Add each one here. What you already have is not added twice.",
    source: official("https://support.google.com/accounts/answer/3024190", "2026-12-24"),
  },
  letterboxd: {
    recognisedAs: "your Letterboxd films",
    steps: [
      "Sign in to Letterboxd in a desktop web browser.",
      "Open Settings, then Data.",
      "Choose to export your data.",
    ],
    requestUrl: "https://letterboxd.com/settings/data/",
    wait: "Letterboxd makes the ZIP when you ask for it.",
    chooseFile: "Choose the ZIP as it is. You do not need to unzip it.",
    later: LATER,
    source: official("https://support.letterboxd.com/hc/en-us/articles/15179196880911"),
  },
  pocket: {
    recognisedAs: "your saved links from Pocket",
    steps: [
      "Pocket has closed, and it no longer gives out exports.",
      "If you downloaded your saves before then, find that file on your device.",
    ],
    wait: "There is no new file to wait for.",
    chooseFile: "Choose the ZIP or CSV you downloaded, or an older ril_export.html.",
    source: official("https://support.mozilla.org/en-US/kb/future-of-pocket"),
  },
  storygraph: {
    recognisedAs: "your reading library",
    steps: [
      "Sign in to The StoryGraph in a web browser.",
      "Open Manage Account and find the export page.",
      "Ask for your export, and download the file when it is ready.",
    ],
    requestUrl: "https://app.thestorygraph.com/user-export",
    wait: "The StoryGraph tells you when the file is ready.",
    chooseFile: "Choose the CSV file.",
    note: "A reading log exported from Open Library works here too.",
    later: LATER,
    source: community("https://roadmap.thestorygraph.com/requests-ideas/posts/export-csv"),
  },
  telegram: {
    recognisedAs: "your Telegram chats",
    steps: [
      "Install or open Telegram Desktop on a computer.",
      "Open Settings and choose Export Telegram data. For one chat, open its menu and choose Export chat history.",
      "Under format, choose JSON rather than HTML.",
      "Choose Export.",
    ],
    wait: "Telegram makes the file while you wait.",
    chooseFile: "Choose result.json from the export folder.",
    note: "Photos and other attachments are listed by name, not copied.",
    later: LATER,
    source: official("https://telegram.org/blog/export-and-more"),
  },
  garmin: {
    recognisedAs: "your Garmin data",
    steps: [
      "Open Garmin’s data management page and sign in.",
      "Choose to export your data and send the request.",
      "Download the ZIP from the email Garmin sends you.",
    ],
    requestUrl: "https://www.garmin.com/account/datamanagement/",
    wait: "Garmin emails you when the file is ready. It is not instant.",
    chooseFile: "Choose the ZIP as it is. A list of activities saved as CSV works too.",
    later: LATER,
    source: general("https://support.garmin.com/en-US/?faq=q22kMdCbU23NUT2Wmspz16"),
  },
  whoop: {
    recognisedAs: "your WHOOP data",
    steps: [
      "Open the WHOOP app and go to More, then App Settings.",
      "Choose Data Export and check your email address.",
      "Choose Create Export.",
      "Download the ZIP from the email WHOOP sends you.",
    ],
    wait: "The email usually arrives within 24 hours. Its link stops working after 7 days.",
    chooseFile: "Choose the ZIP as it is. You do not need to unzip it.",
    note: "Sleep, heart rate and workouts are added. WHOOP’s own scores and your journal are not.",
    later: LATER,
    source: community("https://community.whoop.com/t/9225"),
  },
  strava: {
    recognisedAs: "your Strava activities",
    steps: [
      "Sign in to Strava in a web browser and open Settings, then My Account.",
      "Under “Download your account”, choose Get Started.",
      "Choose Request download. Do not go on to any step that deletes your account.",
      "Download the ZIP from the email Strava sends you.",
    ],
    requestUrl: "https://www.strava.com/account",
    wait: "Strava says that this may take a few hours.",
    chooseFile: "Choose the ZIP as it is. You do not need to unzip it.",
    note: "The date, time, distance and type of each activity are added, not the route. Adding the same activity as a GPX, FIT or TCX file as well would count it twice.",
    later: LATER,
    source: official("https://support.strava.com/hc/en-us/articles/216918437", "2026-12-24"),
  },
  reddit: {
    recognisedAs: "your Reddit saves and communities",
    steps: [
      "Open Reddit’s data request page and sign in.",
      "Ask for a copy of your data.",
      "Download the ZIP when Reddit sends you a message with the link.",
    ],
    requestUrl: "https://www.reddit.com/settings/data-request",
    wait: "Reddit may take up to 30 days.",
    chooseFile: "Choose the ZIP as it is. You do not need to unzip it.",
    note: "Only what you saved and the communities you joined are read. Messages, votes and IP addresses are not.",
    later: LATER,
    source: general("https://www.reddit.com/settings/data-request"),
  },
  "activity-files": {
    recognisedAs: "recorded workouts or routes",
    steps: [
      "Open the activity in the app or website that recorded it.",
      "Look for Export or Download.",
      "Choose GPX, FIT or TCX.",
    ],
    wait: "Most services give you the file straight away.",
    chooseFile: "Choose one GPX, FIT or TCX file, or a ZIP of them.",
    later: LATER,
    source: general("https://support.strava.com/hc/en-us/articles/216918437"),
  },
};

/** The guide for a file adapter. */
export function exportGuideFor(adapterId: string): ExportGuide | undefined {
  return Object.hasOwn(EXPORT_GUIDES, adapterId) ? EXPORT_GUIDES[adapterId] : undefined;
}
