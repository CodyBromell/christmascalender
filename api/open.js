// POST /api/open  { door, preview?, day? }  →  { prize, code }
//
// Each door has a set gift (DOOR_GIFT, from the "Final List" Order column). The server
// only hands out a door's gift and code while that door is open, so future doors' codes
// never ship in the page.
// Opening a door does NOT use up stock: per the T&Cs, gifts are allocated when a
// qualifying order is placed. If a database is connected, each open is logged in
// xmas_opens (door, gift, time) for reporting.
//
// Vercel environment variables (Settings → Environment Variables):
//   PRIZE_CODES   The 12 discount codes, comma-separated, in GIFT order (DAYS in index.html,
//                 not door order): de-icer, screenwash, beanie, gloves, allen keys, ornaments,
//                 spirit level, Xbox, hand warmers, screwdriver, blanket, socket set.
//   DATABASE_URL  Optional Postgres connection string, for the open log.
//   PREVIEW_KEY   Optional; defaults to the page's preview key.
const postgres = require("postgres");

const PRIZES = 12;
const DEFAULT_PREVIEW_KEY = "xmas26";
// Gift behind each door (index into DAYS / PRIZE_CODES), doors 1–12 in order:
// ornaments, Xbox Game Pass Ultimate (1 month), beanie, hand warmers, MotoGP screwdriver, heated blanket,
// socket set, allen keys, spirit level, gloves, de-icer, screenwash.
const DOOR_GIFT = [5, 7, 2, 8, 9, 10, 11, 4, 6, 3, 0, 1];

let sql = null;
function db() {
  if (!process.env.DATABASE_URL) return null;
  if (!sql) {
    sql = postgres(process.env.DATABASE_URL, {
      ssl: process.env.DATABASE_SSL === "disable" ? false : "require",
      max: 1, prepare: false, idle_timeout: 20
    });
  }
  return sql;
}

let ready = null;
function setup(db) {
  if (!ready) {
    ready = db`create table if not exists xmas_opens (
      id bigserial primary key, door int not null, prize int not null, opened_at timestamptz not null default now())`
      .then(() => {}).catch(err => { ready = null; throw err; });
  }
  return ready;
}

// Today's date in the UK as a December 2026 day number (1–24 during the calendar).
function ukCalDay(nowMs) {
  const p = {};
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "numeric", day: "numeric" })
    .formatToParts(new Date(nowMs)).forEach(x => { p[x.type] = +x.value; });
  return Math.round((Date.UTC(p.year, p.month - 1, p.day) - Date.UTC(2026, 11, 1)) / 86400000) + 1;
}

// Fallback codes (gift order, reversed + base64) for when PRIZE_CODES isn't set in Vercel.
// PRIZE_CODES always wins if it's set.
const FALLBACK_CODES = ["UkVDSUVEU0FNWA==","SFNBV05FRVJDU1NBTVg=","RUlOQUVCU0FNWA==","U0VWT0xHU0FNWA==","WUVLTkVMTEFTQU1Y","Tk9JVEFST0NFRFNBTVg=","TEVWRUxUSVJJUFNTQU1Y","Q0dYT0JYU0FNWA==","UkVNUkFXRE5BSFNBTVg=","UkVWSVJEV0VSQ1NTQU1Y","VEVLTkFMQlNBTVg=","VEVTSENORVJXS0NPU1NBTVg="];

function codeFor(prize) {
  const list = (process.env.PRIZE_CODES || "").split(",").map(c => c.trim());
  if (list[prize]) return list[prize];
  const enc = FALLBACK_CODES[prize];
  return enc ? Buffer.from(enc, "base64").toString("utf8").split("").reverse().join("") : null;
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ error: "method" }); }

  let body = req.body || {};
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const door = parseInt(body.door, 10);
  if (!(door >= 1 && door <= PRIZES)) return res.status(400).json({ error: "door" });

  // Door n is open on 2n−1 and 2n December. The team can preview other dates with the key.
  let day = ukCalDay(Date.now());
  const previewKey = process.env.PREVIEW_KEY || DEFAULT_PREVIEW_KEY;
  if (body.preview === previewKey && Number.isFinite(Number(body.day))) day = Number(body.day);
  if (day < 2 * door - 1 || day > 2 * door) return res.status(403).json({ error: "closed" });

  const prize = DOOR_GIFT[door - 1];
  const s = db();
  if (s) {
    try { await setup(s); await s`insert into xmas_opens (door, prize) values (${door}, ${prize})`; }
    catch (err) { console.error("open log failed", err); }   // logging must never block the reveal
  }
  return res.status(200).json({ prize, code: codeFor(prize) });
};

module.exports.DOOR_GIFT = DOOR_GIFT;   // exposed for tests
