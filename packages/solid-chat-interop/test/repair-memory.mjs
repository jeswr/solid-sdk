// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// Run the built planner under a fixed V8 heap limit, independently of Vitest's
// module cache and the rest of the workspace. Include the original input, the
// interrupted state and both plans in the same heap.
import assert from "node:assert/strict";
import { getHeapStatistics } from "node:v8";
import { planRepair } from "../dist/archive-recovery.js";

const url = "https://archive.example/private/chats/claude/fixture/";
const n = 1001;
const fields = [{ id: "", role: "", text: "Title", createdAt: "", etag: '"title"' }];
for (let i = 0; i < n; i++) {
  const text = `message ${i} ${"a".repeat(1000)} ghp_fixtureBudgetToken${i} end.`;
  fields.push({
    id: `m${i}`,
    role: "user",
    createdAt: new Date(i).toISOString(),
    text,
    etag: '"original"',
  });
}
const independent = await planRepair(url, url, fields, false);
assert.equal(independent.changes.length, n);
assert.equal(independent.value, undefined);
fields[1].text = "keep -----BEGIN PRIVATE KEY-----";
fields[2].text = "secret body -----END PRIVATE KEY----- after";
const first = await planRepair(url, url, fields, false);
assert.equal(first.changes.length, n);
assert.ok(first.value && first.value.length < n * 128);
const partial = [...fields];
for (const i of first.changes.slice(0, n - 1)) partial[i] = first.targets[i];
const resumed = await planRepair(url, url, partial, false, first.value);
assert.deepEqual(resumed.changes, [1]);
assert.deepEqual(resumed.targets, first.targets);
assert.ok(resumed.targets.at(-1).text.endsWith(" [REDACTED TOKEN] end."));
const { heap_size_limit, used_heap_size } = getHeapStatistics();
assert.ok(heap_size_limit <= 64 * 1024 * 1024);
assert.ok(used_heap_size > n * 1000 && used_heap_size < heap_size_limit);
console.log({ heap_size_limit, used_heap_size, changes: n, record: first.value.length });
