<!-- AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-proxyapp) -->

# Errand model proxy

`POST /api/model` proxies admitted Anthropic Messages requests and streams server-sent events. `OPTIONS /api/model` serves preflight for configured Errand origins. Other paths return 404.

## Runtime configuration

Set these variables in the server environment. The function reads them at startup and responds with `503 Model proxy unavailable` if any value is missing or invalid.

| Variable | Value |
| --- | --- |
| `ERRAND_MODEL_API_KEY` | A dedicated Anthropic project key with a provider-side spending limit. Set it as a sensitive variable. |
| `ERRAND_MODEL_ID` | The single allowed Anthropic model ID. Use the same ID in the Errand client. |
| `ERRAND_MODEL_ORIGINS` | Comma-separated serialized HTTPS origins, such as `https://errand.example,https://test.errand.example`. Use the browser's `Origin` header format, without a trailing slash. |
| `ERRAND_MODEL_DAILY_CAP_MICRODOLLARS` | Positive decimal integer in microdollars per UTC day. `1000000` is USD 1. |
| `ERRAND_MODEL_INPUT_PRICE` | The model's input price as a positive integer in microdollars per million tokens. |
| `ERRAND_MODEL_OUTPUT_PRICE` | The model's output price as a positive integer in the same units. |
| `ERRAND_MODEL_CACHE_READ_PRICE`, `ERRAND_MODEL_CACHE_WRITE_PRICE` | The model's cache prices in the same units, as nonnegative integers. |
| `UPSTASH_REDIS_REST_URL` | The database's HTTPS REST endpoint. |
| `UPSTASH_REDIS_REST_TOKEN` | The database's REST token with permission to update quota counters. Set it as a sensitive variable. |

Use a dedicated Redis database and share it across function instances. The `errand:model` prefix covers both the rate counters and UTC-day spend budget. The per-IP rate is 20 requests per minute, with IPv6 grouped by /64 and capped at 100 requests per minute per /48. Each instance allows eight concurrent upstream requests. The body limit is 64 KiB, with at most 12 tools and 2,048 output tokens per request. Each request reserves estimated input cost plus the full output cap before calling Anthropic. See the [model proxy threat model](../../packages/agent-model-anthropic/README.md#threat-model).

## Build and test

From the workspace root, use Node 24 and an installed workspace.

```sh
export PATH=/opt/node24/bin:$PATH
pnpm exec turbo run lint build typecheck test --filter=@jeswr/app-errand-model-proxy...
pnpm --filter @jeswr/app-errand-model-proxy run build:vercel /tmp/errand-model-proxy
```

The build writes `.vercel/output` under the directory passed to `build:vercel`. Tests run the generated handler against local fixtures and mocked upstreams. Set runtime credentials in a separate Vercel project with root `apps/errand-model-proxy` and Node.js 24.x. Keep Vercel's system environment variables enabled so a hosted function can require a request lifetime hook. For an authorized production deploy, run `vercel deploy --prebuilt --prod` from the directory containing the generated `.vercel/output` and the proxy project's `.vercel/project.json`. Git deployments are disabled.
