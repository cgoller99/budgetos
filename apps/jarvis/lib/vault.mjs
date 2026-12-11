const FIELDS = {
  postal: [8, 200],
  inbox: [6, 120],
  fromEmail: [6, 120],
  composioKey: [8, 200],
  shopifyToken: [8, 200],
  supplierCost: [1, 40],
  shippingCost: [1, 40],
  supplierUrl: [12, 300],
  buxmeSource: [12, 300],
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
    JARVIS_DRIVENEST_COST: pick(env.JARVIS_DRIVENEST_COST, saved.supplierCost),
    JARVIS_DRIVENEST_SHIPPING: pick(env.JARVIS_DRIVENEST_SHIPPING, saved.shippingCost),
    JARVIS_DRIVENEST_SUPPLIER_URL: pick(env.JARVIS_DRIVENEST_SUPPLIER_URL, saved.supplierUrl),
    JARVIS_BUXME_SOURCE: pick(env.JARVIS_BUXME_SOURCE, saved.buxmeSource),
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
    if ((key === "supplierCost" || key === "shippingCost") && !/^\d+(\.\d{1,2})?$/.test(value)) {
      throw Object.assign(new Error("Cost and shipping must be dollar amounts like 49.00."), { status: 400 });
    }
    if ((key === "supplierUrl" || key === "buxmeSource") && !/^https:\/\/\S+$/.test(value)) {
      throw Object.assign(new Error("That address must be a public https URL. It was not saved."), { status: 400 });
    }
    next[key] = value;
  }
  return next;
}

const LINKS = {
  vercel: "https://vercel.com/cgoller99s-projects/budgetos/settings/environment-variables",
  shopify: "https://admin.shopify.com/store/unungx-1m/settings/apps/development",
  shopifyApps: "https://admin.shopify.com/store/unungx-1m/settings/apps",
  twilio: "https://console.twilio.com/",
  twilioKeys: "https://console.twilio.com/us1/account/keys-credentials/api-keys",
  twilioNumbers: "https://console.twilio.com/us1/develop/phone-numbers/manage/incoming",
  composio: "https://app.composio.dev/",
  composioAuth: "https://app.composio.dev/auth_apps",
  resend: "https://resend.com/domains",
};

export function ownerChecklist() {
  return [
    { id: "postal", title: "Postal address", url: LINKS.vercel, instruction: "In Jarvis Settings, enter the street address on the Postal step and save it there. The same value can be Production JARVIS_POSTAL_ADDRESS on the budgetos environment page. Do not paste it into chat. Leave JARVIS_DAILY_SPEND_CENTS and JARVIS_MONTHLY_SPEND_CENTS unset." },
    { id: "inbox", title: "Agency inbox", url: LINKS.composioAuth, instruction: "Authorize Gmail in Composio and save that key in Settings, or save the one agency inbox and From email. Environment names are COMPOSIO_API_KEY, JARVIS_AGENCY_INBOX, and RESEND_FROM_EMAIL. Resend is already connected." },
    { id: "shopify", title: "DriveNest Shopify and supplier cost", url: LINKS.shopify, instruction: "Install the custom app for unungx-1m, then save the Admin API token, the delivered cost, the shipping you already pay, and a public supplier page in Settings. Environment names are SHOPIFY_ADMIN_TOKEN, JARVIS_DRIVENEST_COST, JARVIS_DRIVENEST_SHIPPING, and JARVIS_DRIVENEST_SUPPLIER_URL. Do not buy inventory." },
    { id: "buxme", title: "Buxme source URL", url: "https://buxme.co/jarvis", instruction: "If a footage or screenshot URL already exists, save it as JARVIS_BUXME_SOURCE. No publisher is connected, so no video is posted. Do not buy a publisher." },
    { id: "twilio", title: "Owner call line", url: LINKS.twilioKeys, instruction: "Only if the Twilio account already exists, save the account SID, auth token, Twilio number, and verified owner phone in Settings. Calls go only to that verified number, from 8 AM to 9 PM ET, after an approved deal is accepted. Do not buy a Twilio account." },
    { id: "hosted", title: "Hosted clock and gateway", url: LINKS.vercel, instruction: "Confirm Production CRON_SECRET and the AI Gateway OIDC connection exist. Do not reveal either value. The ceilings stay $3 per day and $30 per month." },
    { id: "builds", title: "Extra Vercel projects", url: "https://vercel.com/cgoller99s-projects/budgetos/settings/git", instruction: "Leave the budgetos Git connection on. It is the buxme.co project. Disconnect Git only on budgetos-lskx and workspace if those copies should stop taking a build slot. Do not buy Vercel capacity." },
  ];
}

export function connectionGuide(env = {}, vault = {}) {
  const live = applyVault(env, vault);
  const set = value => Boolean(clean(value));
  const ready = {
    postal: set(live.JARVIS_POSTAL_ADDRESS),
    inbox: set(live.JARVIS_AGENCY_INBOX),
    fromEmail: set(live.RESEND_FROM_EMAIL),
    composio: set(live.COMPOSIO_API_KEY),
    shopify: set(live.SHOPIFY_ADMIN_TOKEN),
    twilio: [live.TWILIO_ACCOUNT_SID, live.TWILIO_AUTH_TOKEN, live.TWILIO_PHONE_NUMBER, live.JARVIS_VERIFIED_PHONE_NUMBER].every(set),
  };
  const steps = [
    {
      id: "postal",
      title: "Postal address",
      ready: ready.postal,
      mode: "form",
      missing: ready.postal ? "" : "A street address is required before any outreach email can leave.",
      authUrl: "",
      fields: ["postal"],
      note: "Enter it here. Nothing is purchased.",
    },
    {
      id: "gmail",
      title: "Agency inbox",
      ready: ready.composio || (ready.inbox && ready.fromEmail),
      mode: "oauth",
      missing: ready.composio || (ready.inbox && ready.fromEmail)
        ? ""
        : ready.inbox
          ? "Agency inbox is saved. Add the From email, or finish Composio Gmail OAuth, before replies can be read."
          : "Authorize Gmail through Composio, or save the agency inbox and From email. Replies stay unread until one path is complete.",
      authUrl: LINKS.composioAuth,
      fields: ["composioKey", "inbox", "fromEmail"],
      note: "Prefer Composio OAuth for Gmail. A paid plan is not required for this connection path.",
    },
    {
      id: "shopify",
      title: "DriveNest Shopify",
      ready: ready.shopify,
      mode: "oauth",
      missing: ready.shopify ? "" : "Open the Shopify custom app page for unungx-1m, install the app, then paste the Admin API access token here. A successful sourcing result also needs the delivered cost, shipping, and a public supplier page. No listing is published from this step.",
      authUrl: LINKS.shopify,
      fields: ["shopifyToken", "supplierCost", "shippingCost", "supplierUrl", "buxmeSource"],
      note: "Uses the free custom-app install page. Paste the Admin token, the delivered cost and shipping you already pay, and a public supplier page that shows availability. The Buxme field is a footage or screenshot URL you already have. Do not buy apps, inventory, or a publisher.",
    },
    {
      id: "twilio",
      title: "Owner call line",
      ready: ready.twilio,
      mode: "console",
      missing: ready.twilio ? "" : "Twilio account SID, auth token, Twilio number, and the verified owner phone are still missing. No prospect number is dialed.",
      authUrl: LINKS.twilioKeys,
      fields: ["twilioSid", "twilioToken", "twilioFrom", "verifiedPhone"],
      note: "Twilio has no owner OAuth for this use. Open the API keys and numbers pages, then save the four values here.",
    },
  ];
  const missing = steps.filter(step => !step.ready).map(step => ({ id: step.id, title: step.title, missing: step.missing, authUrl: step.authUrl }));
  const activation = {
    title: "Hosted autonomy (Actions)",
    vercelEnv: "https://vercel.com/cgoller99s-projects/budgetos/settings/environment-variables",
    actionsSecrets: "https://github.com/cgoller99/budgetos/settings/secrets/actions",
    workflow: "https://github.com/cgoller99/budgetos/actions/workflows/jarvis-autonomy-tick.yml",
    steps: [
      "On Vercel Environment Variables, confirm AI Gateway / OIDC is linked for Production so chat, neural British speech (fable), and the model router come online. Do not buy a new plan. The approved AI ceilings are $3 per day and $30 per month. Monthly alerts are $15, $25, and $28. Leave JARVIS_DAILY_SPEND_CENTS and JARVIS_MONTHLY_SPEND_CENTS unset. A higher value is ignored.",
      "Optional: set JARVIS_DAILY_REQUEST_CAP (defaults to 40 when a credential exists). Leave JARVIS_ENABLE_NEURAL_SPEECH unset (neural is on when the gateway is connected; set 0 only to force device voice).",
      "On the same Vercel page, confirm Production CRON_SECRET exists. The hosted tick sends it as a bearer token. Do not reveal it and do not paste it into chat. Copying it to the GitHub Actions secret of the same name is optional. The public GitHub schedule is only a backup and has not been firing every 15 minutes.",
      "Optional: Actions secret JARVIS_TICK_URL = https://buxme.co/api/cron/jarvis-priorities",
      "A manual Run workflow on Jarvis autonomy tick is optional. One successful GitHub run does not keep the assistant running.",
    ],
  };
  return { ready, steps, missing, links: LINKS, activation, checklist: ownerChecklist() };
}

export function publicIntegrations(env = {}, vault = {}) {
  const live = applyVault(env, vault);
  const guide = connectionGuide(env, vault);
  return {
    postal: clean(live.JARVIS_POSTAL_ADDRESS).slice(0, 200),
    ready: guide.ready,
    links: guide.links,
    activation: guide.activation,
    guide: {
      ready: guide.ready,
      steps: guide.steps.map(step => ({
        id: step.id,
        title: step.title,
        ready: step.ready,
        mode: step.mode,
        missing: step.missing,
        authUrl: step.authUrl,
        fields: step.fields,
        note: step.note,
      })),
      missing: guide.missing,
      activation: guide.activation,
      checklist: guide.checklist,
    },
  };
}
