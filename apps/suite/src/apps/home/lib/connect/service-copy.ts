// AUTHORED-BY Claude Opus 5.6
/**
 * What each service's card says it adds, in plain words. The packages' own descriptions name
 * formats, layouts and limits for the developers who host them; these are for the person
 * choosing a service.
 */
const SUMMARIES: Readonly<Record<string, string>> = {
  spotify: "Everything you have played, from your listening history.",
  github: "Your developer profile and your projects.",
  strava: "Your runs, swims, workouts and rides.",
  reddit: "The posts and comments you saved, and the communities you joined.",
  discord: "Your profile and the servers you belong to.",
  twitch: "The channels you follow.",
  notion: "The titles and links of your pages and databases.",
  dropbox: "The names, folders and dates of your files. Never what is in them.",
  whoop: "Recovery, sleep, daily energy and workouts.",
  "google-calendar": "Your events and appointments.",
  "google-contacts": "Your contacts, with their phone, email and address.",
  "google-drive": "Your files and documents.",
  "google-photos": "The names, sizes and dates of your photos.",
  gmail: "Your email and labels, with orders and bookings picked out.",
  youtube: "Your liked videos and playlists.",
  "google-health": "Exercise, steps, sleep, heart rate and weight.",
  garmin: "Activities, daily health summaries and sleep.",
  instagram: "Your posts, photos and videos.",
  facebook: "Your posts and the groups you belong to.",
  tiktok: "Your videos and posts.",
  linkedin: "Your jobs and the organisations you worked for.",
  "x-twitter": "Your posts.",
  slack: "Your workspace and its channels.",
  pinterest: "Your pins and boards.",
  vesync: "Air quality readings from your air purifiers.",
  "activity-files": "Workouts and routes from GPX, TCX or FIT files.",
  netflix: "Every film and episode you have watched, with the date.",
  "amazon-orders": "Your order history, as receipts.",
  uber: "Your trips and what they cost.",
  "apple-health": "Your workouts.",
  whatsapp: "The messages of a chat you export.",
  goodreads: "The books on your shelves, with your ratings and reviews.",
  steam: "Your games and how long you have played them.",
  chatgpt: "Your conversations, one document each.",
  "bank-statements": "Your transactions, from a statement you download from your bank.",
  "google-takeout": "Mail, calendar, contacts, files, places, fitness and activity from Google.",
  letterboxd: "Your film diary, ratings, reviews and watchlist.",
  pocket: "The links you saved, with their tags.",
  storygraph:
    "The books you have read, with your ratings and reviews. Open Library files work too.",
  telegram: "The messages of chats you export.",
};
export const summaryFor = (id: string): string | undefined =>
  Object.hasOwn(SUMMARIES, id) ? SUMMARIES[id] : undefined;
