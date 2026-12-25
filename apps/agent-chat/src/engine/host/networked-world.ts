// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-flag)
import { minorUnitDigits, money, toMajor } from "@jeswr/agent-consent";
import { digestOf, type SigningKey } from "@jeswr/agent-reference/host";
import {
  accountIri,
  addressFromKey,
  addressSchema,
  BASE_SEPOLIA_USDC,
  boundedFetch,
  type HttpExchange,
  header,
  type PaymentAgreementNode,
  type PaymentFacts,
  paymentDigest,
  publishProtocolKey,
  readBoundedJson,
  realHeaders,
  SettledWithoutReceiptError,
  SettlementError,
  ShopHttpTransport,
  shopReceiptIdentity,
  storedShopConfirmationDepth,
  transportUrl,
  verifyBaseSepoliaRpc,
  X402_HEADERS,
  X402Suite,
  x402HttpInvoiceId,
} from "@jeswr/agent-reference/settlement/x402/browser-payer";
import { type TestRealTransaction, testRealTransaction } from "../storage.js";
import { IndexedDbShopOrderStore } from "./real-payment-storage.js";
import { testWallet } from "./real-wallet.js";
import type { ProductQuery, PurchaseProgress } from "./tools.js";

export const TEST_SHOP = "urn:errand:payment-provider";
export const HARD_CODED_TEST_PRODUCTS = {
  sticker: "Test sticker",
  postcard: "Test postcard",
} as const;

/**
 * Base Sepolia USDC counts in its own atomic unit (6 decimals); it is not an ISO 4217 currency.
 * The test shop prices items in USD minor units and settles one USD for one USDC, so a price
 * in USD minor units becomes atomic USDC by this factor.
 */
const USDC_DECIMALS = 6;
const USDC_ATOMIC_PER_USD_MINOR = 10n ** BigInt(USDC_DECIMALS - minorUnitDigits("USD"));

interface TestShopProduct {
  readonly id: string;
  readonly name: string;
  readonly price: { readonly amount: string | number; readonly currency: string };
  readonly description: string;
}

const validId = /^[A-Za-z0-9_-][A-Za-z0-9_.:-]{0,127}$/;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readProduct(value: unknown, expectedId?: string) {
  const { id, name, price, description = "", currency: flatCurrency } = record(value);
  const { amount, currency } =
    typeof price === "string" ? { amount: price, currency: flatCurrency } : record(price);
  if (
    typeof id !== "string" ||
    !validId.test(id) ||
    (expectedId !== undefined && id !== expectedId) ||
    typeof name !== "string" ||
    !name.trim() ||
    typeof description !== "string" ||
    (typeof amount !== "string" && typeof amount !== "number") ||
    typeof currency !== "string"
  )
    throw new Error("Invalid test shop product.");
  try {
    const product: TestShopProduct = { id, name, price: { amount, currency }, description };
    const { minor } = money(amount, currency === "USDC" ? "USD" : currency);
    return { product, price: { minor, currency } };
  } catch {
    throw new Error("Invalid test shop product.");
  }
}

interface Quote {
  readonly nonce: string;
  readonly request: string;
  readonly exchange: HttpExchange;
  readonly productId: keyof typeof HARD_CODED_TEST_PRODUCTS;
  readonly amount: string;
  readonly minor: number;
  readonly maxTimeoutSeconds: number;
  readonly payTo: string;
  readonly identity: Awaited<ReturnType<typeof shopReceiptIdentity>>;
  readonly chatId?: string;
}

export interface PreparedShopPurchase extends Quote {
  readonly invoiceSeed: string;
  readonly reference: string;
  readonly account: string;
}

function prepare(quote: Quote): PreparedShopPurchase {
  const invoiceSeed = `urn:errand:x402:${digestOf(quote)}`;
  return {
    ...quote,
    invoiceSeed,
    reference: x402HttpInvoiceId(invoiceSeed, { method: "POST", url: quote.request }),
    account: accountIri(quote.payTo, BASE_SEPOLIA_USDC.network),
  };
}

export function paymentFailure(error: unknown): string {
  if (error instanceof SettledWithoutReceiptError)
    return `The test transfer ${error.txHash} has no verified shop receipt.`;
  if (error instanceof SettlementError) {
    if (error.protocolCode === "receipt-mismatch") return "The shop receipt did not verify.";
    if (error.reason === "pending") return "The test transfer is awaiting on-chain confirmation.";
    if (error.reason === "finalized-unused")
      return "The authorization expired unused on Base Sepolia.";
  }
  return "The test payment could not be verified.";
}

export function networkedWorld({
  origin,
  rpcUrl,
  pinnedPayTo,
  pinnedReceiptKid,
  minimumConfirmations = 1,
  transaction = testRealTransaction(),
  checkout,
  fetch: fetchShop = (input, init) => globalThis.fetch(input, init),
}: {
  origin?: string;
  rpcUrl?: string;
  pinnedPayTo?: string;
  pinnedReceiptKid?: string;
  minimumConfirmations?: number;
  fetch?: typeof fetch;
  transaction?: TestRealTransaction;
  checkout?: (purchase: PreparedShopPurchase) => Promise<PurchaseProgress>;
}) {
  const orders = new IndexedDbShopOrderStore(transaction);
  const wallet = rpcUrl ? testWallet(transaction, rpcUrl, fetchShop) : undefined;
  const matchesPins = (payTo: string, receiptKid: string) =>
    (!pinnedPayTo || pinnedPayTo.toLowerCase() === payTo.toLowerCase()) &&
    (!pinnedReceiptKid || pinnedReceiptKid === receiptKid);
  const http = (shopOrigin = origin, depth = minimumConfirmations) => {
    if (!shopOrigin || !rpcUrl) throw new Error("The test payment rail is not configured.");
    const url = transportUrl(shopOrigin);
    if (url.origin !== shopOrigin) throw new Error("The test shop origin is invalid.");
    return {
      origin: shopOrigin,
      rpcUrl,
      minimumConfirmations: depth,
      orders,
      fetch: fetchShop,
      rpcFetch: fetchShop,
    };
  };

  async function read(path: string): Promise<unknown> {
    if (!origin) throw new Error("The test shop is not configured.");
    try {
      return await boundedFetch(
        fetchShop,
        new Request(new URL(path, origin)),
        {},
        async (response, signal) => {
          if (!response.ok) throw new Error();
          return readBoundedJson(response, 65_536, signal);
        },
        10_000,
      );
    } catch {
      throw new Error("The test shop could not be read.");
    }
  }

  async function readSavedPurchase(reference: string) {
    const saved = await transaction("readonly", (store) =>
      store.get<Quote>(`x402:quote:${reference}`),
    );
    if (!saved) return;
    try {
      const purchase = prepare(saved);
      if (
        purchase.reference !== reference ||
        !Object.hasOwn(HARD_CODED_TEST_PRODUCTS, purchase.productId)
      )
        return;
      transportUrl(purchase.request);
      return purchase;
    } catch {
      // An unreadable saved quote cannot supply the original recovery configuration.
      return;
    }
  }

  async function readPurchase(reference: string) {
    const purchase = await readSavedPurchase(reference);
    if (purchase && new URL(purchase.request).origin === origin) return purchase;
  }

  async function suite(
    purchase: PreparedShopPurchase,
    payer: string,
    signer: SigningKey,
    now: () => Date,
    options: ReturnType<typeof http>,
    signing = false,
  ) {
    if (!wallet) throw new Error("The test wallet is unavailable.");
    const settlementKey = await wallet.open();
    const account = addressFromKey(settlementKey);
    if (signing) await verifyBaseSepoliaRpc({ rpcUrl: options.rpcUrl, fetch: options.rpcFetch });
    const keyStatement = signing
      ? await publishProtocolKey(signer, {
          type: "SettlementKey",
          party: payer,
          suite: "x402",
          algorithm: "secp256k1",
          publicKey: account,
          validFrom: now().toISOString(),
          validUntil: new Date(now().getTime() + 3_600_000).toISOString(),
        })
      : undefined;
    return new X402Suite({
      currency: "USD",
      http: options,
      settlementKey,
      keyStatement,
      payer: { party: payer, account, identity: signer },
      merchant: { party: TEST_SHOP, account: purchase.payTo, identity: purchase.identity },
      now: () => now().toISOString(),
      async admit(source, step) {
        // The host binds the 402 and identity to the AWP reference before it runs the
        // invoice and payment gates. X402Suite independently checks the signed receipt.
        if (
          source !== (step === "payment-request" || step === "payment-receipt" ? TEST_SHOP : payer)
        )
          throw new Error("Test payment source did not match.");
      },
    });
  }

  return {
    async searchProducts(query: string | ProductQuery) {
      const { items, products = items } = record(await read("/api/catalogue"));
      if (!Array.isArray(products)) throw new Error("Invalid test shop catalogue.");
      const { text = "", category, maxPrice } = typeof query === "string" ? { text: query } : query;
      const words = text.trim().toLowerCase().split(/\s+/);
      return products
        .map((item) => readProduct(item))
        .flatMap(({ product, price }) => {
          const { id, description } = product;
          const known = Object.hasOwn(HARD_CODED_TEST_PRODUCTS, id);
          if (rpcUrl && !known) return [];
          const name = rpcUrl
            ? HARD_CODED_TEST_PRODUCTS[id as keyof typeof HARD_CODED_TEST_PRODUCTS]
            : product.name;
          if (
            category ||
            !words.every((word) =>
              (rpcUrl ? name : `${name} ${description}`).toLowerCase().includes(word),
            ) ||
            (maxPrice &&
              ((maxPrice.currency !== price.currency &&
                !(rpcUrl && maxPrice.currency === "USD" && price.currency === "USDC")) ||
                price.minor > maxPrice.minor))
          )
            return [];
          return [
            {
              id,
              name,
              ...(rpcUrl ? {} : { description }),
              store: origin ?? "",
              price,
              variants: [],
            },
          ];
        });
    },
    async productPage(id: string) {
      if (!validId.test(id)) throw new Error("Invalid product identifier.");
      return readProduct(await read(`/api/products/${encodeURIComponent(id)}`), id).product;
    },
    async buyProduct(id: string, variant?: string, chatId?: string): Promise<PurchaseProgress> {
      if (!checkout || !origin || !rpcUrl)
        return { status: "blocked", reason: "The test payment rail is not configured." };
      if (!Object.hasOwn(HARD_CODED_TEST_PRODUCTS, id) || variant)
        return { status: "blocked", reason: "This test shop item is unavailable." };
      const productId = id as keyof typeof HARD_CODED_TEST_PRODUCTS;
      let purchase: PreparedShopPurchase;
      try {
        const { price } = readProduct(await read(`/api/products/${productId}`), productId);
        if (price.currency !== "USDC" || price.minor <= 0)
          return { status: "blocked", reason: "The test shop price is invalid." };
        const transport = new ShopHttpTransport(http());
        const request = transport.snapshot(
          new Request(new URL(`/api/orders/${productId}`, origin), { method: "POST" }),
        );
        const exchange = await transport.quote(request);
        let required: ReturnType<typeof realHeaders.parseRequired>;
        try {
          required = realHeaders.parseRequired(
            header(exchange.headers, X402_HEADERS.required) ?? "",
          );
        } catch {
          return {
            status: "blocked",
            reason: "The quote must use Base Sepolia USDC with the USDC/2 signing domain.",
          };
        }
        const [terms] = required.accepts;
        if (
          required.resource.url !== request.url ||
          BigInt(terms.amount) !== BigInt(price.minor) * USDC_ATOMIC_PER_USD_MINOR
        )
          return {
            status: "blocked",
            reason: "The quote does not match the test shop item price and route.",
          };
        const identityDoc = record(await read("/.well-known/errand-shop.json"));
        const payTo = addressSchema.parse(identityDoc.payTo);
        if (
          identityDoc.origin !== origin ||
          identityDoc.network !== BASE_SEPOLIA_USDC.network ||
          payTo.toLowerCase() !== terms.payTo.toLowerCase()
        )
          return {
            status: "blocked",
            reason: "The shop identity and quoted payment account do not match.",
          };
        const identity = await shopReceiptIdentity(identityDoc.publicJwk);
        if (!matchesPins(payTo, identity.kid))
          return {
            status: "blocked",
            reason: "The quote does not match the configured shop identity pins.",
          };
        const quote: Quote = {
          nonce: crypto.randomUUID(),
          request: request.url,
          exchange,
          productId,
          amount: toMajor(price.minor, "USD").toFixed(2),
          minor: price.minor,
          maxTimeoutSeconds: terms.maxTimeoutSeconds,
          payTo,
          identity,
          ...(chatId ? { chatId } : {}),
        };
        purchase = prepare(quote);
        await transaction("readwrite", (store) =>
          store.put(`x402:quote:${purchase.reference}`, quote),
        );
      } catch {
        return {
          status: "blocked",
          reason: "The test shop quote or identity could not be verified.",
        };
      }
      return checkout(purchase);
    },
    readPurchase,
    async signedPayments() {
      return (await orders.signedOrders()).map((order) => ({
        reference: order.facts.invoice,
        orderId: order.facts.id,
        binding: digestOf(order),
        minor: Number(
          BigInt(order.payload.payload.authorization.value) / USDC_ATOMIC_PER_USD_MINOR,
        ),
        agreement: order.facts.agreement,
      }));
    },
    walletView: () => wallet?.view(),
    /** Clear the test wallet and every saved order, quote and payment from this browser. */
    async discardSaved() {
      await transaction("readwrite", (store) => store.deleteAll("x402:"));
      wallet?.forget();
    },
    async authorize(
      purchase: PreparedShopPurchase,
      facts: PaymentFacts,
      agreement: PaymentAgreementNode,
      payer: string,
      signer: SigningKey,
      now: () => Date,
    ) {
      if (!matchesPins(purchase.payTo, purchase.identity.kid))
        throw new Error("The quote does not match the configured shop identity pins.");
      const adapter = await suite(purchase, payer, signer, now, http(), true);
      await adapter.admitRequest(
        purchase.exchange,
        {
          agreement,
          invoice: purchase.invoiceSeed,
          dueDate: facts.validUntil ?? "",
          account: purchase.account,
        },
        { party: TEST_SHOP },
        new Request(purchase.request, { method: "POST" }),
      );
      const objects = await adapter.order(
        { facts, digest: paymentDigest(facts) },
        { party: payer },
      );
      const signed = (await orders.get(facts.id))?.order;
      if (!signed) throw new Error("The signed test order could not be saved.");
      return {
        binding: digestOf(signed),
        validBefore: signed.payload.payload.authorization.validBefore,
        settle: () => adapter.settleResource(objects),
      };
    },
    async reconcile(
      { reference, orderId, binding }: { reference: string; orderId: string; binding: string },
      payer: string,
      signer: SigningKey,
      now: () => Date,
    ) {
      const record = await orders.get(orderId);
      if (record === undefined)
        return { state: "configuration-changed" as const, orderMissing: true };
      const purchase = await readSavedPurchase(reference);
      if (
        !record?.order ||
        !purchase ||
        record.order.facts.invoice !== reference ||
        record.order.resource !== purchase.request ||
        digestOf(record.order) !== binding
      )
        return { state: "configuration-changed" as const };
      const depth = storedShopConfirmationDepth(record.order.receiptPolicy, purchase.identity);
      if (depth === undefined) return { state: "configuration-changed" as const };
      const shopOrigin = transportUrl(purchase.request).origin;
      const options = http(shopOrigin, depth);
      const adapter = await suite(purchase, payer, signer, now, options);
      // The worker CSP permits receipt retries only at the currently configured shop.
      const state =
        shopOrigin === origin
          ? await adapter.recoverResourceReceipt(orderId)
          : await adapter.reconcileResource(orderId);
      const transport = new ShopHttpTransport(options);
      if (state.state === "settled-without-receipt") {
        if (!transport.expired(record.order, Math.floor(now().getTime() / 1000)))
          return { ...state, configurationChanged: shopOrigin !== origin };
        const confirmation = await transport
          .confirmExpiredTransfer(record.order, state.txHash)
          .catch(() => undefined);
        return { ...state, confirmation };
      }
      if (shopOrigin !== origin && !record.receipt && state.state !== "finalized-unused")
        return { state: "configuration-changed" as const };
      if (state.state !== "completed") return state;
      const receipt = (await orders.get(orderId))?.receipt;
      if (!receipt) return { state: "pending" as const };
      const statement = await transport.verifyReceipt(record.order, receipt.receiptJws, {
        agreement: record.reservation.agreement,
        identity: purchase.identity,
        now: () => receipt.statement.iat,
      });
      if (statement.txHash !== state.txHash) return { state: "pending" as const };
      await transport.confirmReceipt(record.order, statement);
      return { ...state, purchase, receiptJws: receipt.receiptJws };
    },
  };
}
