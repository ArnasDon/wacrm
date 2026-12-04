import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";

// --- Scenario knobs the mock reads -----------------------------------------
// `mockUser`         — what getUser() resolves to (a refreshed session ⇒ user,
//                      or null for the logged-out path).
// `refreshedCookies` — cookies Supabase writes via setAll() during getUser(),
//                      i.e. the freshly *rotated* auth token. The whole point
//                      of the test is that these must survive onto whatever
//                      response the middleware returns — including redirects.
let mockUser: { id: string } | null = null;
// `mockAdmin` — whether platform_admins has a row for mockUser
// (migration 063). `adminLookups` counts how often the middleware asked.
let mockAdmin = false;
let adminLookups = 0;
let refreshedCookies: Array<{
  name: string;
  value: string;
  options: Record<string, unknown>;
}> = [];

vi.mock("@supabase/ssr", () => ({
  createServerClient: (
    _url: string,
    _key: string,
    opts: {
      cookies: { setAll: (c: typeof refreshedCookies) => void };
    },
  ) => ({
    auth: {
      // Mirrors real auth-js: an expired access token is transparently
      // refreshed inside getUser(), which rotates the refresh token and
      // pushes the new cookies through setAll() before resolving.
      getUser: async () => {
        if (refreshedCookies.length) opts.cookies.setAll(refreshedCookies);
        return { data: { user: mockUser } };
      },
    },
    from: (table: string) => {
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = () => b;
      b.maybeSingle = async () => {
        adminLookups++;
        return table === "platform_admins" && mockAdmin
          ? { data: { user_id: mockUser?.id }, error: null }
          : { data: null, error: null };
      };
      return b;
    },
  }),
}));

// Imported after the mock is registered.
const { middleware } = await import("./middleware");

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://test.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
  mockUser = null;
  mockAdmin = false;
  adminLookups = 0;
  refreshedCookies = [];
});

afterEach(() => vi.clearAllMocks());

const ROTATED = {
  name: "sb-test-auth-token",
  value: "rotated-refresh-token",
  options: { path: "/", httpOnly: true },
};

describe("middleware — refreshed auth cookies survive redirects", () => {
  it("carries the rotated token when redirecting a signed-in user off /login", async () => {
    mockUser = { id: "user-1" };
    refreshedCookies = [ROTATED];

    const res = await middleware(
      new NextRequest("https://app.test/login"),
    );

    // Redirect to /dashboard…
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/dashboard");
    // …and the rotated cookie MUST ride along, otherwise the browser keeps
    // replaying the now-consumed refresh token and the session wedges until
    // the user manually clears cookies.
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });

  it("carries the rotated token when redirecting an unauth user to /login", async () => {
    mockUser = null;
    // Even on the logged-out path getUser() may emit cookie writes (e.g.
    // clearing a dead session); those must not be dropped on the redirect.
    refreshedCookies = [{ ...ROTATED, value: "cleared" }];

    const res = await middleware(
      new NextRequest("https://app.test/dashboard"),
    );

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login");
    expect(res.cookies.get(ROTATED.name)?.value).toBe("cleared");
  });

  it("redirects a signed-in user with an invite token to /join/<token>", async () => {
    mockUser = { id: "user-1" };
    refreshedCookies = [ROTATED];

    const res = await middleware(
      new NextRequest("https://app.test/login?invite=abc123"),
    );

    expect(res.headers.get("location")).toContain("/join/abc123");
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });

  it("passes through (no redirect) for a signed-in user on a protected page", async () => {
    mockUser = { id: "user-1" };
    refreshedCookies = [ROTATED];

    const res = await middleware(
      new NextRequest("https://app.test/dashboard"),
    );

    // No redirect — the normal NextResponse.next() already carries cookies.
    expect(res.headers.get("location")).toBeNull();
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
  });
});

describe("middleware — every dashboard route requires a session", () => {
  // Read the route group rather than hard-coding a list, so a new page added
  // under src/app/(dashboard)/ fails here until it is added to
  // protectedPaths. /flows, /agents and /notifications were missed that way
  // and rendered a broken page to signed-out visitors instead of redirecting.
  const dashboardRoutes = readdirSync(join(__dirname, "app", "(dashboard)"), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `/${entry.name}`);

  it("finds the dashboard route group", () => {
    expect(dashboardRoutes).toContain("/dashboard");
  });

  it.each(dashboardRoutes)("redirects a signed-out visitor from %s to /login", async (route) => {
    mockUser = null;

    const res = await middleware(new NextRequest(`https://app.test${route}`));

    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });
});

describe("middleware — platform admins use the separate /admin console", () => {
  const location = (res: Response) => {
    const loc = res.headers.get("location");
    return loc ? new URL(loc).pathname : null;
  };

  it("sends a signed-in platform admin from /login to /admin", async () => {
    mockUser = { id: "admin-1" };
    mockAdmin = true;
    const res = await middleware(new NextRequest("https://app.test/login"));
    expect(location(res)).toBe("/admin");
  });

  it("sends a platform admin who lands on a CRM page to /admin", async () => {
    mockUser = { id: "admin-1" };
    mockAdmin = true;
    refreshedCookies = [ROTATED];
    const res = await middleware(new NextRequest("https://app.test/dashboard"));
    expect(location(res)).toBe("/admin");
    expect(res.cookies.get(ROTATED.name)?.value).toBe(ROTATED.value);
    expect(location(await middleware(new NextRequest("https://app.test/settings?tab=whatsapp")))).toBe("/admin");
  });

  it("lets a platform admin open /admin", async () => {
    mockUser = { id: "admin-1" };
    mockAdmin = true;
    const res = await middleware(new NextRequest("https://app.test/admin"));
    expect(res.headers.get("location")).toBeNull();
  });

  it("sends a regular user away from /admin to /dashboard", async () => {
    mockUser = { id: "user-1" };
    const res = await middleware(new NextRequest("https://app.test/admin"));
    expect(location(res)).toBe("/dashboard");
  });

  it("sends a signed-out visitor from /admin to /login", async () => {
    const res = await middleware(new NextRequest("https://app.test/admin"));
    expect(location(res)).toBe("/login");
    expect(adminLookups).toBe(0);
  });

  it("does not look up admin status for API requests or signed-out pages", async () => {
    mockUser = { id: "user-1" };
    await middleware(new NextRequest("https://app.test/api/contacts"));
    mockUser = null;
    await middleware(new NextRequest("https://app.test/dashboard"));
    expect(adminLookups).toBe(0);
  });

  it("does not match paths that merely start with 'admin'", async () => {
    mockUser = { id: "user-1" };
    const res = await middleware(new NextRequest("https://app.test/administrator"));
    expect(res.headers.get("location")).toBeNull();
  });
});
