import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  type AlertSite,
  emailAlert,
  escapeHtml,
  formatDate,
  formatDateTime,
  ntfyAlert,
  rfc2047,
  stripCrLf,
  testEmail,
  testNtfy,
} from "../../src/notify/templates.ts";
import { renderSystemMail } from "../../src/mail/templates/index.ts";

const BASE = "https://sslmonitor.example.com";
const SITE: AlertSite = {
  name: "Example",
  hostname: "example.com",
  days_left: 20,
  expiry_date: "2026-07-05T08:09:10.000Z",
  checked_at: "2026-06-15T01:02:03.000Z",
  chain_valid: 1,
  chain_error: null,
};

describe("email alerts", () => {
  test("warning", () => {
    const e = emailAlert(SITE, "warning", BASE);
    assert.equal(e.subject, "SSL Certificate Warning: Example");
    assert.match(e.htmlBody, /<h2>SSL Certificate Warning<\/h2>/);
    assert.match(
      e.htmlBody,
      /The SSL certificate for <strong>Example<\/strong> \(example\.com\) is approaching expiration\./,
    );
    assert.match(e.htmlBody, /<strong>Days remaining:<\/strong> 20/);
    assert.match(e.htmlBody, /<strong>Expiry date:<\/strong> 2026-07-05/);
    assert.match(
      e.htmlBody,
      /<strong>Checked:<\/strong> 2026-06-15 01:02:03 UTC/,
    );
    assert.match(
      e.textBody,
      /The SSL certificate for Example \(example\.com\) is approaching/,
    );
    assert.match(
      e.textBody,
      /Days remaining: 20\nExpiry date: 2026-07-05\nChecked: 2026-06-15 01:02:03 UTC/,
    );
  });

  test("critical", () => {
    const e = emailAlert({ ...SITE, days_left: 3 }, "critical", BASE);
    assert.equal(e.subject, "SSL Certificate Critical: Example");
    assert.match(e.htmlBody, /🚨 SSL Certificate Critical Warning/);
    assert.match(e.htmlBody, /\(example\.com\) is expiring very soon!/);
    assert.match(e.htmlBody, /<strong>Days remaining:<\/strong> 3/);
    assert.match(e.textBody, /is expiring very soon!/);
  });

  test("invalid chain", () => {
    const e = emailAlert(
      {
        ...SITE,
        days_left: 300,
        chain_valid: 0,
        chain_error: "DEPTH_ZERO_SELF_SIGNED_CERT",
      },
      "critical",
      BASE,
    );
    assert.equal(e.subject, "SSL Certificate Critical: Example");
    assert.match(
      e.htmlBody,
      /The SSL certificate for <strong>Example<\/strong> \(example\.com\) failed validation: <code>DEPTH_ZERO_SELF_SIGNED_CERT<\/code>/,
    );
    assert.match(
      e.htmlBody,
      /Expiry date:<\/strong> 2026-07-05[\s\S]*Days remaining:<\/strong> 300[\s\S]*Checked/,
    );
    assert.match(e.textBody, /failed validation: DEPTH_ZERO_SELF_SIGNED_CERT/);
  });

  test("footer links to results and settings", () => {
    for (const e of [emailAlert(SITE, "warning", BASE), testEmail(BASE)]) {
      for (const body of [e.htmlBody, e.textBody]) {
        assert.ok(body.includes(`${BASE}/results`));
        assert.ok(body.includes(`${BASE}/settings`));
      }
    }
  });

  test("site name, hostname and chain error are escaped in HTML, raw in text", () => {
    const evil = {
      ...SITE,
      name: '<script>&"',
      chain_valid: 0,
      chain_error: "<b>x</b>",
    };
    const e = emailAlert(evil, "critical", BASE);
    assert.ok(e.htmlBody.includes("&lt;script&gt;&amp;&quot;"));
    assert.ok(!e.htmlBody.includes("<script>"));
    assert.ok(e.htmlBody.includes("&lt;b&gt;x&lt;/b&gt;"));
    assert.ok(e.textBody.includes('<script>&"'));
  });

  test("CR/LF is stripped from the subject", () => {
    const e = emailAlert({ ...SITE, name: "a\r\nBcc: x@y" }, "warning", BASE);
    assert.ok(!/[\r\n]/.test(e.subject));
  });
});

describe("ntfy alerts", () => {
  test("warning", () => {
    assert.deepEqual(ntfyAlert(SITE, "warning"), {
      title: "SSL Warning: Example",
      message: "Certificate for example.com expires in 20 days (2026-07-05)",
      priority: "high",
      tags: "warning,ssl-monitor",
    });
  });

  test("critical", () => {
    assert.deepEqual(ntfyAlert({ ...SITE, days_left: 3 }, "critical"), {
      title: "🚨 SSL Critical: Example",
      message:
        "URGENT: Certificate for example.com expires in 3 days (2026-07-05)!",
      priority: "urgent",
      tags: "warning,ssl-monitor,urgent",
    });
  });

  test("invalid chain", () => {
    assert.deepEqual(
      ntfyAlert(
        { ...SITE, chain_valid: 0, chain_error: "CERT_HAS_EXPIRED" },
        "critical",
      ),
      {
        title: "🚨 SSL Critical: Example",
        message:
          "URGENT: Certificate for example.com is invalid (CERT_HAS_EXPIRED), expires 2026-07-05",
        priority: "urgent",
        tags: "warning,ssl-monitor,urgent",
      },
    );
  });

  test("title has CR/LF stripped", () => {
    assert.ok(
      !/[\r\n]/.test(ntfyAlert({ ...SITE, name: "a\nb\rc" }, "warning").title),
    );
  });

  test("test messages", () => {
    assert.equal(testNtfy().title, "SSL Monitor test");
    assert.equal(testEmail(BASE).subject, "SSL Monitor test");
  });
});

describe("helpers", () => {
  test("stripCrLf", () => {
    assert.equal(stripCrLf("a\r\nb\nc\rd"), "a b c d");
  });

  test("rfc2047 encodes non-ASCII and round-trips", () => {
    const t = "🚨 SSL Critical: Café";
    const enc = rfc2047(t);
    const m = /^=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=$/.exec(enc);
    assert.ok(m);
    assert.equal(Buffer.from(m[1], "base64").toString("utf8"), t);
    assert.equal(rfc2047("SSL Warning: Example"), "SSL Warning: Example");
  });

  test("date formats", () => {
    assert.equal(formatDate("2026-01-02T23:59:59.000Z"), "2026-01-02");
    assert.equal(
      formatDateTime("2026-01-02T03:04:05.678Z"),
      "2026-01-02 03:04:05",
    );
  });

  test("escapeHtml", () => {
    assert.equal(
      escapeHtml(`<a href="x">'&'</a>`),
      "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;",
    );
  });
});

describe("system email templates", () => {
  const kinds = [
    ["verification", { code: "012345", link: `${BASE}/verify?token=abc` }],
    ["exists", {}],
    ["reset", { link: `${BASE}/reset-password?token=abc` }],
    ["changed", {}],
    ["deleted", {}],
  ] as const;
  for (const [kind, data] of kinds) {
    test(`${kind} names the app, base URL and "if this wasn't you"`, () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const m = renderSystemMail(kind, BASE, data as any);
      for (const body of [m.text, m.html]) {
        assert.ok(body.includes(BASE), `${kind} missing base URL`);
        assert.ok(body.includes("SSL Monitor"));
        assert.ok(body.includes("If this wasn't you, ignore this email."));
      }
    });
  }

  test("verification contains the code and link", () => {
    const m = renderSystemMail("verification", BASE, {
      code: "000042",
      link: `${BASE}/verify?token=t1`,
    });
    assert.ok(m.text.includes("000042"));
    assert.ok(m.text.includes(`${BASE}/verify?token=t1`));
  });
});
