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
const addressTopic = (address: string) => `0x${address.slice(2).toLowerCase().padStart(64, "0")}`;
const quantity = z.string().regex(/^0x(?:0|[1-9a-fA-F][0-9a-fA-F]{0,63})$/);
const rpcSuccess = z.strictObject({ jsonrpc: z.literal("2.0"), id: z.number(), result: z.json() });
const receiptSchema = z.object({
  transactionHash: bytes32Schema,
  blockHash: bytes32Schema,
  blockNumber: quantity,
  status: z.literal("0x1"),
  logs: z.array(
    z.object({
      address: addressSchema,
      topics: z.array(bytes32Schema).max(4),
      data: z.string().regex(/^0x(?:[0-9a-fA-F]{2})*$/),
      removed: z.literal(false).optional(),
    }),
  ),
});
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

/** Verify the USDC debit and its single-use authorization in a successful Base Sepolia receipt. */
export async function confirmTransferOnChain({
  rpcUrl,
  fetch: rpcTransport,
  txHash,
  expected,
  minimumConfirmations = 1,
}: {
  rpcUrl: string;
  fetch?: FetchFn;
  txHash: string;
  expected: ExpectedTransfer;
  minimumConfirmations?: number;
}): Promise<TransferConfirmation> {
  try {
    const url = transportUrl(rpcUrl);
    const tx = bytes32Schema.parse(txHash).toLowerCase();
    const order = expectedSchema.parse(expected);
    if (!Number.isSafeInteger(minimumConfirmations) || minimumConfirmations < 1) throw new Error();
    const issueRequest = rpcTransport ?? x402Transport(url, 10_000, 262_144);
    let nextId = 0;
    async function rpc(method: string, params: string[] = []) {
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
    return { blockHash: receipt.blockHash, blockNumber, confirmations };
  } catch {
    throw new Error("Base Sepolia USDC transfer could not be confirmed");
  }
}
