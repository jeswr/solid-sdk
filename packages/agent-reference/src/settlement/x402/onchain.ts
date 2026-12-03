// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { z } from "zod";
import { addressSchema, bytes32Schema, uint256Schema } from "../eip3009.js";
import { type FetchFn, fetchJson, transportUrl, x402Transport } from "./network-io.js";
import { BASE_SEPOLIA_USDC } from "./real-objects.js";

const topicOf = (event: string) => `0x${bytesToHex(keccak_256(new TextEncoder().encode(event)))}`;
const transferTopic = topicOf("Transfer(address,address,uint256)");
const authorizationUsedTopic = topicOf("AuthorizationUsed(address,bytes32)");
const authorizationStateSelector = topicOf("authorizationState(address,bytes32)").slice(0, 10);
const addressTopic = (address: string) => `0x${address.slice(2).toLowerCase().padStart(64, "0")}`;
const quantity = z.string().regex(/^0x(?:0|[1-9a-fA-F][0-9a-fA-F]{0,63})$/);
const rpcSuccess = z.strictObject({ jsonrpc: z.literal("2.0"), id: z.number(), result: z.json() });
const logSchema = z.object({
  address: addressSchema,
  topics: z.array(bytes32Schema).max(4),
  data: z.string().regex(/^0x(?:[0-9a-fA-F]{2})*$/),
  removed: z.literal(false).optional(),
});
const receiptSchema = z.object({
  transactionHash: bytes32Schema,
  blockHash: bytes32Schema,
  blockNumber: quantity,
  status: z.literal("0x1"),
  logs: z.array(logSchema),
});
const blockSchema = z.object({ number: quantity, hash: bytes32Schema, timestamp: quantity });
const authorizationLogSchema = logSchema.extend({ transactionHash: bytes32Schema });
const expectedSchema = z.object({
  network: z.literal(BASE_SEPOLIA_USDC.network),
  asset: addressSchema.refine(
    (value) => value.toLowerCase() === BASE_SEPOLIA_USDC.asset.toLowerCase(),
  ),
  payer: addressSchema,
  payTo: addressSchema,
  amount: uint256Schema.refine((value) => value !== "0"),
  nonce: bytes32Schema,
});
export type ExpectedTransfer = z.infer<typeof expectedSchema>;

export interface TransferConfirmation {
  blockHash: string;
  blockNumber: bigint;
  confirmations: bigint;
}

interface RpcOptions {
  rpcUrl: string;
  fetch?: FetchFn;
}

async function baseSepoliaRpc({ rpcUrl, fetch: rpcTransport }: RpcOptions) {
  const url = transportUrl(rpcUrl);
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
  if (chain !== BigInt(BASE_SEPOLIA_USDC.chainId)) throw new Error();
  return rpc;
}
type ChainRpc = Awaited<ReturnType<typeof baseSepoliaRpc>>;
const hexQuantity = (value: bigint) => `0x${value.toString(16)}`;

async function blockAt(rpc: ChainRpc, height: bigint | "latest") {
  const block = blockSchema.parse(
    await rpc("eth_getBlockByNumber", [height === "latest" ? height : hexQuantity(height), false]),
  );
  if (height !== "latest" && BigInt(block.number) !== height) throw new Error();
  return block;
}

async function confirm(
  rpc: ChainRpc,
  tx: string,
  order: ExpectedTransfer,
  minimumConfirmations: number,
): Promise<TransferConfirmation> {
  const receipt = receiptSchema.parse(await rpc("eth_getTransactionReceipt", [tx]));
  if (receipt.transactionHash.toLowerCase() !== tx) throw new Error();

  const from = addressTopic(order.payer);
  const to = addressTopic(order.payTo);
  const nonce = order.nonce.toLowerCase();
  const asset = order.asset.toLowerCase();
  const value = `0x${BigInt(order.amount).toString(16).padStart(64, "0")}`;

  // USDC emits AuthorizationUsed immediately before Transfer for transferWithAuthorization.
  // Pair adjacent logs so a batch cannot combine a nonce from one transfer with another transfer.
  const matches = receipt.logs.filter((log, i) => {
    const topics = log.topics.map((topic) => topic.toLowerCase());
    const next = receipt.logs[i + 1];
    if (
      log.address.toLowerCase() !== asset ||
      log.data !== "0x" ||
      topics.length !== 3 ||
      topics[0] !== authorizationUsedTopic ||
      topics[1] !== from ||
      topics[2] !== nonce ||
      !next ||
      next.address.toLowerCase() !== asset ||
      next.data.toLowerCase() !== value
    )
      return false;
    const transfer = next.topics.map((topic) => topic.toLowerCase());
    return (
      transfer.length === 3 &&
      transfer[0] === transferTopic &&
      transfer[1] === from &&
      transfer[2] === to
    );
  });
  if (matches.length !== 1) throw new Error();
  const blockNumber = BigInt(receipt.blockNumber);
  const tip = BigInt(quantity.parse(await rpc("eth_blockNumber")));
  const confirmations = tip - blockNumber + 1n;
  if (confirmations < BigInt(minimumConfirmations)) throw new Error();
  const canonical = await blockAt(rpc, blockNumber);
  if (canonical.hash.toLowerCase() !== receipt.blockHash.toLowerCase()) throw new Error();
  return { blockHash: receipt.blockHash, blockNumber, confirmations };
}

/** Verify the USDC debit and its single-use authorization in a canonical Base Sepolia receipt. */
export async function confirmTransferOnChain({
  txHash,
  expected,
  minimumConfirmations,
  ...options
}: RpcOptions & {
  txHash: string;
  expected: ExpectedTransfer;
  minimumConfirmations: number;
}): Promise<TransferConfirmation> {
  try {
    const tx = bytes32Schema.parse(txHash).toLowerCase();
    const order = expectedSchema.parse(expected);
    if (!Number.isSafeInteger(minimumConfirmations) || minimumConfirmations < 1) throw new Error();
    return await confirm(await baseSepoliaRpc(options), tx, order, minimumConfirmations);
  } catch {
    throw new Error("Base Sepolia USDC transfer could not be confirmed");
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

export type TransferReconciliation = { state: "unused" } | { state: "settled"; txHash: string };

/** A failed lookup is indeterminate. Only an explicit unused state permits an unexpired retry. */
export async function reconcileTransferOnChain({
  expected,
  validAfter,
  validBefore,
  ...options
}: RpcOptions & {
  expected: ExpectedTransfer;
  validAfter: string;
  validBefore: string;
}): Promise<TransferReconciliation> {
  try {
    const order = expectedSchema.parse(expected);
    const startTime = BigInt(uint256Schema.parse(validAfter));
    const endTime = BigInt(uint256Schema.parse(validBefore));
    if (startTime >= endTime) throw new Error();
    const rpc = await baseSepoliaRpc(options);
    const payer = addressTopic(order.payer);
    const nonce = order.nonce.toLowerCase();
    const call = {
      to: BASE_SEPOLIA_USDC.asset,
      data: authorizationStateSelector + payer.slice(2) + nonce.slice(2),
    };
    const state = bytes32Schema.parse(await rpc("eth_call", [call, "latest"]));
    if (BigInt(state) === 0n) return { state: "unused" };
    if (BigInt(state) !== 1n) throw new Error();

    // Search only the signed validity window. Limit each log query for RPC providers with
    // block-range caps, including when the missing receipt is discovered after expiry.
    const tip = await blockAt(rpc, "latest");
    const head = BigInt(tip.number);
    const first = await firstBlockAtOrAfter(rpc, startTime + 1n, head);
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
    throw new Error("Base Sepolia USDC authorization outcome could not be reconciled");
  }
}
