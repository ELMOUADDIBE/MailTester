// ─────────────────────────────────────────────────────────────────────────────
// MailTester — serveur local pour tester l'envoi d'emails via SMTP
// Express + Nodemailer. Inclut : envoi/vérification SMTP, analyse DNS
// (SPF/DKIM/DMARC/MX) et historique des envois.
// ─────────────────────────────────────────────────────────────────────────────
require("dotenv").config();
const path = require("path");
const fs = require("fs");
const dns = require("dns").promises;
const express = require("express");
const nodemailer = require("nodemailer");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// ── Historique (persisté dans history.json, 100 derniers) ───────────────────
// HISTORY_FILE est configurable pour pointer vers un volume Docker persistant.
const HISTORY_FILE = process.env.HISTORY_FILE || path.join(__dirname, "history.json");
function loadHistory() {
  try { return JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8")); } catch { return []; }
}
function saveHistory() {
  try { fs.writeFileSync(HISTORY_FILE, JSON.stringify(history.slice(0, 100), null, 2)); } catch { /* ignore */ }
}
let history = loadHistory();
function record(entry) {
  history.unshift({ id: Date.now() + "-" + Math.random().toString(36).slice(2, 7), at: new Date().toISOString(), ...entry });
  history = history.slice(0, 100);
  saveHistory();
}

// ── Port par défaut déduit du chiffrement (port et chiffrement vont de pair) ──
const PORT_BY_ENCRYPTION = { starttls: 587, ssl: 465, none: 25 };
function portFor(encryption) {
  return PORT_BY_ENCRYPTION[encryption] || 587;
}

// ── Transporteur Nodemailer ─────────────────────────────────────────────────
function buildTransport(cfg) {
  const encryption = cfg.encryption || "starttls";
  const port = Number(cfg.port) || portFor(encryption);
  return nodemailer.createTransport({
    host: cfg.host,
    port,
    secure: encryption === "ssl",            // 465 = TLS implicite
    requireTLS: encryption === "starttls",   // 587 = STARTTLS
    auth: cfg.user || cfg.pass ? { user: cfg.user, pass: cfg.pass } : undefined,
    tls: { rejectUnauthorized: cfg.allowSelfSigned ? false : true },
    connectionTimeout: 15000,
    greetingTimeout: 10000,
  });
}

function mergeWithEnv(body) {
  const encryption = body.encryption || process.env.SMTP_ENCRYPTION || "starttls";
  return {
    host: body.host || process.env.SMTP_HOST,
    port: body.port || process.env.SMTP_PORT || portFor(encryption),
    encryption,
    user: body.user || process.env.SMTP_USER,
    pass: body.pass ? body.pass : process.env.SMTP_PASS,
    allowSelfSigned: Boolean(body.allowSelfSigned),
    from: body.from || process.env.SMTP_FROM || process.env.SMTP_USER,
    fromName: body.fromName || process.env.SMTP_FROM_NAME || "MailTester",
  };
}

// ── Config par défaut (préremplit le formulaire, sans le mot de passe) ───────
app.get("/api/config", (req, res) => {
  res.json({
    host: process.env.SMTP_HOST || "",
    port: process.env.SMTP_PORT || "587",
    encryption: process.env.SMTP_ENCRYPTION || "starttls",
    user: process.env.SMTP_USER || "",
    hasPassword: Boolean(process.env.SMTP_PASS),
    from: process.env.SMTP_FROM || process.env.SMTP_USER || "",
    fromName: process.env.SMTP_FROM_NAME || "MailTester",
  });
});

// ── Vérifier la connexion / l'authentification (sans envoi) ──────────────────
app.post("/api/verify", async (req, res) => {
  const cfg = mergeWithEnv(req.body);
  if (!cfg.host) return res.status(400).json({ ok: false, error: "Host SMTP manquant." });
  try {
    await buildTransport(cfg).verify();
    res.json({ ok: true, message: `Connexion OK à ${cfg.host}:${cfg.port} (${cfg.encryption}).` });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ── Envoyer un email de test ─────────────────────────────────────────────────
app.post("/api/send", async (req, res) => {
  const cfg = mergeWithEnv(req.body);
  const { to, subject, text } = req.body;
  if (!cfg.host) return res.status(400).json({ ok: false, error: "Host SMTP manquant." });
  if (!to) return res.status(400).json({ ok: false, error: "Destinataire (To) manquant." });

  const base = { host: cfg.host, port: cfg.port, encryption: cfg.encryption, from: cfg.from, to, subject: subject || "Test MailTester" };
  const body = text || "Ceci est un email de test envoyé depuis MailTester.";

  try {
    const info = await buildTransport(cfg).sendMail({
      from: cfg.fromName ? `"${cfg.fromName}" <${cfg.from}>` : cfg.from,
      to,
      subject: base.subject,
      text: body,
      html: `<p>${body.replace(/\n/g, "<br>")}</p><hr><small>Envoyé via ${cfg.host}:${cfg.port} (${cfg.encryption}) — MailTester</small>`,
    });
    record({ ...base, status: "sent", messageId: info.messageId, response: info.response, accepted: info.accepted, rejected: info.rejected });
    res.json({ ok: true, messageId: info.messageId, response: info.response, accepted: info.accepted, rejected: info.rejected });
  } catch (err) {
    record({ ...base, status: "failed", error: err.message });
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ── Analyse DNS : IP / NS / SPF / DKIM / DMARC / MX ──────────────────────────
async function txtRecords(name) {
  try { return (await dns.resolveTxt(name)).map((p) => p.join("")); } catch { return []; }
}
async function resolveSafe(fn) {
  try { return await fn(); } catch { return []; }
}
// Enrichit une IP via ip-api.com (gratuit, sans clé) : pays, FAI/orga, ASN, reverse.
async function ipInfo(ip) {
  try {
    const r = await fetch(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,city,isp,org,as,reverse,query`, { signal: AbortSignal.timeout(5000) });
    const d = await r.json();
    if (d.status !== "success") return { ip };
    return { ip: d.query, country: d.country, city: d.city, isp: d.isp, org: d.org, as: d.as, reverse: d.reverse };
  } catch { return { ip }; }
}

app.get("/api/dns", async (req, res) => {
  const domain = (req.query.domain || "").trim().toLowerCase();
  const selector = (req.query.selector || "").trim();
  if (!domain) return res.status(400).json({ ok: false, error: "Domaine manquant." });

  const out = { ok: true, domain, selector };

  // Adresses IP (A / AAAA) + détails de la 1ʳᵉ IPv4
  out.a = await resolveSafe(() => dns.resolve4(domain));
  out.aaaa = await resolveSafe(() => dns.resolve6(domain));
  out.ipInfo = out.a.length ? await ipInfo(out.a[0]) : null;

  // Serveurs de noms (NS)
  out.ns = await resolveSafe(() => dns.resolveNs(domain));

  // MX
  try { out.mx = (await dns.resolveMx(domain)).sort((a, b) => a.priority - b.priority); }
  catch { out.mx = []; }

  // SPF
  const rootTxt = await txtRecords(domain);
  out.spf = rootTxt.find((r) => r.toLowerCase().startsWith("v=spf1")) || null;

  // DMARC
  const dmarcTxt = await txtRecords("_dmarc." + domain);
  out.dmarc = dmarcTxt.find((r) => r.toLowerCase().startsWith("v=dmarc1")) || null;

  // DKIM (selector._domainkey) — TXT direct ou CNAME (cas Office 365)
  out.dkim = null;
  out.dkimCname = null;
  if (selector) {
    const dkimHost = `${selector}._domainkey.${domain}`;
    const dkimTxt = await txtRecords(dkimHost);
    out.dkim = dkimTxt.find((r) => /v=dkim1|p=/i.test(r)) || (dkimTxt[0] || null);
    if (!out.dkim) {
      try { out.dkimCname = (await dns.resolveCname(dkimHost)).join(", "); } catch { /* none */ }
    }
  }

  res.json(out);
});

// ── Historique ───────────────────────────────────────────────────────────────
app.get("/api/history", (req, res) => res.json(history));
app.delete("/api/history", (req, res) => { history = []; saveHistory(); res.json({ ok: true }); });

app.listen(PORT, () => console.log(`\n  MailTester → http://localhost:${PORT}\n`));
