// AUTHORED-BY Claude Opus 5.6
/**
 * Small invented files in each service's real export format: what a person would drop. Every
 * name, title, place and id is fictional. Entries with `zip` are the paths of the archive the
 * service sends.
 */
import { strToU8, zipSync } from "fflate";
import { MONZO, OFX, REVOLUT, STARLING } from "../src/bank-statements/fixtures.js";
import { STRAVA_GPX, syntheticFit } from "./activity-fixtures.js";

export const zipOf = (files: Record<string, string | Uint8Array>): Uint8Array =>
  zipSync(
    Object.fromEntries(
      Object.entries(files).map(([name, content]) => [
        name,
        typeof content === "string" ? strToU8(content) : content,
      ]),
    ),
  );

export const NETFLIX_CSV = `Title,Date
"Harbour Lights: Season 1: The Tide",1/2/2026
"Paper Lanterns",2/14/2026
`;
export const GOODREADS_CSV = `Book Id,Title,Author,Author l-f,Additional Authors,ISBN,ISBN13,My Rating,Average Rating,Publisher,Binding,Number of Pages,Year Published,Original Publication Year,Date Read,Date Added,Bookshelves,Bookshelves with positions,Exclusive Shelf,My Review,Spoiler,Private Notes,Read Count,Owned Copies
101,"The Glass Orchard","Rowan Vale","Vale, Rowan",,"=""""","=""""",4,3.91,Example Press,Paperback,312,2021,2021,2026/02/11,2026/01/03,,,read,,,,1,0
`;
export const STORYGRAPH_CSV = `Title,Authors,Contributors,ISBN/UID,Format,Read Status,Date Added,Last Date Read,Dates Read,Read Count,Moods,Pace,Character- or Plot-Driven?,Strong Character Development?,Loveable Characters?,Diverse Characters?,Flawed Characters?,Star Rating,Review,Content Warnings,Content Warning Description,Tags,Owned?
The Glass Orchard,Rowan Vale,,,paperback,read,2026/01/03,2026/02/11,2026/02/11,1,,,,,,,,4.25,,,,,No
`;
export const AMAZON_CSV = `Website,Order ID,Order Date,Purchase Order Number,Currency,Unit Price,Unit Price Tax,Shipping Charge,Total Discounts,Total Owed,Product Name,Order Status
Example.co.uk,111-0000001-0000001,2026-03-04T10:00:00Z,Not Applicable,GBP,8.00,1.60,0,0,9.60,Desk lamp bulb,Closed
`;
export const UBER_CSV = `City,Product Type,Trip or Order Status,Request Time,Begin Trip Time,Begin Trip Lat,Begin Trip Lng,Begin Trip Address,Dropoff Time,Dropoff Lat,Dropoff Lng,Dropoff Address,Distance (miles),Fare Amount,Fare Currency
Exampleton,UberX,COMPLETED,2026-04-01 09:00:00 +0000 UTC,2026-04-01 09:05:00 +0000 UTC,1,2,1 Example Street,2026-04-01 09:20:00 +0000 UTC,1,2,2 Example Street,3.2,11.40,GBP
`;
export const APPLE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE HealthData [
<!-- HealthKit Export Version: 14 -->
<!ELEMENT HealthData (ExportDate,Me,(Record|Workout)*)>
<!ATTLIST HealthData
  locale CDATA #REQUIRED
>
]>
<HealthData locale="en_GB">
 <ExportDate value="2026-06-02 08:00:00 +0100"/>
 <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="30.5" durationUnit="min" totalDistance="5.1" totalDistanceUnit="km" startDate="2026-06-01 07:00:00 +0100" endDate="2026-06-01 07:30:30 +0100"/>
</HealthData>
`;
export const WHATSAPP_TXT = `[14/02/2026, 09:30:00] Harbour walk: \u200eMessages and calls are end-to-end encrypted.
[14/02/2026, 09:30:15] Alex: Shall we meet at ten?
[14/02/2026, 09:31:02] Sam: Yes, by the pier
`;
export const WHATSAPP_ANDROID_TXT = `14/02/2026, 09:30 - Messages and calls are end-to-end encrypted. Tap to learn more.
14/02/2026, 09:31 - Alex: Shall we meet at ten?
`;
export const STEAM_JSON = JSON.stringify({
  response: { game_count: 1, games: [{ appid: 1, name: "Example Quest", playtime_forever: 95 }] },
});
export const CHATGPT_JSON = JSON.stringify([
  {
    title: "Planning a garden",
    create_time: 1_770_000_000,
    update_time: 1_770_000_100,
    mapping: {
      a: {
        message: {
          author: { role: "user" },
          create_time: 1_770_000_000,
          content: { content_type: "text", parts: ["What grows in shade?"] },
        },
      },
    },
    conversation_id: "synthetic-1",
  },
]);
export const SPOTIFY_EXTENDED_JSON = JSON.stringify([
  {
    ts: "2026-01-02T03:04:05Z",
    username: "synthetic",
    platform: "web",
    ms_played: 200_000,
    conn_country: "GB",
    ip_addr: "192.0.2.1",
    master_metadata_track_name: "Slow Morning",
    master_metadata_album_artist_name: "The Synthetics",
    master_metadata_album_album_name: "First Light",
    spotify_track_uri: "spotify:track:0000000000000000000001",
  },
]);
export const SPOTIFY_BASIC_JSON = JSON.stringify([
  {
    endTime: "2026-01-02 03:04",
    artistName: "The Synthetics",
    trackName: "Slow Morning",
    msPlayed: 200_000,
  },
]);
export const TELEGRAM_CHAT_JSON = JSON.stringify({
  name: "Harbour walk",
  type: "personal_chat",
  id: 42,
  messages: [
    {
      id: 1,
      type: "message",
      date: "2026-02-14T09:30:15",
      date_unixtime: "1771061415",
      from: "Alex",
      from_id: "user1",
      text: "Shall we meet at ten?",
    },
  ],
});
export const TELEGRAM_ACCOUNT_JSON = JSON.stringify({
  about: "Here is the data you requested.",
  chats: { about: "", list: [JSON.parse(TELEGRAM_CHAT_JSON)] },
});
export const POCKET_CSV = `title,url,time_added,tags,status
Growing ferns,https://example.org/ferns,1700000000,garden|shade,unread
`;
export const POCKET_HTML = `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><title>Pocket Export</title></head><body>
<h1>Unread</h1><ul><li><a href="https://example.org/ferns" time_added="1700000000" tags="garden">Growing ferns</a></li></ul>
</body></html>`;
export const LETTERBOXD_DIARY = `Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date
2026-03-02,Paper Lanterns,2024,https://boxd.it/aaaa,4,,,2026-03-01
`;
export const GARMIN_CSV = `Activity Type,Date,Favorite,Title,Distance,Calories,Time
Running,2026-06-01 06:30:00,false,"Morning run",5.43,345,00:33:05
`;
export const WHOOP_SLEEPS = `Sleep onset,Wake onset,Cycle timezone,Asleep duration (min),Light sleep duration (min),Deep (SWS) duration (min),REM duration (min),Respiratory rate (rpm)
2026-06-01 22:45:00,2026-06-02 06:30:00,UTC+01:00,420,240,90,90,14.2
`;
export const TAKEOUT_ACTIVITY = JSON.stringify([
  {
    header: "YouTube",
    title: "Watched How to prune a fern",
    titleUrl: "https://www.youtube.com/watch?v=synthetic01",
    time: "2026-05-01T18:00:00.000Z",
    products: ["YouTube"],
  },
]);
export const TAKEOUT_VCF = `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Alex Example\r\nEMAIL:alex@example.org\r\nEND:VCARD\r\n`;
/** The real header, with its two repeated names. */
export const STRAVA_CSV = `Activity ID,Activity Date,Activity Name,Activity Type,Activity Description,Elapsed Time,Distance,Max Heart Rate,Relative Effort,Commute,Activity Private Note,Activity Gear,Filename,Athlete Weight,Bike Weight,Elapsed Time,Moving Time,Distance,Max Speed
9001,"Jun 1, 2026, 6:30:00 AM",Morning Run,Run,,1900,5.21,,,false,,,activities/9001.fit.gz,,,1900.0,1800.0,5210.3,4.1
9002,"Jun 2, 2026, 5:15:00 PM",Ride home,E-Bike Ride,,1500,7.80,,,true,,,activities/9002.fit.gz,,,1500.0,1450.0,7800.0,9.2
`;
export const REDDIT_SAVED_POSTS = `id,permalink
1abcde,https://www.reddit.com/r/gardening/comments/1abcde/what_grows_in_deep_shade/
`;
export const REDDIT_SAVED_COMMENTS = `id,permalink
kx1yz2,https://www.reddit.com/r/gardening/comments/1abcde/what_grows_in_deep_shade/kx1yz2/
`;
export const REDDIT_SUBSCRIBED = `subreddit
gardening
`;

export interface ExportSample {
  /** What the sample is, for test names. */
  label: string;
  adapterId: string;
  name: string;
  content: string | Uint8Array;
}

/** One file as a service names it, for every file adapter. */
export const PLAIN_SAMPLES: readonly ExportSample[] = [
  ["Netflix", "netflix", "NetflixViewingHistory.csv", NETFLIX_CSV],
  ["Goodreads", "goodreads", "goodreads_library_export.csv", GOODREADS_CSV],
  ["StoryGraph", "storygraph", "export.csv", STORYGRAPH_CSV],
  ["Amazon", "amazon-orders", "Order History.csv", AMAZON_CSV],
  ["Uber", "uber", "trips_data-0.csv", UBER_CSV],
  ["Apple Health", "apple-health", "export.xml", APPLE_XML],
  ["WhatsApp on iPhone", "whatsapp", "_chat.txt", WHATSAPP_TXT],
  ["WhatsApp on Android", "whatsapp", "WhatsApp Chat with Sam.txt", WHATSAPP_ANDROID_TXT],
  ["Steam", "steam", "games.json", STEAM_JSON],
  ["ChatGPT", "chatgpt", "conversations.json", CHATGPT_JSON],
  ["Spotify extended", "spotify", "Streaming_History_Audio_2026_0.json", SPOTIFY_EXTENDED_JSON],
  ["Spotify account data", "spotify", "StreamingHistory_music_0.json", SPOTIFY_BASIC_JSON],
  ["Telegram chat", "telegram", "result.json", TELEGRAM_CHAT_JSON],
  ["Telegram account", "telegram", "result.json", TELEGRAM_ACCOUNT_JSON],
  ["Pocket CSV", "pocket", "part_000000.csv", POCKET_CSV],
  ["Pocket HTML", "pocket", "ril_export.html", POCKET_HTML],
  ["Letterboxd diary", "letterboxd", "diary.csv", LETTERBOXD_DIARY],
  ["Garmin CSV", "garmin", "Activities.csv", GARMIN_CSV],
  ["WHOOP sleeps", "whoop", "sleeps.csv", WHOOP_SLEEPS],
  ["Takeout activity", "google-takeout", "MyActivity.json", TAKEOUT_ACTIVITY],
  ["Strava", "strava", "activities.csv", STRAVA_CSV],
  ["Reddit saved posts", "reddit", "saved_posts.csv", REDDIT_SAVED_POSTS],
  ["Reddit communities", "reddit", "subscribed_subreddits.csv", REDDIT_SUBSCRIBED],
  ["GPX", "activity-files", "route.gpx", STRAVA_GPX],
  ["FIT", "activity-files", "ride.fit", syntheticFit()],
  ["Revolut", "bank-statements", "account-statement.csv", REVOLUT],
  ["Monzo", "bank-statements", "monzo.csv", MONZO],
  ["Starling", "bank-statements", "starling.csv", STARLING],
  ["OFX", "bank-statements", "statement.ofx", OFX],
].map(([label, adapterId, name, content]) => ({ label, adapterId, name, content }) as ExportSample);

/** The archive as each service sends it, and the entry to open when the adapter needs one. */
export const ARCHIVE_SAMPLES: readonly (ExportSample & { member?: string })[] = [
  {
    label: "Netflix personal information",
    adapterId: "netflix",
    member: "CONTENT_INTERACTION/NetflixViewingHistory.csv",
    files: {
      "Cover Sheet.pdf": "%PDF-1.7",
      "CONTENT_INTERACTION/NetflixViewingHistory.csv": NETFLIX_CSV,
      "PAYMENT_AND_BILLING/BillingHistory.csv": "Transaction Id,Country\n1,GB\n",
    },
  },
  {
    label: "Amazon orders",
    adapterId: "amazon-orders",
    member: "Your Orders/Order History.csv",
    files: {
      "Your Orders/Order History.csv": AMAZON_CSV,
      "Your Orders/Order History.pdf": "%PDF-",
    },
  },
  {
    label: "Uber",
    adapterId: "uber",
    member: "Uber Data/Rider/trips_data-0.csv",
    files: { "Uber Data/Rider/trips_data-0.csv": UBER_CSV, "Uber Data/README.txt": "Hello" },
  },
  {
    label: "Apple Health",
    adapterId: "apple-health",
    member: "apple_health_export/export.xml",
    files: {
      "apple_health_export/export.xml": APPLE_XML,
      "apple_health_export/export_cda.xml":
        '<?xml version="1.0"?>\n<ClinicalDocument></ClinicalDocument>',
    },
  },
  {
    label: "WhatsApp",
    adapterId: "whatsapp",
    member: "_chat.txt",
    files: { "_chat.txt": WHATSAPP_TXT },
  },
  {
    label: "Pocket",
    adapterId: "pocket",
    member: "pocket/part_000000.csv",
    files: { "pocket/part_000000.csv": POCKET_CSV },
  },
  {
    label: "Telegram",
    adapterId: "telegram",
    member: "ChatExport_2026-02-14/result.json",
    files: { "ChatExport_2026-02-14/result.json": TELEGRAM_CHAT_JSON },
  },
  {
    label: "ChatGPT",
    adapterId: "chatgpt",
    files: {
      "conversations.json": CHATGPT_JSON,
      "user.json": '{"id":"synthetic"}',
      "chat.html": "<html></html>",
    },
  },
  {
    label: "Spotify",
    adapterId: "spotify",
    files: {
      "Spotify Extended Streaming History/Streaming_History_Audio_2026_0.json":
        SPOTIFY_EXTENDED_JSON,
      "Spotify Extended Streaming History/ReadMeFirst_ExtendedStreamingHistory.pdf": "%PDF-",
    },
  },
  {
    label: "Letterboxd",
    adapterId: "letterboxd",
    files: {
      "diary.csv": LETTERBOXD_DIARY,
      "profile.csv": "Date Joined,Username\n2026-01-01,synthetic\n",
    },
  },
  {
    label: "WHOOP",
    adapterId: "whoop",
    files: { "sleeps.csv": WHOOP_SLEEPS },
  },
  {
    label: "Garmin",
    adapterId: "garmin",
    files: {
      "DI_CONNECT/DI-Connect-Fitness/synthetic_1_summarizedActivities.json": JSON.stringify([
        {
          summarizedActivitiesExport: [
            {
              activityId: 1,
              activityType: "running",
              name: "Morning run",
              beginTimestamp: Date.parse("2026-06-01T06:30:00Z"),
              duration: 1_985_000,
              distance: 543_000,
            },
          ],
        },
      ]),
    },
  },
  {
    label: "Google Takeout",
    adapterId: "google-takeout",
    files: {
      "Takeout/archive_browser.html": "<html></html>",
      "Takeout/My Activity/YouTube/MyActivity.json": TAKEOUT_ACTIVITY,
      "Takeout/Contacts/All Contacts/All Contacts.vcf": TAKEOUT_VCF,
    },
  },
  {
    label: "Strava",
    adapterId: "strava",
    files: {
      "activities.csv": STRAVA_CSV,
      "profile.csv": "Athlete ID\n1\n",
      "activities/9003.gpx": STRAVA_GPX,
    },
  },
  {
    label: "Reddit",
    adapterId: "reddit",
    files: {
      "saved_posts.csv": REDDIT_SAVED_POSTS,
      "saved_comments.csv": REDDIT_SAVED_COMMENTS,
      "subscribed_subreddits.csv": REDDIT_SUBSCRIBED,
      "ip_logs.csv": "date,ip\n2026-01-01,192.0.2.1\n",
    },
  },
  {
    label: "routes",
    adapterId: "activity-files",
    files: { "one.gpx": STRAVA_GPX, "two.fit": syntheticFit() },
  },
].map(({ files, ...sample }) => ({
  ...sample,
  name: "download.zip",
  content: zipOf(files as Record<string, string | Uint8Array>),
}));
