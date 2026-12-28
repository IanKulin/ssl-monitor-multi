import { test, describe, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { sendPostmark } from "../../src/notify/postmark.ts";
import { createSystemMailer } from "../../src/mail/system.ts";
import logger from "../../src/logger.ts";
import { startPostmarkStub, type PostmarkStub } from "../e2e/stubs/postmark.ts";

let stub: PostmarkStub;
let hang: Server;
let hangUrl = "";
let closedUrl = "";

before(async () => {
  stub = await startPostmarkStub();
  hang = createServer(() => {
    /* never respond */
  });
  await new Promise<void>((r) => hang.listen(0, "127.0.0.1", () => r()));
  const addr = hang.address();
  hangUrl = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  // A port that was free a moment ago: connections are refused.
  const tmp = createServer();
  await new Promise<void>((r) => tmp.listen(0, "127.0.0.1", () => r()));
  const tmpAddr = tmp.address();
  closedUrl = `http://127.0.0.1:${typeof tmpAddr === "object" && tmpAddr ? tmpAddr.port : 0}`;
  await new Promise((r) => tmp.close(r));
});

after(async () => {
  await stub.close();
  hang.closeAllConnections();
  await new Promise((r) => hang.close(r));
});

const msg = (apiUrl: string, token = "tok") => ({
  apiUrl,
  token,
  from: "from@example.com",
  stream: "outbound",
  to: "to@example.com",
  subject: "Hi",
  htmlBody: "<p>Hi</p>",
  textBody: "Hi",
});

describe("sendPostmark", () => {
  test("2xx gives ok:true and sends the right payload", async () => {
    const r = await sendPostmark(msg(stub.url, "good"));
    assert.deepEqual(r, { ok: true, detail: "HTTP 200" });
    const m = stub.messages.at(-1)!;
    assert.equal(m.token, "good");
    assert.equal(m.To, "to@example.com");
    assert.equal(m.MessageStream, "outbound");
    assert.equal(m.TextBody, "Hi");
  });

  test("422 gives ok:false with the Postmark message", async () => {
    await fetch(`${stub.url}/__fail`, {
      method: "POST",
      body: JSON.stringify({ token: "bad", status: 422 }),
    });
    const r = await sendPostmark(msg(stub.url, "bad"));
    assert.equal(r.ok, false);
    assert.match(r.detail, /^HTTP 422: Stub failure/);
  });

  test("a hanging server times out", async () => {
    const t0 = Date.now();
    const r = await sendPostmark({ ...msg(hangUrl), timeoutMs: 200 });
    assert.deepEqual(r, { ok: false, detail: "Timed out" });
    assert.ok(Date.now() - t0 < 2000);
  });

  test("a network error gives ok:false", async () => {
    const r = await sendPostmark(msg(closedUrl));
    assert.equal(r.ok, false);
    assert.match(r.detail, /ECONNREFUSED/);
  });
});

describe("system mailer", () => {
  const config = {
    appBaseUrl: "https://sslmonitor.example.com",
    postmarkApiUrl: "",
    systemPostmarkToken: "sys-token",
    systemPostmarkFrom: "noreply@example.com",
    systemPostmarkStream: "outbound",
  };

  test("queue returns synchronously and the stub captures the message", async () => {
    const mailer = createSystemMailer({ ...config, postmarkApiUrl: stub.url });
    const ret = mailer.queue("verification", "new@example.com", {
      code: "123456",
      link: "https://sslmonitor.example.com/verify?token=abc",
    });
    assert.equal(ret, undefined);
    await mailer.idle();
    const m = stub.messages.find((x) => x.To === "new@example.com")!;
    assert.equal(m.token, "sys-token");
    assert.equal(m.From, "noreply@example.com");
    assert.ok(m.TextBody.includes("123456"));
  });

  test("a failed send is logged without the code or link", async () => {
    const lines: string[] = [];
    mock.method(logger, "error", (s: string) => lines.push(s));
    mock.method(logger, "info", () => {});
    try {
      const mailer = createSystemMailer({
        ...config,
        postmarkApiUrl: closedUrl,
      });
      mailer.queue("verification", "x@example.com", {
        code: "987654",
        link: "https://sslmonitor.example.com/verify?token=secrettoken",
      });
      mailer.queue("reset", "x@example.com", {
        link: "https://sslmonitor.example.com/reset-password?token=resettoken",
      });
      await mailer.idle();
    } finally {
      mock.restoreAll();
    }
    assert.equal(lines.length, 2);
    for (const l of lines) {
      assert.match(l, /failed/);
      assert.ok(!l.includes("987654"));
      assert.ok(!l.includes("secrettoken"));
      assert.ok(!l.includes("resettoken"));
      assert.ok(!l.includes("sys-token"));
    }
  });

  test("a sender that throws is caught and logged", async () => {
    const lines: string[] = [];
    mock.method(logger, "error", (s: string) => lines.push(s));
    try {
      const mailer = createSystemMailer(config, async () => {
        throw new Error("boom with 111111");
      });
      mailer.queue("verification", "x@example.com", {
        code: "111111",
        link: "l",
      });
      await mailer.idle();
    } finally {
      mock.restoreAll();
    }
    assert.equal(lines.length, 1);
    assert.ok(!lines[0].includes("111111"));
  });
});
