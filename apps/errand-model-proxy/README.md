<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-proxyapp) -->

# Errand model proxy

`POST /api/model` proxies admitted Anthropic Messages requests and streams server-sent events. `OPTIONS /api/model` serves preflight for configured Errand origins. Other paths return 404.

## Runtime configuration

Set these variables in the server environment. The function reads them at startup and responds with `503 Model proxy unavailable` if a required value is missing or invalid.

**Before deploying, set a monthly spend limit on the Anthropic workspace that owns the proxy's dedicated key. The workspace limit is the hard spending cap.**

| Variable | Value |
| --- | --- |
| `ERRAND_MODEL_API_KEY` | A dedicated key from the Anthropic workspace with the monthly spend limit. Set it as a sensitive variable. |
| `ERRAND_MODEL_ID` | The single allowed Anthropic model ID. Use the same ID in the Errand client. |
| `ERRAND_MODEL_ORIGINS` | Comma-separated serialized HTTPS origins, such as `https://errand.example,https://test.errand.example`. Use the browser's `Origin` header format, without a trailing slash. |
| `ERRAND_MODEL_DAILY_CAP_MICRODOLLARS` | Positive decimal integer in microdollars per UTC day. `1000000` is USD 1. |
| `ERRAND_MODEL_ADDRESS_DAILY_CAP_MICRODOLLARS` | Optional. The most one address (an IPv4 address or an IPv6 /48) may reserve per UTC day, at most the daily cap. Defaults to a tenth of the daily cap, or to one request of the largest admitted size if that is more. |
| `ERRAND_MODEL_RATE_PER_MINUTE` | Optional. Requests per minute per address, from 1 to 60. Defaults to 10. |
| `ERRAND_MODEL_INPUT_PRICE` | The model's input price as a positive integer in microdollars per million tokens. |
| `ERRAND_MODEL_OUTPUT_PRICE` | The model's output price as a positive integer in the same units. |
| `ERRAND_MODEL_CACHE_READ_PRICE`, `ERRAND_MODEL_CACHE_WRITE_PRICE` | The model's cache-read and five-minute cache-write prices in the same units, as positive integers. Zero is refused, and so is a cache-write price below the input price. |
| `UPSTASH_REDIS_REST_URL` | Required in Upstash mode. The database's HTTPS REST endpoint. |
| `UPSTASH_REDIS_REST_TOKEN` | Required in Upstash mode. The database's REST token with permission to update quota counters. Set it as a sensitive variable. |
| `ERRAND_MODEL_ALLOW_MEMORY_STORES` | Local use only. Set to `1` to enable memory mode when both Upstash variables are unset. Refused on a deployed instance. |

For `claude-sonnet-5-5` (Anthropic list prices, checked 17 December 2026): input `2000000`, output `10000000`, cache read `100000`, cache write `2500000`. The proxy fixes `thinking: {"type": "between_tools"}` for that model, which turns off up-front thinking; its progress-update thinking blocks still come back between tool calls and are admitted when the client echoes them.

- **Upstash mode** uses a dedicated Redis database shared across function instances. Set both Upstash variables. The `errand:model` prefix covers the shared rate counters and UTC-day spend budget. The proxy uses Redis whenever both variables are set, even with the memory opt-in. A missing or invalid member of the pair fails closed.
- **Memory mode** is for local development and tests only. It requires both Upstash variables to be unset and `ERRAND_MODEL_ALLOW_MEMORY_STORES=1`, and it is refused (the function logs why and answers 503) whenever `VERCEL`, `VERCEL_ENV` or `VERCEL_URL` is set or `NODE_ENV` is `production`. Each process counts its own rate and daily spend, and its counters reset when it restarts, so a hosted deployment must use Upstash mode.

Both modes limit each IP to 10 requests per minute by default, with IPv6 grouped by /64 and capped at 100 requests per minute per /48. Each address also has its own UTC-day budget, reserved and settled alongside the global one, so a single caller cannot hold the whole day's budget. Each instance allows eight concurrent upstream requests. The body limit is 64 KiB, with at most 12 tools and 2,048 output tokens per request. Each request reserves estimated input cost plus the full output cap against the UTC-day budget before calling Anthropic. See the [model proxy threat model](../../packages/agent-model-anthropic/README.md#threat-model).

## Build and test

From the workspace root, use Node 24 and an installed workspace.

```sh
export PATH=/opt/node24/bin:$PATH
pnpm exec turbo run lint build typecheck test --filter=@jeswr/app-errand-model-proxy...
pnpm --filter @jeswr/app-errand-model-proxy run build:vercel /tmp/errand-model-proxy
```

The build writes `.vercel/output` under the directory passed to `build:vercel`. Tests run the generated handler against local fixtures and mocked upstreams. Set runtime credentials in a separate Vercel project with root `apps/errand-model-proxy` and Node.js 24.x. Keep Vercel's system environment variables enabled so a hosted function can require a request lifetime hook. For an authorized production deploy, run `vercel deploy --prebuilt --prod` from the directory containing the generated `.vercel/output` and the proxy project's `.vercel/project.json`. Git deployments are disabled.
