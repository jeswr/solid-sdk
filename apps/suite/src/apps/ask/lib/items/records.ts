// AUTHORED-BY Claude Opus 5.6
/** Money, Wallet, Photos, Media, Music, and anything else that says what it is called. */
import type { PodItem } from "@jeswr/pod-ask";
import { parseMediaLog } from "@jeswr/solid-media-log";
import {
  type Account,
  addAmounts,
  type Category,
  MoneyDocument,
  type Transaction,
} from "@jeswr/solid-money";
import { parseAlbum, parsePhotos } from "@jeswr/solid-photos";
import { type ItemKind, walletItem } from "@jeswr/solid-wallet";
import { NS } from "@jeswr/suite-vocab";
import { LiteralAs, OptionalFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { formatMoney } from "@/apps/money/lib/budget";
import { currentBalanceOf } from "@/apps/money/lib/data/accounts";
import { portionsOf } from "@/apps/money/lib/data/splits";
import { readBudget } from "@/apps/money/lib/model/budget";
import { encodeRef } from "@/lib/refs";
import type { ItemReader } from "./plans";
import {
  dayOf,
  documentOf,
  driveHref,
  fact,
  isoOf,
  item,
  type PodSource,
  typedSubjects,
} from "./source";

const pounds = (amount: string | number, currency: string) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(Number(amount));

const writtenDay = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });
/** What a payment is in each category, each category once. One that isn't split is one portion. */
function portionsByCategory(payment: Transaction) {
  const sums = new Map<string | undefined, string>();
  for (const { category, amount } of portionsOf(payment))
    sums.set(category, addAmounts(sums.get(category) ?? "0", amount));
  return [...sums];
}
/** Accounts, categories, payments and budgets are in separate files, so they are read as one. */
export function money(source: PodSource): PodItem[] {
  const categories = new Map<string, Category>();
  const accounts = new Map<string, Account & { modified: string | undefined }>();
  const transactions: Transaction[] = [];
  const documents = source
    .kept(["money"])
    .flatMap(({ url, dataset, modified }) =>
      dataset && [...typedSubjects(dataset).values()].some((types) => finance(types))
        ? [{ url, modified, money: new MoneyDocument(dataset) }]
        : [],
    );
  const attempt = <T>(work: () => T[]): T[] => {
    try {
      return work();
    } catch {
      return [];
    }
  };
  for (const { money, modified } of documents) {
    for (const category of attempt(() => money.categories())) categories.set(category.id, category);
    for (const account of attempt(() => money.accounts()))
      accounts.set(account.id, { ...account, modified });
    transactions.push(...money.listTransactions().items);
  }
  const labelOf = (id: string | undefined) => (id ? categories.get(id)?.label : undefined);
  const payments = transactions.flatMap((payment) => {
    const { debitAccount, creditAccount, account, currency } = payment;
    const transfer =
      debitAccount !== undefined &&
      creditAccount !== undefined &&
      accounts.has(debitAccount) &&
      accounts.has(creditAccount);
    // A question is about one category, so each category of a split payment has an item, whose
    // title says how much of the payment it is.
    const portions = portionsByCategory(payment);
    const size = (amount: string) => pounds(amount.replace("-", ""), currency);
    return portions.map(([category, amount], index) =>
      item({
        url: index ? `${payment.id}~${index}` : payment.id,
        kind: "transaction",
        app: "money",
        href: `/money/a/${encodeRef(account)}`,
        title:
          portions.length > 1
            ? `${payment.description} (${size(amount)} of ${size(payment.amount)})`
            : payment.description,
        date: payment.postingTime,
        amount: { value: Number(amount), currency },
        group: transfer ? "Transfers" : labelOf(category),
        facts: [
          ...fact("account", accounts.get(account)?.label),
          ...fact("part of", labelOf(category && categories.get(category)?.parent)),
        ],
      }),
    );
  });
  const today = source.now.toISOString().slice(0, 10);
  const balances = documents.flatMap(({ money }) =>
    attempt(() => money.balances()).flatMap((balance) => {
      const account = accounts.get(balance.account);
      if (!account) return [];
      const [now] = attempt(() => [
        currentBalanceOf(balance.account, balance, transactions, today).currentBalance,
      ]);
      if (now === undefined) return [];
      const { closed, closedOn } = account;
      const sum = pounds(now, balance.currency);
      return [
        item({
          url: balance.account,
          kind: "other",
          app: "money",
          href: `/money/a/${encodeRef(balance.account)}`,
          title: account.label,
          text: closed
            ? `${closedOn ? `Closed on ${writtenDay.format(new Date(closedOn))}` : "This account is closed"}. The last balance was ${sum}.`
            : `The balance is ${sum}.`,
          // Under a name of its own, a last balance is in no answer about what there is now.
          facts: [
            ...fact("type", "account"),
            ...(closed ? fact("closed", closedOn ?? "yes", closedOn ? "date" : undefined) : []),
            ...fact(closed ? "last balance" : "balance", sum),
          ],
          modified: account.modified,
        }),
      ];
    }),
  );
  const month = today.slice(0, 7);
  const budgets = documents.flatMap(({ url, money, modified }) =>
    (url.endsWith(`/${month}.ttl`) ? attempt(() => readBudget(money, url, month)) : []).flatMap(
      ({ categoryId, amount }) => {
        const label = labelOf(categoryId);
        if (!label) return [];
        const spent =
          0 -
          Number(
            transactions
              .filter(
                (payment) =>
                  payment.currency === amount.currency && payment.postingTime.startsWith(month),
              )
              .flatMap(portionsOf)
              .filter((portion) => portion.category === categoryId)
              .reduce((sum, portion) => addAmounts(sum, portion.amount), "0"),
          );
        const planned = Number(formatMoney(amount));
        const left = planned - spent;
        return [
          item({
            url: `${url}#${encodeURIComponent(categoryId)}`,
            kind: "other",
            app: "money",
            href: "/money/budget",
            title: `${label} budget`,
            text: `This month you planned ${pounds(planned, amount.currency)} for ${label.toLowerCase()} and have spent ${pounds(spent, amount.currency)}. ${
              left < 0
                ? `That is ${pounds(-left, amount.currency)} over.`
                : `${pounds(left, amount.currency)} is left.`
            }`,
            facts: [
              ...fact("type", "budget"),
              ...fact("budget", pounds(planned, amount.currency)),
              ...fact("left", pounds(left, amount.currency)),
            ],
            modified,
          }),
        ];
      },
    ),
  );
  return [...payments, ...balances, ...budgets];
}
const finance = (types: ReadonlySet<string>) =>
  [...types].some((type) => type.startsWith(NS.FINANCE));

const WALLET_KINDS: Partial<Record<ItemKind, string>> = {
  "identity-card": "identity card",
  "driving-licence": "driving licence",
  "residence-permit": "residence permit",
  "verifiable-credential": "certificate",
  other: "",
};
export const walletCard: ItemReader = ({ url, dataset }) => {
  const card = walletItem.parse(url, dataset);
  if (!card) return [];
  return [
    item({
      url: `${url}#it`,
      kind: "other",
      app: "wallet",
      href: "/wallet",
      title: card.name,
      text: card.notes,
      facts: [
        ...fact("type", WALLET_KINDS[card.kind] ?? card.kind),
        ...fact("expires", dayOf(card.expires), "date"),
        ...fact("valid from", dayOf(card.validFrom), "date"),
        ...fact("number", card.identifier, "reference"),
        ...fact("issued by", card.issuerName),
        ...fact("holder", card.holderName),
      ],
      modified: isoOf(card.modified),
    }),
  ];
};

export const album: ItemReader = ({ url, dataset, modified }) => {
  const album = parseAlbum(url, dataset);
  if (!album) return [];
  return [
    item({
      url: `${url}#it`,
      kind: "media",
      app: "photos",
      href: `/photos/a/${encodeRef(url)}`,
      title: album.name,
      text: album.description,
      date: album.dateCreated,
      facts: [...fact("type", "album"), ...fact("photos", album.members.length)],
      modified,
    }),
  ];
};
export const photos: ItemReader = ({ url, dataset, modified }) =>
  parsePhotos(url, dataset, { tolerant: true }).map(({ subject, photo }) =>
    item({
      url: subject,
      kind: "media",
      app: "photos",
      href: `/photos/p/${encodeRef(url)}`,
      title: photo.name,
      text: photo.description,
      date: photo.exif.dateTimeOriginal ?? photo.created,
      facts: [...fact("type", photo.kind ?? "photo"), ...fact("tags", photo.keywords.join(", "))],
      modified,
    }),
  );

const STATUS = {
  want: "want to start",
  "in-progress": "in progress",
  finished: "finished",
  abandoned: "stopped",
} as const;
export const mediaLog: ItemReader = ({ url, dataset, modified }) => {
  const entry = parseMediaLog(url, dataset);
  if (!entry) return [];
  return [
    item({
      url: `${url}#it`,
      kind: "media",
      app: "media",
      href: "/media",
      title: entry.title,
      text: entry.review,
      date: entry.finished ?? entry.started,
      facts: [
        ...fact("type", entry.kind),
        ...fact("status", STATUS[entry.status]),
        ...fact("by", entry.creator),
        ...fact("rating", entry.rating && `${entry.rating} out of 5`),
        ...fact("year", entry.year),
      ],
      modified,
    }),
  ];
};

class Named extends TermWrapper {
  #text(...predicates: string[]): string | undefined {
    for (const predicate of predicates) {
      const value = OptionalFrom.subjectPredicate(this, predicate, LiteralAs.string);
      if (value?.trim()) return value;
    }
    return undefined;
  }
  get name() {
    return this.#text(
      `${NS.DCT}title`,
      `${NS.SCHEMA}name`,
      "http://schema.org/name",
      `${NS.RDFS}label`,
      `${NS.FOAF}name`,
      `${NS.AS}name`,
    );
  }
  get description() {
    return this.#text(
      `${NS.DCT}description`,
      `${NS.SCHEMA}description`,
      "http://schema.org/description",
      `${NS.RDFS}comment`,
    );
  }
  get artist() {
    return this.#text(`${NS.SCHEMA}byArtist`, "http://schema.org/byArtist");
  }
}
const OWN_PAGES = new Set(["health", "music", "forms", "publish", "whiteboard", "insights"]);
/** A thing no app above knows: found by its name, and opened where its folder says. */
export const named: ItemReader = ({ url, dataset, modified }, source) => {
  const path = source.path(url);
  // The owner's profile, and the column descriptions that Sheets keeps beside each table.
  if (url === documentOf(source.owner.webId) || /^sheets\//.test(path)) return [];
  const folder = path.split("/", 1).join();
  return [...typedSubjects(dataset)].flatMap(([subject, types]) => {
    const thing = new Named(subject, dataset, DataFactory);
    const { name } = thing;
    const music =
      [...types].some((type) => type === `${NS.SCHEMA}MusicRecording`) &&
      /^(?:music|integrations)$/.test(folder);
    if (!name || !subject.startsWith(url)) return [];
    const app = music ? "music" : OWN_PAGES.has(folder) ? folder : "drive";
    return [
      item({
        url: subject,
        kind: music ? "media" : "other",
        app,
        href: app === "drive" ? driveHref(url) : `/${app}`,
        title: name,
        text: thing.description,
        facts: [...fact("type", music ? "song" : ""), ...fact("by", thing.artist)],
        modified,
      }),
    ];
  });
};
