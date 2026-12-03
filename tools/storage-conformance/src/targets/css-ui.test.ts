// AUTHORED-BY Claude Fable 5.2
import { expect, test, vi } from "vitest";
import { cssAuthorizationUi } from "./css-ui.js";

const BASE = "http://localhost:3000/";
const CALLBACK = `${BASE}callback`;
const WEBID = `${BASE}alice/profile/card#me`;
const signal = new AbortController().signal;

/** The account UI as CSS 7 serves it: redirects, JSON controls and cookies. */
function server(overrides: Record<string, () => Response> = {}) {
  const posts: { path: string; body: unknown; cookie: string | null }[] = [];
  const redirect = (location: string, cookie?: string) =>
    new Response(null, {
      status: 302,
      headers: { location, ...(cookie ? { "set-cookie": `${cookie}; Path=/; HttpOnly` } : {}) },
    });
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    expect(init?.redirect).toBe("manual");
    const override = overrides[url.pathname];
    if (override) return override();
    if (init?.method === "POST") {
      posts.push({
        path: url.pathname,
        body: JSON.parse(String(init.body)),
        cookie: headers.get("cookie"),
      });
      return Response.json({ location: `/resume${url.pathname}` });
    }
    if (url.pathname === "/authorize")
      return redirect(
        posts.length ? `${CALLBACK}?code=again` : "/.account/login/",
        "interaction=1",
      );
    if (url.pathname === "/.account/")
      return Response.json({
        controls: {
          password: { login: "/login" },
          oidc: { webId: "/pick", consent: "/consent" },
        },
      });
    if (url.pathname === "/resume/consent") return redirect(`${CALLBACK}?code=fresh&state=s`);
    return new Response("<html></html>");
  });
  return { transport, posts };
}

const ui = (transport: typeof fetch, remember?: boolean) =>
  cssAuthorizationUi(BASE, "alice@example.com", "secret", WEBID, CALLBACK, {
    transport,
    ...(remember === undefined ? {} : { remember }),
  });

test("drives login, WebID selection and consent to the real callback, with one cookie jar", async () => {
  const { transport, posts } = server();
  const driver = ui(transport, true);
  expect(await driver.getCode(new URL("/authorize", BASE), signal)).toBe(
    `${CALLBACK}?code=fresh&state=s`,
  );
  expect(posts).toEqual([
    {
      path: "/login",
      body: { email: "alice@example.com", password: "secret" },
      cookie: "interaction=1",
    },
    { path: "/pick", body: { webId: WEBID }, cookie: "interaction=1" },
    { path: "/consent", body: { remember: true }, cookie: "interaction=1" },
  ]);
  // A later authorization in the same profile is answered by the existing session.
  expect(await driver.getCode(new URL("/authorize", BASE), signal)).toBe(`${CALLBACK}?code=again`);
  expect(posts).toHaveLength(3);
  driver.clear();
  const calls = transport.mock.calls.length;
  await driver.getCode(new URL("/authorize", BASE), signal);
  expect(new Headers(transport.mock.calls[calls]?.[1]?.headers).get("cookie")).toBe("");
});

test("consent is not remembered unless asked, and the global transport is the default", async () => {
  const { transport, posts } = server();
  await ui(transport).getCode(new URL("/authorize", BASE), signal);
  expect(posts.at(-1)?.body).toEqual({ remember: false });
  vi.stubGlobal("fetch", server().transport);
  try {
    const fallback = cssAuthorizationUi(BASE, "a@example.com", "p", WEBID, CALLBACK);
    expect(await fallback.getCode(new URL("/authorize", BASE), signal)).toContain("code=fresh");
  } finally {
    vi.unstubAllGlobals();
  }
});

test("failures never echo account responses, and foreign controls are refused", async () => {
  const run = (overrides: Record<string, () => Response>, start = "/authorize") =>
    ui(server(overrides).transport).getCode(new URL(start, BASE), signal);
  await expect(run({ "/login": () => new Response("secret", { status: 403 }) })).rejects.toThrow(
    "CSS UI operation failed",
  );
  await expect(run({ "/login": () => new Response("secret-token") })).rejects.toThrow(
    "Invalid CSS UI response",
  );
  await expect(run({ "/login": () => Response.json({}) })).rejects.toThrow(
    "CSS login must resume the interaction",
  );
  await expect(
    run({ "/.account/login/": () => new Response(null, { status: 500 }) }),
  ).rejects.toThrow("CSS authorization navigation failed");
  await expect(
    run(
      {
        "/loop": () => new Response(null, { status: 302, headers: { location: "/loop" } }),
      },
      "/loop",
    ),
  ).rejects.toThrow("redirect limit exceeded");
  await expect(
    run({
      "/authorize": () =>
        new Response(null, { status: 302, headers: { location: "https://foreign.example/x" } }),
    }),
  ).rejects.toThrow("Foreign CSS UI control");
  await expect(
    run({
      "/resume/login": () => new Response(null, { status: 302, headers: { location: CALLBACK } }),
    }),
  ).rejects.toThrow("Fresh authorization must require WebID selection");
  await expect(run({ "/resume/consent": () => new Response("<html></html>") })).rejects.toThrow(
    "CSS consent must produce the real OIDC callback",
  );
});
