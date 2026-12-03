// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { z } from "zod";
import { addressSchema, authorizationSchema, bytes32Schema, signatureSchema } from "../eip3009.js";
import { type FetchFn, fetchJson, transportUrl, x402Transport } from "./network-io.js";
import { BASE_SEPOLIA_USDC } from "./real-objects.js";

const SIGNING_CLOCK_SKEW_SECONDS = 120n;
const topicOf = (event: string) => `0x${bytesToHex(keccak_256(new TextEncoder().encode(event)))}`;
const transferTopic = topicOf("Transfer(address,address,uint256)");
const authorizationUsedTopic = topicOf("AuthorizationUsed(address,bytes32)");
const authorizationStateSelector = topicOf("authorizationState(address,bytes32)").slice(0, 10);
const transferSelector = topicOf(
  "transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,uint8,bytes32,bytes32)",
).slice(0, 10);
const transferBytesSelector = topicOf(
  "transferWithAuthorization(address,address,uint256,uint256,uint256,bytes32,bytes)",
).slice(0, 10);
const addressTopic = (address: string) => `0x${address.slice(2).toLowerCase().padStart(64, "0")}`;
const quantity = z.string().regex(/^0x(?:0|[1-9a-fA-F][0-9a-fA-F]{0,63})$/);
const rpcSuccess = z.strictObject({ jsonrpc: z.literal("2.0"), id: z.number(), result: z.json() });
const logSchema = z.object({
  address: addressSchema,
  topics: z.array(bytes32Schema).max(4),
  data: z.string().regex(/^0x(?:[0-9a-fA-F]{2})*$/),
  removed: z.boolean().optional(),
});
const receiptSchema = z.object({
  transactionHash: bytes32Schema,
  blockHash: bytes32Schema,
  blockNumber: quantity,
  status: z.enum(["0x0", "0x1"]),
  logs: z.array(logSchema),
});
const transactionSchema = z.object({
  hash: bytes32Schema,
  to: addressSchema.nullable(),
  blockHash: bytes32Schema.nullable(),
  blockNumber: quantity.nullable(),
  input: z.string().regex(/^0x(?:[0-9a-fA-F]{2})*$/),
});
const blockSchema = z.object({ number: quantity, hash: bytes32Schema, timestamp: quantity });
const authorizationLogSchema = logSchema.extend({ transactionHash: bytes32Schema });
const expectedSchema = z.object({
  network: z.literal(BASE_SEPOLIA_USDC.network),
  asset: addressSchema.refine(
    (value) => value.toLowerCase() === BASE_SEPOLIA_USDC.asset.toLowerCase(),
  ),
  authorization: authorizationSchema,
  signature: signatureSchema,
});
export type ExpectedTransfer = z.infer<typeof expectedSchema>;

export interface TransferConfirmation {
  blockHash: string;
  blockNumber: bigint;
  confirmations: bigint;
  head: { blockNumber: bigint; blockHash: string };
}

export const CONFIRMATION_DEPTHS = Object.freeze([1, 3, 6, 12, 32] as const);
export function validConfirmationDepth(value: number): boolean {
  return CONFIRMATION_DEPTHS.some((depth) => depth === value);
}

export class OnchainEvidenceError extends Error {
  constructor(readonly reason: "pending" | "receipt-mismatch" | "source-not-authoritative") {
    super(reason);
  }
}

interface RpcOptions {
  rpcUrl: string;
  fetch?: FetchFn;
}

async function baseSepoliaRpc({ rpcUrl, fetch: rpcTransport }: RpcOptions) {
  let url: URL;
  try {
    url = transportUrl(rpcUrl);
    if (url.protocol !== "https:") throw new Error();
  } catch {
    throw new OnchainEvidenceError("source-not-authoritative");
  }
  const issueRequest = rpcTransport ?? x402Transport(url, 10_000, 262_144);
  let nextId = 0;
  async function rpc(method: string, params: unknown[] = []) {
    const id = ++nextId;
    const { response, value } = await fetchJson(
      issueRequest,
      url.href,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      },
      10_000,
      262_144,
    );
    const parsed = rpcSuccess.parse(value);
    if (!response.ok || parsed.id !== id) throw new Error();
    return parsed.result;
  }
  const chain = BigInt(quantity.parse(await rpc("eth_chainId")));
  if (chain !== BigInt(BASE_SEPOLIA_USDC.chainId))
    throw new OnchainEvidenceError("source-not-authoritative");
  return rpc;
}
type ChainRpc = Awaited<ReturnType<typeof baseSepoliaRpc>>;
/** Fail before signing if the configured RPC does not identify itself as Base Sepolia. */
export async function verifyBaseSepoliaRpc(options: RpcOptions): Promise<void> {
  await baseSepoliaRpc(options);
}

/** Read the configured Base Sepolia token, returning its atomic USDC units. */
export async function readTestnetUsdcBalance(options: RpcOptions, account: string) {
  const rpc = await baseSepoliaRpc(options);
  const data = `0x70a08231${addressTopic(addressSchema.parse(account)).slice(2)}`;
  const balance = bytes32Schema.parse(
    await rpc("eth_call", [{ to: BASE_SEPOLIA_USDC.asset, data }, "latest"]),
  );
  return BigInt(balance).toString();
}

const hexQuantity = (value: bigint) => `0x${value.toString(16)}`;

async function blockAt(rpc: ChainRpc, height: bigint | "latest" | "finalized") {
  const block = blockSchema.parse(
    await rpc("eth_getBlockByNumber", [
      typeof height === "bigint" ? hexQuantity(height) : height,
      false,
    ]),
  );
  if (typeof height === "bigint" && BigInt(block.number) !== height) throw new Error();
  return block;
}

const word = (value: string | number) => BigInt(value).toString(16).padStart(64, "0");

function matchesCall(input: string, order: ExpectedTransfer): boolean {
  const selector = input.slice(0, 10);
  const words = input.slice(10).match(/.{1,64}/g) ?? [];
  const [
    from,
    to,
    amount,
    validAfter,
    validBefore,
    nonce,
    offsetOrV,
    rOrLength,
    sOrData,
    tail,
    last,
  ] = words;
  const auth = order.authorization;
  if (
    from !== addressTopic(auth.from).slice(2) ||
    to !== addressTopic(auth.to).slice(2) ||
    amount !== word(auth.value) ||
    validAfter !== word(auth.validAfter) ||
    validBefore !== word(auth.validBefore) ||
    nonce !== auth.nonce.slice(2).toLowerCase()
  )
    return false;
  const signature = order.signature.slice(2).toLowerCase();
  if (selector === transferSelector)
    return (
      words.length === 9 &&
      offsetOrV === word(`0x${signature.slice(128)}`) &&
      rOrLength === signature.slice(0, 64) &&
      sOrData === signature.slice(64, 128)
    );
  // The bytes overload uses a seven-word head and a 65-byte, zero-padded tail.
  return (
    selector === transferBytesSelector &&
    words.length === 11 &&
    offsetOrV === word(224) &&
    rOrLength === word(65) &&
    sOrData === signature.slice(0, 64) &&
    tail === signature.slice(64, 128) &&
    last === signature.slice(128).padEnd(64, "0")
  );
}

async function observeChain(rpc: ChainRpc, blockNumber: bigint) {
  const latest = await blockAt(rpc, "latest");
  const head = { blockNumber: BigInt(latest.number), blockHash: latest.hash.toLowerCase() };
  const canonical = blockNumber <= head.blockNumber ? await blockAt(rpc, blockNumber) : undefined;
  // Ensure the observed head still anchors the height lookup. An advancing tip is fine.
  if ((await blockAt(rpc, head.blockNumber)).hash.toLowerCase() !== head.blockHash)
    throw new OnchainEvidenceError("pending");
  return { head, canonical, headTimestamp: BigInt(latest.timestamp) };
}

async function confirm(
  rpc: ChainRpc,
  tx: string,
  order: ExpectedTransfer,
  minimumConfirmations: number,
  requireExpired = false,
): Promise<TransferConfirmation> {
  const receipt = receiptSchema.parse(await rpc("eth_getTransactionReceipt", [tx]));
  if (receipt.transactionHash.toLowerCase() !== tx)
    throw new OnchainEvidenceError("receipt-mismatch");

  const blockNumber = BigInt(receipt.blockNumber);
  const blockHash = receipt.blockHash.toLowerCase();
  const { head, canonical, headTimestamp } = await observeChain(rpc, blockNumber);
  if (blockHash !== canonical?.hash.toLowerCase()) throw new OnchainEvidenceError("pending");
  if (receipt.status !== "0x1") throw new OnchainEvidenceError("receipt-mismatch");
  const includedAt = BigInt(canonical.timestamp);
  const { validAfter, validBefore } = order.authorization;
  if (requireExpired && headTimestamp < BigInt(validBefore))
    throw new OnchainEvidenceError("pending");
  if (includedAt <= BigInt(validAfter) || includedAt >= BigInt(validBefore))
    throw new OnchainEvidenceError("receipt-mismatch");

  const transaction = transactionSchema.parse(await rpc("eth_getTransactionByHash", [tx]));
  if (transaction.hash.toLowerCase() !== tx) throw new OnchainEvidenceError("receipt-mismatch");
  if (
    transaction.blockHash?.toLowerCase() !== blockHash ||
    transaction.blockNumber === null ||
    BigInt(transaction.blockNumber) !== blockNumber
  )
    throw new OnchainEvidenceError("pending");
  const asset = order.asset.toLowerCase();
  if (
    transaction.to?.toLowerCase() !== asset ||
    !matchesCall(transaction.input.toLowerCase(), order)
  )
    throw new OnchainEvidenceError("receipt-mismatch");

  const { from, to, nonce, value } = order.authorization;
  const used = [authorizationUsedTopic, addressTopic(from), nonce.toLowerCase()].join();
  const transferred = [transferTopic, addressTopic(from), addressTopic(to)].join();
  const matches = receipt.logs.filter((log, i) => {
    const next = receipt.logs[i + 1];
    return (
      !log.removed &&
      log.address.toLowerCase() === asset &&
      log.data === "0x" &&
      log.topics.map((topic) => topic.toLowerCase()).join() === used &&
      next &&
      !next.removed &&
      next.address.toLowerCase() === asset &&
      next.data.toLowerCase() === `0x${word(value)}` &&
      next.topics.map((topic) => topic.toLowerCase()).join() === transferred
    );
  });
  if (matches.length !== 1) throw new OnchainEvidenceError("receipt-mismatch");
  const confirmations = head.blockNumber - blockNumber + 1n;
  if (confirmations < BigInt(minimumConfirmations)) throw new OnchainEvidenceError("pending");
  return { blockHash, blockNumber, confirmations, head };
}

/** Verify the direct USDC call, its events and canonical Base Sepolia depth. */
export async function confirmTransferOnChain({
  txHash,
  expected,
  minimumConfirmations,
  requireExpired,
  ...options
}: RpcOptions & {
  txHash: string;
  expected: ExpectedTransfer;
  minimumConfirmations: number;
  requireExpired?: boolean;
}): Promise<TransferConfirmation> {
  if (!validConfirmationDepth(minimumConfirmations)) throw new Error("Invalid confirmation depth");
  try {
    const tx = bytes32Schema.parse(txHash).toLowerCase();
    const order = expectedSchema.parse(expected);
    return await confirm(
      await baseSepoliaRpc(options),
      tx,
      order,
      minimumConfirmations,
      requireExpired,
    );
  } catch (error) {
    if (error instanceof OnchainEvidenceError) throw error;
    throw new OnchainEvidenceError("pending");
  }
}

export async function checkRecordedBlock(
  options: RpcOptions,
  { blockHash, blockNumber }: TransferConfirmation,
  minimumConfirmations: number,
): Promise<"canonical" | "reorged" | "pending"> {
  try {
    const { head, canonical } = await observeChain(await baseSepoliaRpc(options), blockNumber);
    if (!canonical) return "pending";
    if (canonical.hash.toLowerCase() !== blockHash.toLowerCase()) return "reorged";
    return head.blockNumber - blockNumber + 1n < BigInt(minimumConfirmations)
      ? "pending"
      : "canonical";
  } catch {
    return "pending";
  }
}

/** Find the first block at or after a timestamp. The tip plus one represents a future block. */
async function firstBlockAtOrAfter(rpc: ChainRpc, timestamp: bigint, tip: bigint) {
  let first = 0n;
  let last = tip + 1n;
  while (first < last) {
    const middle = (first + last) / 2n;
    if (BigInt((await blockAt(rpc, middle)).timestamp) >= timestamp) last = middle;
    else first = middle + 1n;
  }
  return first;
}

export type TransferReconciliation =
  | { state: "unused" | "pending" }
  | { state: "finalized-unused"; finalizedBlock: FinalizedUnusedBlock }
  | { state: "settled"; txHash: string };

export interface FinalizedUnusedBlock {
  blockHash: string;
  blockNumber: bigint;
  timestamp: bigint;
}

async function finalizedUnused(
  rpc: ChainRpc,
  call: { to: string; data: string },
  validBefore: bigint,
): Promise<FinalizedUnusedBlock | undefined> {
  try {
    const finalized = await blockAt(rpc, "finalized");
    const timestamp = BigInt(finalized.timestamp);
    if (timestamp < validBefore) return undefined;
    const blockNumber = BigInt(finalized.number);
    const blockHash = finalized.hash.toLowerCase();
    const state = bytes32Schema.parse(
      await rpc("eth_call", [call, { blockHash, requireCanonical: true }]),
    );
    if (BigInt(state) !== 0n) return undefined;
    const canonical = await blockAt(rpc, blockNumber);
    if (canonical.hash.toLowerCase() !== blockHash || BigInt(canonical.timestamp) !== timestamp)
      return undefined;
    return { blockNumber, blockHash, timestamp };
  } catch {
    // An unavailable finalized view cannot authorize another settlement.
    return undefined;
  }
}

/** A failed lookup is indeterminate. Only an explicit unused state permits an unexpired retry. */
export async function reconcileTransferOnChain({
  expected,
  checkFinality = false,
  signedAt,
  ...options
}: RpcOptions & {
  expected: ExpectedTransfer;
  checkFinality?: boolean;
  signedAt?: number;
}): Promise<TransferReconciliation> {
  try {
    const order = expectedSchema.parse(expected);
    const startTime = BigInt(order.authorization.validAfter);
    const endTime = BigInt(order.authorization.validBefore);
    if (startTime >= endTime) throw new Error();
    const rpc = await baseSepoliaRpc(options);
    const payer = addressTopic(order.authorization.from);
    const nonce = order.authorization.nonce.toLowerCase();
    const call = {
      to: BASE_SEPOLIA_USDC.asset,
      data: authorizationStateSelector + payer.slice(2) + nonce.slice(2),
    };
    if (checkFinality) {
      const finalizedBlock = await finalizedUnused(rpc, call, endTime);
      if (finalizedBlock) return { state: "finalized-unused", finalizedBlock };
    }
    const state = bytes32Schema.parse(await rpc("eth_call", [call, "latest"]));
    if (BigInt(state) === 0n) return { state: "unused" };
    if (BigInt(state) !== 1n) throw new Error();

    // Search only the signed validity window. Limit each log query for RPC providers with
    // block-range caps, including when the missing receipt is discovered after expiry.
    const tip = await blockAt(rpc, "latest");
    const head = BigInt(tip.number);
    const earliestValid = startTime + 1n;
    const earliestSigned =
      signedAt === undefined ? earliestValid : BigInt(signedAt) - SIGNING_CLOCK_SKEW_SECONDS;
    const searchStart = earliestSigned > earliestValid ? earliestSigned : earliestValid;
    if (searchStart >= endTime) throw new Error();
    const first = await firstBlockAtOrAfter(rpc, searchStart, head);
    const end =
      endTime > BigInt(tip.timestamp) ? head + 1n : await firstBlockAtOrAfter(rpc, endTime, head);
    const topics = [authorizationUsedTopic, payer, nonce];
    for (let lower = first; lower < end; lower += 1000n) {
      const upper = lower + 1000n < end ? lower + 1000n : end;
      const logs = z.array(authorizationLogSchema).parse(
        await rpc("eth_getLogs", [
          {
            address: BASE_SEPOLIA_USDC.asset,
            topics,
            fromBlock: hexQuantity(lower),
            toBlock: hexQuantity(upper - 1n),
          },
        ]),
      );
      if (logs.length === 0) continue;
      const [log] = logs;
      if (
        logs.length !== 1 ||
        !log ||
        log.removed ||
        log.address.toLowerCase() !== BASE_SEPOLIA_USDC.asset.toLowerCase() ||
        log.data !== "0x" ||
        log.topics.map((topic) => topic.toLowerCase()).join() !== topics.join()
      )
        throw new Error();
      const txHash = log.transactionHash.toLowerCase();
      // The state bit can also represent a cancellation. A matching canonical transfer is required.
      await confirm(rpc, txHash, order, 1);
      return { state: "settled", txHash };
    }
    throw new Error();
  } catch {
    return { state: "pending" };
  }
}
