import fs from "node:fs";
import assert from "node:assert/strict";
import { composeEmail } from "../worker/mime.mjs";

const source = fs.readFileSync(new URL("../functions/api/contact.js", import.meta.url), "utf8");
const { onRequestPost } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
const payload = { name: "Engineer", email: "test@example.invalid", subject: "Subject é".repeat(15), message: "Local mock test", inquiry_type: "info" };
const evalPayload = {
  ...payload,
  inquiry_type: "evaluation",
  company: "ACME Hardware",
  position: "Principal Firmware Engineer",
  target_os: "Windows 11 AMD64, ARM64",
  protocols: "CDC-NCM",
  vid_choice: "custom",
  vid: "15A2",
  pid: "0054",
  dhcp_choice: "enabled",
  dhcp_subnet: "169.254.1.1",
  form_started_at: Date.now() - 5000,
};
const sent = [];
const env = { SENDING_EMAIL_ADDRESS: "website@forms.belcarra.com", EMAIL: { send: async email => sent.push(email) } };

async function submit(data, expected, headers = {}, bindings = env) {
  const request = new Request("https://belcarra-web.pages.dev/api/contact", {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(data),
  });
  const response = await onRequestPost({ request, env: bindings });
  assert.equal(response.status, expected);
  return response;
}

await submit(payload, 200);
assert.equal(sent.at(-1).to[0].email, "info@belcarra.com");
await submit({ ...payload, inquiry_type: "security" }, 200);
assert.equal(sent.at(-1).to[0].email, "security@belcarra.com");
await submit(evalPayload, 200, { "CF-IPCountry": "ca" });
assert.equal(sent.at(-1).to[0].email, "info@belcarra.com");
assert(sent.at(-1).subject.includes("Belcarra Evaluation Request"));
assert(sent.at(-1).text.includes("Origin Country: CA"));
assert(sent.at(-1).text.includes("Position:       Principal Firmware Engineer"));
assert(sent.at(-1).text.includes("Vendor ID:     15A2"));
assert(sent.at(-1).text.includes("Subnetwork:    169.254.1.1"));

// Consumer webmail allowed on security/info (except disposable), blocked on evaluation
await submit({ ...payload, inquiry_type: "security", email: "researcher@proton.me" }, 200);
await submit({ ...evalPayload, email: "bot123@gmail.com" }, 400);
await submit({ ...evalPayload, email: "actor@mail.ru" }, 400);

for (const fields of [
  { email: 42 }, { email: "invalid" }, { email: "bad@sub..domain.com" },
  { email: "throwaway@mailinator.com" }, { email: "sub@foo.yopmail.com" },
  { name: "" }, { inquiry_type: "bad" },
  { inquiry_type: "__proto__" }, { website: "bot" }, { message: "x".repeat(10001) },
  { subject: "a\r\nb" },
  { name: "https://spam.invalid" },
  { subject: "Buy cheap stuff at www.spam.invalid" },
  { message: "Check https://a.invalid https://b.invalid and https://c.invalid" },
  { message: "<a href='https://evil.invalid'>click</a>" },
  { form_started_at: Date.now() - 200 },
  { inquiry_type: "evaluation", company: "ACME Hardware", position: "" },
  { inquiry_type: "evaluation", company: "", position: "Firmware Engineer" },
]) {
  await submit({ ...payload, ...fields }, 400);
}

for (const badEval of [
  { target_os: "" },
  { protocols: "" },
  { vid: "not-hex" },
  { pid: "12" },
  { dhcp_subnet: "999.999.1.1" },
]) {
  await submit({ ...evalPayload, ...badEval }, 400);
}

// Disabled DHCP skips dhcp_subnet validation if empty; valid 0x hex accepted
await submit({ ...evalPayload, vid: "0x15A2", pid: "0x0054", dhcp_choice: "Disabled", dhcp_subnet: "" }, 200);

// Rate limiting enforcement
const rateLimited = await submit(payload, 429, { "CF-Connecting-IP": "198.51.100.10" }, {
  ...env,
  CONTACT_IP_LIMITER: { limit: async () => ({ success: false }) },
});
assert.equal(rateLimited.headers.get("Retry-After"), "60");
await submit(payload, 429, { "CF-Connecting-IP": "198.51.100.10" }, {
  ...env,
  CONTACT_IP_LIMITER: { limit: async () => ({ success: true }) },
  CONTACT_SITE_LIMITER: { limit: async () => ({ success: false }) },
});

// Turnstile verification when TURNSTILE_SECRET_KEY is configured
const origFetch = globalThis.fetch;
try {
  await submit(evalPayload, 403, {}, { ...env, TURNSTILE_SECRET_KEY: "secret-key" });
  globalThis.fetch = async () => Response.json({ success: false });
  await submit({ ...evalPayload, cf_turnstile_response: "bad-token" }, 403, {}, { ...env, TURNSTILE_SECRET_KEY: "secret-key" });
  globalThis.fetch = async () => Response.json({ success: true });
  await submit({ ...evalPayload, cf_turnstile_response: "good-token" }, 200, {}, { ...env, TURNSTILE_SECRET_KEY: "secret-key" });
} finally {
  globalThis.fetch = origFetch;
}

await submit(payload, 403, { Origin: "https://other.invalid" });
await submit({ ...payload, message: "x".repeat(25000) }, 413);
await submit(payload, 503, {}, {});
assert.equal(sent.length, 6);
await submit(payload, 202, {}, { CONTACT_MAILER: { fetch: async () => new Response("forwarded", { status: 202 }) } });
const raw = composeEmail(sent[0]);
assert(raw.includes("Reply-To: test@example.invalid\r\n"));
assert(raw.includes("From: Belcarra Website <website@forms.belcarra.com>"));
assert.equal(Buffer.from(raw.split("\r\n\r\n")[1].replace(/\s/g, ""), "base64").toString(), sent[0].text);
const words = [...raw.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)];
assert.equal(words.map(word => Buffer.from(word[1], "base64").toString()).join(""), sent[0].subject);
assert(words.every(word => word[0].length <= 75));
console.log("Contact routing, validation, anti-abuse checks, rate limiting, Turnstile, service forwarding, failure handling, and MIME encoding passed.");
