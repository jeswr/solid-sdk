<!-- AUTHORED-BY Claude Opus 5.5 -->

# Session stores and native grant replacement

## Native reauthorization

Native `reauthorize: true` uses a spare grant key. Keep the old credential live until a new refresh
token, record, owner, catalog mapping and pointer are accepted. Reject access-only replacements of
stored grants. After success, revoke and delete only the displaced, unshared grant for that context.
Use an isolated engine fence for revocation. Treat only HTTP 400 or 401 with a complete OAuth JSON
error of `invalid_client`, `invalid_grant` or `unauthorized_client` as terminal during replacement.
Report any unconfirmed local retirement through `PodAuthOptions.onError` without response or token
details. Keep ordinary logout error reporting. A refused unlock, transport failure, rate limit,
other inconclusive response or failed deletion leaves the new login usable and the old alias available
for logout. Persist partial cleanup and retry deferred retirement before another authorization
in that context. See `src/refresh-tokens.test.ts`.

## Foreign locks

A container restart can leave a foreign lock on a persistent volume, even on the same boot.
  Stop every writer before removing the lock named in the error or using
  `fileSessionStore(path, { breakForeignLock: true })`. This one-use override applies only to the
  first acquisition and a well-formed foreign marker unchanged through the wait. Keep it off
  in normal operation.
