import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  computeStatus,
  processNotificationsCore,
  type ChannelConfig,
  type NotifyDeps,
} from "../../src/notify/process.ts";
import { sendNtfy } from "../../src/notify/ntfy.ts";
import type { LogInput } from "../../src/db/notifications.ts";
import type {
  SiteWithResult,
  Status,
  User,
  UserSettings,
} from "../../src/db/types.ts";
import type { AlertSite, AlertStatus } from "../../src/notify/templates.ts";
import { hostFor, makeFixtures } from "../../scripts/make-fixtures.ts";
import { startNtfyStub, type NtfyStub } from "../e2e/stubs/ntfy.ts";

const T = { warning_days: 28, critical_days: 7 };

describe("computeStatus (ported from notifications_test.go / status_test.go)", () => {
  const cases: [number, number, Status][] = [
    [6, 1, "critical"],
    [7, 1, "warning"], // exactly at critical: not < 7
    [27, 1, "warning"],
    [28, 1, "normal"], // exactly at warning
    [100, 1, "normal"],
    [0, 1, "critical"],
    [-3, 1, "critical"],
    [300, 0, "critical"], // invalid chain
  ];
  for (const [days, chain, expected] of cases) {
    test(`days=${days} chain=${chain} → ${expected}`, () => {
      assert.equal(
        computeStatus({ days_left: days, chain_valid: chain }, T),
        expected,
      );
    });
  }
});

// --- state machine with fakes ---

interface Harness {
  deps: NotifyDeps;
  states: Map<string, Status>;
  logs: LogInput[];
  emails: { site: AlertSite; status: AlertStatus }[];
  ntfys: { site: AlertSite; status: AlertStatus }[];
  rows: SiteWithResult[];
  failEmail: boolean;
  throwNtfy: boolean;
}

const USER: User = {
  id: "u1",
  email: "owner@example.com",
  password_hash: "x",
  created_at: "",
  last_login_at: null,
  disabled_at: null,
  max_sites: null,
  status_token: "t",
  last_scan_at: null,
  last_manual_scan_at: null,
};

function settings(o: Partial<UserSettings> = {}): UserSettings {
  return {
    user_id: "u1",
    warning_days: 28,
    critical_days: 7,
    email_on_warning: 1,
    email_on_critical: 1,
    postmark_token_enc: "enc",
    postmark_from: "from@example.com",
    postmark_stream: null,
    ntfy_on_warning: 1,
    ntfy_on_critical: 1,
    ntfy_url_enc: "enc",
    ...o,
  };
}

function row(id: string, o: Partial<SiteWithResult> = {}): SiteWithResult {
  return {
    id,
    name: `Site ${id}`,
    hostname: `${id}.example.com`,
    enabled: 1,
    checked_at: "2026-06-01T00:00:00.000Z",
    expiry_date: "2026-07-01T00:00:00.000Z",
    days_left: 100,
    key_type: "RSA 2048",
    chain_valid: 1,
    chain_error: null,
    error: null,
    ...o,
  };
}

function harness(
  rows: SiteWithResult[],
  s = settings(),
  channels?: ChannelConfig,
): Harness {
  const h: Harness = {
    states: new Map(),
    logs: [],
    emails: [],
    ntfys: [],
    rows,
    failEmail: false,
    throwNtfy: false,
    deps: undefined as unknown as NotifyDeps,
  };
  h.deps = {
    getUser: () => USER,
    getSettings: () => s,
    getChannels: () =>
      channels ?? {
        email: { token: "tok", from: "from@example.com", stream: "outbound" },
        ntfyUrl: "https://ntfy.example.com/topic",
      },
    listResults: () => h.rows,
    getStates: () => new Map(h.states),
    setState: (_u, siteId, status) => {
      h.states.set(siteId, status);
    },
    log: (_u, e) => {
      h.logs.push(e);
    },
    sendEmail: async (_to, site, status) => {
      h.emails.push({ site, status });
      return h.failEmail
        ? { ok: false, detail: "HTTP 422: nope" }
        : { ok: true, detail: "HTTP 200" };
    },
    sendNtfy: async (_url, site, status) => {
      if (h.throwNtfy) throw new Error("kaboom");
      h.ntfys.push({ site, status });
      return { ok: true, detail: "HTTP 200" };
    },
    now: () => new Date("2026-06-01T00:00:00.000Z"),
  };
  return h;
}

describe("processNotifications state machine", () => {
  test("normal → warning sends on both channels and stores warning", async () => {
    const h = harness([row("a", { days_left: 20 })]);
    h.states.set("a", "normal");
    await processNotificationsCore("u1", h.deps);
    assert.equal(h.emails.length, 1);
    assert.equal(h.ntfys.length, 1);
    assert.equal(h.emails[0].status, "warning");
    assert.equal(h.states.get("a"), "warning");
    assert.equal(h.logs.length, 2);
    assert.ok(
      h.logs.every(
        (l) => l.ok && l.status === "warning" && l.siteName === "Site a",
      ),
    );
  });

  test("warning → warning sends nothing", async () => {
    const h = harness([row("a", { days_left: 20 })]);
    h.states.set("a", "warning");
    await processNotificationsCore("u1", h.deps);
    assert.equal(h.emails.length + h.ntfys.length, 0);
  });

  test("warning → critical sends", async () => {
    const h = harness([row("a", { days_left: 3 })]);
    h.states.set("a", "warning");
    await processNotificationsCore("u1", h.deps);
    assert.equal(h.emails[0].status, "critical");
    assert.equal(h.states.get("a"), "critical");
  });

  test("critical → normal sends nothing and stores normal", async () => {
    const h = harness([row("a", { days_left: 90 })]);
    h.states.set("a", "critical");
    await processNotificationsCore("u1", h.deps);
    assert.equal(h.emails.length + h.ntfys.length, 0);
    assert.equal(h.states.get("a"), "normal");
  });

  test("no stored state counts as normal", async () => {
    const h = harness([
      row("a", { days_left: 90 }),
      row("b", { days_left: 3 }),
    ]);
    await processNotificationsCore("u1", h.deps);
    assert.equal(h.emails.length, 1);
    assert.equal(h.emails[0].site.name, "Site b");
    assert.equal(h.states.get("a"), "normal");
  });

  test("error results and disabled sites are skipped and keep their state", async () => {
    const h = harness([
      row("err", {
        error: "Connection refused",
        days_left: null,
        chain_valid: null,
      }),
      row("off", { enabled: 0, days_left: 1 }),
      row("pending", { checked_at: null, days_left: null }),
    ]);
    h.states.set("err", "warning");
    await processNotificationsCore("u1", h.deps);
    assert.equal(h.emails.length + h.ntfys.length, 0);
    assert.equal(h.states.get("err"), "warning");
    assert.equal(h.states.has("off"), false);
    assert.equal(h.states.has("pending"), false);
  });

  test("a failed send still updates the state and logs ok=0", async () => {
    const h = harness([row("a", { days_left: 3 })]);
    h.failEmail = true;
    await processNotificationsCore("u1", h.deps);
    assert.equal(h.states.get("a"), "critical");
    const email = h.logs.find((l) => l.channel === "email")!;
    assert.equal(email.ok, false);
    assert.equal(email.detail, "HTTP 422: nope");
  });

  test("one failing channel does not stop the other or other sites", async () => {
    const h = harness([row("a", { days_left: 3 }), row("b", { days_left: 2 })]);
    h.throwNtfy = true;
    await processNotificationsCore("u1", h.deps);
    assert.equal(h.emails.length, 2);
    const ntfyLogs = h.logs.filter((l) => l.channel === "ntfy");
    assert.equal(ntfyLogs.length, 2);
    assert.ok(ntfyLogs.every((l) => !l.ok && l.detail === "kaboom"));
  });

  test("running it twice in a row sends nothing the second time", async () => {
    const h = harness([
      row("a", { days_left: 20 }),
      row("b", { chain_valid: 0, days_left: 300 }),
    ]);
    await processNotificationsCore("u1", h.deps);
    const sent = h.emails.length + h.ntfys.length;
    assert.equal(sent, 4);
    await processNotificationsCore("u1", h.deps);
    assert.equal(h.emails.length + h.ntfys.length, sent);
  });

  test("channel toggles and configuration are respected", async () => {
    const h = harness(
      [row("a", { days_left: 20 })],
      settings({ email_on_warning: 0, ntfy_on_warning: 1 }),
      {
        email: { token: "t", from: "f@x.co", stream: "outbound" },
        ntfyUrl: null,
      },
    );
    await processNotificationsCore("u1", h.deps);
    assert.equal(h.emails.length + h.ntfys.length, 0);
    assert.equal(h.states.get("a"), "warning");
  });

  test("the invalid-chain format is used exactly when chain_valid=0", async () => {
    const h = harness([
      row("chain", {
        chain_valid: 0,
        chain_error: "CERT_HAS_EXPIRED",
        days_left: -2,
      }),
      row("soon", { days_left: 2 }),
    ]);
    await processNotificationsCore("u1", h.deps);
    const byName = Object.fromEntries(
      h.emails.map((e) => [e.site.name, e.site]),
    );
    assert.equal(byName["Site chain"].chain_valid, 0);
    assert.equal(byName["Site soon"].chain_valid, 1);
  });

  test("disabled user: nothing happens", async () => {
    const h = harness([row("a", { days_left: 3 })]);
    h.deps.getUser = () => ({ ...USER, disabled_at: "now" });
    await processNotificationsCore("u1", h.deps);
    assert.equal(h.states.size, 0);
  });
});

// --- ntfy client against a local HTTPS stub ---

describe("ntfy client", () => {
  let dir: string;
  let stub: NtfyStub;
  let ca: string;
  let server: https.Server;
  let serverPort = 0;
  let bigFinished = false;
  const host = hostFor("ntfy");

  before(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "sslmon-ntfy-"));
    makeFixtures(dir);
    ca = readFileSync(path.join(dir, "ca.crt"), "utf8");
    stub = await startNtfyStub(dir);
    server = https.createServer(
      {
        key: readFileSync(path.join(dir, "ntfy.key")),
        cert: readFileSync(path.join(dir, "ntfy.crt")),
      },
      (req, res) => {
        if (req.url === "/redirect") {
          res.writeHead(302, { Location: "https://example.com/" });
          return res.end();
        }
        // /big: 5 MB body, written in chunks
        res.writeHead(200);
        let sent = 0;
        const chunk = Buffer.alloc(64 * 1024, 120);
        const write = () => {
          while (sent < 5 * 1024 * 1024) {
            sent += chunk.length;
            if (!res.write(chunk)) return res.once("drain", write);
          }
          res.end(() => {
            bigFinished = true;
          });
        };
        res.on("error", () => {});
        write();
      },
    );
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const a = server.address();
    serverPort = typeof a === "object" && a ? a.port : 0;
  });

  after(async () => {
    await stub.close();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  });

  const opts = (allowPrivateTargets = true) => ({
    safe: {
      allowPrivateTargets,
      testHostMap: new Map([[host, { ip: "127.0.0.1", port: 1 }]]),
    },
    ca: [ca],
    timeoutMs: 3000,
  });
  const content = {
    title: "🚨 SSL Critical: Café\r\nX-Evil: 1",
    message: "hello",
    priority: "urgent" as const,
    tags: "warning,ssl-monitor,urgent",
  };

  test("publishes with encoded title, CR/LF stripped, priority and tags", async () => {
    const r = await sendNtfy(
      `https://${host}:${stub.httpsPort}/t1`,
      content,
      opts(),
    );
    assert.deepEqual(r, { ok: true, detail: "HTTP 200" });
    const got = stub.requests.find((x) => x.topic === "t1")!;
    assert.match(got.title, /^=\?UTF-8\?B\?/);
    const decoded = Buffer.from(got.title.slice(10, -2), "base64").toString(
      "utf8",
    );
    assert.equal(decoded, "🚨 SSL Critical: Café X-Evil: 1");
    assert.equal(got.priority, "urgent");
    assert.equal(got.tags, "warning,ssl-monitor,urgent");
    assert.equal(got.body, "hello");
  });

  test("a 302 is a failure and is not followed", async () => {
    const r = await sendNtfy(
      `https://${host}:${serverPort}/redirect`,
      content,
      opts(),
    );
    assert.deepEqual(r, { ok: false, detail: "HTTP 302" });
  });

  test("a 5 MB response body is not read past 4 KB", async () => {
    const r = await sendNtfy(
      `https://${host}:${serverPort}/big`,
      content,
      opts(),
    );
    assert.deepEqual(r, { ok: true, detail: "HTTP 200" });
    await new Promise((res) => setTimeout(res, 200));
    assert.equal(bigFinished, false);
  });

  test("http:// URLs are rejected", async () => {
    const r = await sendNtfy(`http://${host}/t`, content, opts());
    assert.equal(r.ok, false);
    assert.match(r.detail, /https/);
  });

  test("a host resolving to a private address gives Destination not allowed", async () => {
    const r = await sendNtfy(
      `https://${host}:${stub.httpsPort}/t2`,
      content,
      opts(false),
    );
    assert.deepEqual(r, { ok: false, detail: "Destination not allowed" });
    assert.equal(stub.requests.filter((x) => x.topic === "t2").length, 0);
  });

  test("a URL whose DNS now resolves privately fails on send (stubbed lookup)", async () => {
    const r = await sendNtfy("https://ntfy.public.example/t3", content, {
      safe: {
        allowPrivateTargets: false,
        testHostMap: new Map(),
        lookup: async () => [{ address: "10.0.0.7", family: 4 }],
      },
      timeoutMs: 3000,
    });
    assert.deepEqual(r, { ok: false, detail: "Destination not allowed" });
  });

  test("send failures from ntfy reach the notification log", async () => {
    const h = harness([row("a", { days_left: 3 })]);
    h.deps.sendNtfy = (url, site, status) =>
      sendNtfy(
        url,
        { title: site.name, message: status, priority: "urgent", tags: "x" },
        {
          safe: {
            allowPrivateTargets: false,
            testHostMap: new Map(),
            lookup: async () => [{ address: "192.168.1.5", family: 4 }],
          },
        },
      );
    await processNotificationsCore("u1", h.deps);
    const l = h.logs.find((x) => x.channel === "ntfy")!;
    assert.equal(l.ok, false);
    assert.equal(l.detail, "Destination not allowed");
  });
});
