const RECIPIENTS = Object.freeze({
  info: "info@belcarra.com",
  security: "security@belcarra.com",
  evaluation: "info@belcarra.com",
});
const LIMIT = 24000;
const MIN_DWELL_MS = 2500;
const MAX_DWELL_MS = 24 * 60 * 60 * 1000;
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "mailinator.com", "yopmail.com", "yopmail.fr", "yopmail.net",
  "tempmail.com", "temp-mail.org", "temp-mail.io",
  "guerrillamail.com", "guerrillamail.info", "guerrillamail.net", "guerrillamail.org", "guerrillamail.biz",
  "sharklasers.com", "grr.la", "10minutemail.com", "10minutemail.net",
  "trashmail.com", "trashmail.de", "trashmail.net", "dispostable.com",
  "getnada.com", "maildrop.cc", "throwawaymail.com", "fakeinbox.com",
  "mintemail.com", "mohmal.com", "emailondeck.com", "burnermail.io",
  "mailnesia.com", "mytemp.email", "tempr.email", "dropmail.me",
  "inboxkitten.com", "getairmail.com", "harakirimail.com", "spamgourmet.com",
  "mailcatch.com", "tempinbox.com",
]);

const FREE_WEBMAIL_DOMAINS = new Set([
  "gmail.com", "googlemail.com",
  "yahoo.com", "yahoo.co.uk", "yahoo.co.jp", "yahoo.co.in", "yahoo.fr", "yahoo.de", "ymail.com", "rocketmail.com",
  "hotmail.com", "hotmail.co.uk", "hotmail.fr", "hotmail.de", "outlook.com", "live.com", "msn.com",
  "aol.com", "icloud.com", "me.com", "mac.com",
  "proton.me", "protonmail.com", "protonmail.ch", "pm.me",
  "tutanota.com", "tuta.io", "tuta.com",
  "gmx.com", "gmx.net", "gmx.de", "web.de", "mail.com",
  "zoho.com", "zohomail.com",
  "mail.ru", "inbox.ru", "bk.ru", "list.ru", "yandex.ru", "yandex.com", "rambler.ru",
  "qq.com", "163.com", "126.com", "sina.com", "sohu.com", "foxmail.com", "yeah.net",
  "naver.com", "daum.net", "hanmail.net", "rediffmail.com", "fastmail.com",
]);

function reply(status, data, headers = {}) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

function matchesDomainSet(domain, set) {
  if (set.has(domain)) return true;
  for (const item of set) {
    if (domain.endsWith("." + item)) return true;
  }
  return false;
}

function isValidEmail(email) {
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) return false;
  const parts = email.split("@");
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local || local.length > 64 || local.includes("..") || domain.length > 253 || domain.includes("..")) {
    return false;
  }
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i.test(domain) &&
    /[a-z]{2,}$/i.test(domain.split(".").pop() || "");
}

function hasSpamLinks(text, maxUrls) {
  if (/<a\s+href|<script|\[url=/i.test(text)) return true;
  const matches = text.match(/(?:https?:\/\/|www\.)\S+/gi) || [];
  return matches.length > maxUrls;
}

function isValidIpv4Subnet(value) {
  const parts = value.split("/");
  if (parts.length > 2) return false;
  const octets = parts[0].split(".");
  if (octets.length !== 4 || octets.some((o) => !/^\d{1,3}$/.test(o) || Number(o) > 255)) {
    return false;
  }
  if (parts.length === 2) {
    if (!/^\d{1,2}$/.test(parts[1])) return false;
    const prefix = Number(parts[1]);
    if (prefix < 1 || prefix > 32) return false;
  }
  return true;
}

async function readBody(request) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > LIMIT) {
      await reader.cancel();
      throw new RangeError("Request too large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function checkRateLimits(request, env, recipient) {
  const clientIp = request.headers.get("CF-Connecting-IP")?.trim() || "unknown";
  try {
    if (env.CONTACT_IP_LIMITER) {
      const ipResult = await env.CONTACT_IP_LIMITER.limit({ key: clientIp });
      if (!ipResult?.success) {
        return reply(429, {
          success: false,
          error: `Too many requests from your connection. Please wait a minute or email ${recipient} directly.`,
        }, { "Retry-After": "60" });
      }
    }
    if (env.CONTACT_SITE_LIMITER) {
      const siteResult = await env.CONTACT_SITE_LIMITER.limit({ key: "belcarra-contact" });
      if (!siteResult?.success) {
        return reply(429, {
          success: false,
          error: `Submission limit temporarily reached. Please try again shortly or email ${recipient} directly.`,
        }, { "Retry-After": "60" });
      }
    }
  } catch {
    return reply(503, {
      success: false,
      error: `Your message was not sent. Please email ${recipient} directly or try again later. Your text remains in the form.`,
    });
  }
  return null;
}

async function verifyTurnstile(token, request, secret) {
  if (!token) {
    return { ok: false, status: 403, error: "Please complete the verification check before submitting." };
  }
  const form = new URLSearchParams();
  form.set("secret", secret);
  form.set("response", token);
  const clientIp = request.headers.get("CF-Connecting-IP")?.trim();
  if (clientIp) form.set("remoteip", clientIp);

  try {
    const res = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      return { ok: false, status: 503 };
    }
    const result = await res.json();
    if (!result?.success) {
      return { ok: false, status: 403, error: "Verification check failed. Please refresh and try again." };
    }
    return { ok: true };
  } catch {
    return { ok: false, status: 503 };
  }
}

export async function onRequestPost({ request, env }) {
  if (env.CONTACT_MAILER) {
    return env.CONTACT_MAILER.fetch(request);
  }
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) {
    return reply(403, { success: false, error: "Please submit the form from this website." });
  }
  if (!request.headers.get("Content-Type")?.includes("application/json")) {
    return reply(415, { success: false, error: "Please use the website contact form." });
  }
  let payload;
  try {
    payload = JSON.parse(await readBody(request));
  } catch (error) {
    return reply(error instanceof RangeError ? 413 : 400, {
      success: false, error: "Invalid or oversized form submission.",
    });
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return reply(400, { success: false, error: "Invalid form submission." });
  }
  const limits = {
    name: 120, position: 120, email: 254, company: 200, inquiry_type: 20, subject: 200, message: 10000, website: 200,
    target_os: 200, protocols: 200, vid_choice: 50, vid: 20, pid: 20, dhcp_choice: 50, dhcp_subnet: 50,
    cf_turnstile_response: 4096,
  };
  const data = {};
  for (const [field, max] of Object.entries(limits)) {
    const value = payload[field] ?? "";
    if (typeof value !== "string" || value.length > max) {
      return reply(400, { success: false, error: `Invalid ${field.replaceAll("_", " ")} field.` });
    }
    data[field] = value.trim();
  }
  if (data.website) {
    return reply(400, { success: false, error: "Unable to accept this submission." });
  }
  if (payload.form_started_at !== undefined) {
    if (typeof payload.form_started_at !== "number" || !Number.isFinite(payload.form_started_at)) {
      return reply(400, { success: false, error: "Invalid form timing metadata." });
    }
    const elapsed = Date.now() - payload.form_started_at;
    if (elapsed < MIN_DWELL_MS || elapsed > MAX_DWELL_MS) {
      return reply(400, { success: false, error: "Please take a moment to review the form and try submitting again." });
    }
  }
  const recipient = Object.hasOwn(RECIPIENTS, data.inquiry_type) ? RECIPIENTS[data.inquiry_type] : null;
  if (!recipient || !data.name || !data.subject || !data.message ||
      !isValidEmail(data.email) ||
      /[\r\n\x00]/.test(data.name + data.position + data.email + data.company + data.subject)) {
    return reply(400, { success: false, error: "Enter your name, a valid email, a destination, subject, and message." });
  }
  const emailDomain = data.email.split("@")[1].toLowerCase();
  if (matchesDomainSet(emailDomain, DISPOSABLE_EMAIL_DOMAINS)) {
    return reply(400, {
      success: false,
      error: `Disposable email domains are not accepted. Please use a valid email address or contact ${recipient} directly.`,
    });
  }
  if (hasSpamLinks(data.name, 0) || hasSpamLinks(data.position, 0) ||
      hasSpamLinks(data.company, 0) || hasSpamLinks(data.subject, 0) ||
      hasSpamLinks(data.message, 2)) {
    return reply(400, {
      success: false,
      error: "Links and markup are not permitted in header fields or in excess inside the message.",
    });
  }
  if (data.inquiry_type === "evaluation") {
    if (!data.company || !data.position) {
      return reply(400, { success: false, error: "Enter your company name and your position or title." });
    }
    if (!data.target_os || !data.protocols) {
      return reply(400, { success: false, error: "Select at least one target Windows OS and one USB networking protocol." });
    }
    if (matchesDomainSet(emailDomain, FREE_WEBMAIL_DOMAINS)) {
      return reply(400, {
        success: false,
        error: "OEM evaluation requests require a corporate or organizational email address (not a free webmail provider). Please use your company email or write to info@belcarra.com directly.",
      });
    }
    if (data.vid && !/^(?:0x)?[0-9a-f]{4}$/i.test(data.vid)) {
      return reply(400, { success: false, error: "Enter Vendor ID (VID) as a 4-digit hexadecimal value (for example, 15A2)." });
    }
    if (data.pid && !/^(?:0x)?[0-9a-f]{4}$/i.test(data.pid)) {
      return reply(400, { success: false, error: "Enter Product ID (PID) as a 4-digit hexadecimal value (for example, 0054)." });
    }
    if (data.dhcp_subnet && !data.dhcp_choice.toLowerCase().startsWith("disabled") && !isValidIpv4Subnet(data.dhcp_subnet)) {
      return reply(400, { success: false, error: "Enter a valid IPv4 address for the DHCP subnetwork (for example, 169.254.1.1)." });
    }
  }

  const rateLimited = await checkRateLimits(request, env, recipient);
  if (rateLimited) return rateLimited;

  const unavailable = () => reply(503, {
    success: false,
    error: `Your message was not sent. Please email ${recipient} directly or try again later. Your text remains in the form.`,
  });

  if (env.TURNSTILE_SECRET_KEY) {
    const turnstile = await verifyTurnstile(data.cf_turnstile_response, request, env.TURNSTILE_SECRET_KEY);
    if (!turnstile.ok) {
      return turnstile.status === 503
        ? unavailable()
        : reply(turnstile.status, { success: false, error: turnstile.error });
    }
  }

  if (!env.SENDING_EMAIL_ADDRESS || !env.EMAIL) {
    return unavailable();
  }

  const rawCountry = request.headers.get("CF-IPCountry")?.trim().toUpperCase() || "";
  const originCountry = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : "Not provided";

  let emailSubject;
  let emailText;
  if (data.inquiry_type === "evaluation") {
    emailSubject = `[Belcarra Evaluation Request] ${data.company ? data.company + " — " : ""}${data.subject}`;
    emailText = [
      "BELCARRA USBLAN OEM EVALUATION DRIVER REQUEST",
      "=============================================",
      `Contact Name:   ${data.name}`,
      `Position:       ${data.position}`,
      `Business Email: ${data.email}`,
      `Company / OEM:  ${data.company}`,
      `Origin Country: ${originCountry}`,
      "",
      "TARGET PLATFORM & PROTOCOLS:",
      `- Target OS:     ${data.target_os || "Not specified"}`,
      `- Protocols:     ${data.protocols || "Not specified"}`,
      "",
      "USB HARDWARE IDENTIFIERS (VID / PID):",
      `- VID/PID Mode:  ${data.vid_choice || "Not specified"}`,
      `- Vendor ID:     ${data.vid || "N/A"}`,
      `- Product ID:    ${data.pid || "N/A"}`,
      "",
      "DHCP CONFIGURATION:",
      `- DHCP Service:  ${data.dhcp_choice || "Not specified"}`,
      `- Subnetwork:    ${data.dhcp_subnet || "169.254.1.1 (default)"}`,
      "",
      "PROJECT & HARDWARE DETAILS:",
      data.message,
    ].join("\n");
  } else if (data.inquiry_type === "security") {
    emailSubject = `[Belcarra Security] ${data.subject}`;
    emailText = `Name: ${data.name}\nEmail: ${data.email}\nCompany: ${data.company || "Not provided"}\nOrigin Country: ${originCountry}\n\n${data.message}`;
  } else {
    emailSubject = `[Belcarra Info] ${data.subject}`;
    emailText = `Name: ${data.name}\nEmail: ${data.email}\nCompany: ${data.company || "Not provided"}\nOrigin Country: ${originCountry}\n\n${data.message}`;
  }

  const email = {
    from: { email: env.SENDING_EMAIL_ADDRESS, name: "Belcarra Website" },
    to: [{ email: recipient }],
    replyTo: { email: data.email, name: data.name },
    subject: emailSubject,
    text: emailText,
  };
  try {
    await env.EMAIL.send(email);
    return reply(200, { success: true, message: `Thank you. Your request has been accepted for delivery to ${recipient}.` });
  } catch {
    console.error("Contact email delivery failed", { department: data.inquiry_type });
    return unavailable();
  }
}
