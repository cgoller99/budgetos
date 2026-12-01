const FIELDS = {
  postal: [8, 200],
  inbox: [6, 120],
  fromEmail: [6, 120],
  composioKey: [8, 200],
  shopifyToken: [8, 200],
  twilioSid: [34, 34],
  twilioToken: [8, 80],
  twilioFrom: [8, 20],
  verifiedPhone: [8, 20],
};

function clean(value) {
  return String(value ?? "").replace(/[\r\n]/g, "").trim();
}

function pick(current, saved) {
  return clean(current) || clean(saved);
}

export function applyVault(env = {}, vault = {}) {
  const saved = vault && typeof vault === "object" ? vault : {};
  return {
    ...env,
    JARVIS_POSTAL_ADDRESS: pick(env.JARVIS_POSTAL_ADDRESS, saved.postal),
    JARVIS_AGENCY_INBOX: pick(env.JARVIS_AGENCY_INBOX, saved.inbox),
    RESEND_FROM_EMAIL: pick(env.RESEND_FROM_EMAIL || env.JARVIS_OUTREACH_FROM, saved.fromEmail),
    COMPOSIO_API_KEY: pick(env.COMPOSIO_API_KEY, saved.composioKey),
    SHOPIFY_ADMIN_TOKEN: pick(env.SHOPIFY_ADMIN_TOKEN, saved.shopifyToken),
    TWILIO_ACCOUNT_SID: pick(env.TWILIO_ACCOUNT_SID, saved.twilioSid),
    TWILIO_AUTH_TOKEN: pick(env.TWILIO_AUTH_TOKEN, saved.twilioToken),
    TWILIO_PHONE_NUMBER: pick(env.TWILIO_PHONE_NUMBER, saved.twilioFrom),
    JARVIS_VERIFIED_PHONE_NUMBER: pick(env.JARVIS_VERIFIED_PHONE_NUMBER, saved.verifiedPhone),
  };
}

export function saveVault(vault, body = {}) {
  const next = { ...(vault && typeof vault === "object" ? vault : {}) };
  for (const [key, [min, max]] of Object.entries(FIELDS)) {
    if (!Object.prototype.hasOwnProperty.call(body, key)) continue;
    const value = clean(body[key]);
    if (!value) continue;
    if (value.length < min || value.length > max) {
      throw Object.assign(new Error("One connection value was the wrong length and was not saved."), { status: 400 });
    }
    if ((key === "inbox" || key === "fromEmail") && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) {
      throw Object.assign(new Error("The email address was not saved."), { status: 400 });
    }
    if ((key === "twilioFrom" || key === "verifiedPhone") && !/^\+[1-9]\d{7,14}$/.test(value)) {
      throw Object.assign(new Error("The phone number must start with + and the country code. It was not saved."), { status: 400 });
    }
    if (key === "twilioSid" && !/^AC[0-9a-f]{32}$/i.test(value)) {
      throw Object.assign(new Error("The Twilio account SID was not saved."), { status: 400 });
    }
    next[key] = value;
  }
  return next;
}

export function publicIntegrations(env = {}, vault = {}) {
  const live = applyVault(env, vault);
  const set = value => Boolean(clean(value));
  return {
    postal: clean(live.JARVIS_POSTAL_ADDRESS).slice(0, 200),
    ready: {
      postal: set(live.JARVIS_POSTAL_ADDRESS),
      inbox: set(live.JARVIS_AGENCY_INBOX),
      fromEmail: set(live.RESEND_FROM_EMAIL),
      composio: set(live.COMPOSIO_API_KEY),
      shopify: set(live.SHOPIFY_ADMIN_TOKEN),
      twilio: [live.TWILIO_ACCOUNT_SID, live.TWILIO_AUTH_TOKEN, live.TWILIO_PHONE_NUMBER, live.JARVIS_VERIFIED_PHONE_NUMBER].every(set),
    },
    links: {
      vercel: "https://vercel.com/cgoller99s-projects/budgetos/settings/environment-variables",
      shopify: "https://admin.shopify.com/store/unungx-1m/settings/apps",
      twilio: "https://console.twilio.com/",
      composio: "https://app.composio.dev/",
      resend: "https://resend.com/domains",
    },
  };
}
