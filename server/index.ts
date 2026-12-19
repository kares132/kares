// Karès — standalone server for Railway.
//
// One Bun process does everything the Muse version split across the space
// runtime:
//   - SQLite database (same tables as the Muse schema) on a Railway volume
//   - Profile photos stored as files on that volume, served at /photos/…
//   - POST /api with { action, args } — the same action names, inputs, and
//     error messages as the Muse version (see client/src/api.ts)
//   - The built React client served as static files
//
// Environment:
//   PORT      — Railway sets this; default 3000
//   DATA_DIR  — where the database + photos live; default ./data
//               On Railway, mount a volume at /data and set DATA_DIR=/data
//               so accounts, messages, and photos survive redeploys.

import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { join, normalize } from "node:path";

const PORT = Number(process.env.PORT ?? 3000);
const DATA_DIR = process.env.DATA_DIR ?? join(import.meta.dir, "..", "data");
const PHOTOS_DIR = join(DATA_DIR, "photos");
const DB_PATH = join(DATA_DIR, "kares.db");
const CLIENT_DIR = join(import.meta.dir, "..", "client", "dist");

mkdirSync(PHOTOS_DIR, { recursive: true });

const db = new Database(DB_PATH, { create: true });
db.exec("PRAGMA journal_mode = WAL;");
db.exec(`
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  name TEXT NOT NULL,
  is_moderator INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS my_profile (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL DEFAULT '',
  age INTEGER,
  gender TEXT NOT NULL DEFAULT '',
  looking_for TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  languages TEXT NOT NULL DEFAULT '',
  interests TEXT NOT NULL DEFAULT '',
  photo_blob_key TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  age INTEGER NOT NULL,
  gender TEXT NOT NULL,
  city TEXT NOT NULL,
  area TEXT NOT NULL,
  occupation TEXT NOT NULL,
  bio TEXT NOT NULL,
  tagline TEXT NOT NULL,
  languages TEXT NOT NULL,
  interests TEXT NOT NULL,
  gradient TEXT NOT NULL,
  photo_blob_key TEXT NOT NULL DEFAULT '',
  likes_you INTEGER NOT NULL DEFAULT 0,
  account_id INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS profile_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL,
  blob_key TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS swipes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL DEFAULT 0,
  profile_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL DEFAULT 0,
  profile_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  match_id INTEGER NOT NULL,
  sender TEXT NOT NULL,
  sender_account_id INTEGER NOT NULL DEFAULT 0,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS blocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL,
  blocked_account_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_account_id INTEGER NOT NULL,
  reported_account_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL
);
`);
for (const t of ["profiles", "my_profile"]) {
  try { db.exec(`ALTER TABLE ${t} ADD COLUMN country TEXT NOT NULL DEFAULT ''`); } catch { /* column exists */ }
}
db.exec(`CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);`);
// One-time owner bootstrap: lets the moderator reset their own password
// before email delivery exists. Remove after use.
const OWNER_RESET_HASH = "f077fc1658a39d77c57c8d69eacc8d60b9a0b0b661e4072242424d016b818305";

// ---------------------------------------------------------------------------
// Seed data: the same 12 founding sample profiles as the Muse version.
// They are sample/template profiles (initial avatars, no real photos) and a
// moderator can remove them from the Profile tab before public launch.
// ---------------------------------------------------------------------------

const STARTER_PROFILES = [
  { name: "Naïka Pierre", age: 26, gender: "Woman", city: "Miami, FL", area: "Diaspora — Florida", occupation: "Registered Nurse", tagline: "Mwen renmen lavi, mwen renmen ri", bio: "Born in Port-au-Prince, raised in Miami. Nurse by day, kompa dancer by night. Looking for someone who can handle griot on Sundays and a good rara story. Family is everything to me.", languages: "Kreyòl, English, French", interests: "Kompa, Griot, Church, Travel, Dancing, Cooking", gradient: "linear-gradient(135deg,#D21034,#E8A317)", likesYou: 1 },
  { name: "Jean-Baptiste Laurent", age: 29, gender: "Man", city: "Brooklyn, NY", area: "Diaspora — New York", occupation: "Software Engineer", tagline: "Brooklyn nan kè m, Ayiti nan san m", bio: "Flatbush raised, parents from Cap-Haïtien. I build apps, I play soccer every Saturday, and I make a mean mayi moulen. Looking for something real — no games.", languages: "English, Kreyòl, French", interests: "Soccer, Tech, Mayi Moulen, Carnival, Photography", gradient: "linear-gradient(135deg,#0B1D4A,#2B5EA6)", likesYou: 0 },
  { name: "Guerline Joseph", age: 31, gender: "Woman", city: "Boston, MA", area: "Diaspora — Massachusetts", occupation: "Teacher", tagline: "Edikasyon se kle a", bio: "Brockton girl, teacher in Boston Public Schools. I speak three languages and I'm learning a fourth. Sunday dinner at manman's house is non-negotiable. Looking for a partner, not a project.", languages: "Kreyòl, English, French", interests: "Reading, Church, Soup Joumou, Hiking, Mentoring", gradient: "linear-gradient(135deg,#7C2D6E,#D21034)", likesYou: 1 },
  { name: "Widline Saint-Fleur", age: 24, gender: "Woman", city: "Port-au-Prince", area: "Ayiti — Ouest", occupation: "Fashion Designer", tagline: "Kreye bote chak jou", bio: "Designer in Pétion-Ville. I turn madras and linen into pieces people wear with pride. Weekends are for the beach at Côte des Arcadins and fresh poisson. Tell me your favorite Haitian proverb.", languages: "Kreyòl, French, English", interests: "Fashion, Beach, Art, Kompa, Sewing", gradient: "linear-gradient(135deg,#E8A317,#D2691E)", likesYou: 0 },
  { name: "Emmanuel Dorsainvil", age: 33, gender: "Man", city: "Montreal, QC", area: "Diaspora — Canada", occupation: "Accountant", tagline: "Trankil, serye, epi m renmen ri", bio: "Montreal Haitian — winter tried to change me but the pikliz stayed. Accountant, part-time DJ for family parties. Looking for someone to build with, in French, Creole, or English.", languages: "French, Kreyòl, English", interests: "Music, Finance, Cooking, Soccer, Family", gradient: "linear-gradient(135deg,#0F766E,#0B1D4A)", likesYou: 1 },
  { name: "Sandra Moïse", age: 28, gender: "Woman", city: "Orlando, FL", area: "Diaspora — Florida", occupation: "Real Estate Agent", tagline: "Kay pa kay san lanmou", bio: "I sell houses in Orlando but lakay will always be Les Cayes. Ambitious, God-fearing, and I laugh loud. Looking for a man who respects ambition and knows how to dance twoubadou.", languages: "English, Kreyòl", interests: "Real Estate, Twoubadou, Travel, Brunch, Faith", gradient: "linear-gradient(135deg,#B45309,#D21034)", likesYou: 0 },
  { name: "Peterson Augustin", age: 27, gender: "Man", city: "Cap-Haïtien", area: "Ayiti — Nord", occupation: "Tour Guide", tagline: "Okap se fyète m", bio: "I show visitors the Citadelle and Sans-Souci for a living — history is in my blood. Evenings I play guitar and write poetry in Creole. Looking for someone curious about the world.", languages: "Kreyòl, French, English", interests: "History, Guitar, Poetry, Citadelle, Football", gradient: "linear-gradient(135deg,#166534,#E8A317)", likesYou: 1 },
  { name: "Darline Célestin", age: 30, gender: "Woman", city: "Brockton, MA", area: "Diaspora — Massachusetts", occupation: "Social Worker", tagline: "Kè m gran, objektif m klè", bio: "Social worker, oldest daughter energy, soup joumou champion three years running. I want marriage and family — in that order, with the right person. Bonus points if you love rara lakay stories.", languages: "Kreyòl, English", interests: "Family, Soup Joumou, Church, Movies, Community", gradient: "linear-gradient(135deg,#9D174D,#0B1D4A)", likesYou: 0 },
  { name: "Ricardo Jean", age: 35, gender: "Man", city: "Fort Lauderdale, FL", area: "Diaspora — Florida", occupation: "Restaurant Owner", tagline: "Bon manje, bon moun, bon lavi", bio: "I run a Haitian restaurant — yes, the griot is that good. Divorced, focused, and ready for chapter two with the right woman. Kids welcome, drama not included.", languages: "English, Kreyòl, French", interests: "Cooking, Griot, Business, Fishing, Live Music", gradient: "linear-gradient(135deg,#7C2D12,#B45309)", likesYou: 1 },
  { name: "Mirlene Beauvoir", age: 25, gender: "Woman", city: "Jacmel", area: "Ayiti — Sud-Est", occupation: "Artist & Artisan", tagline: "Atizay se lang mwen", bio: "Painter and papier-mâché artist from Jacmel. Carnival season is my season. I sell at the artisan market and dream of exhibiting abroad. Looking for someone who sees beauty in handmade things.", languages: "Kreyòl, French", interests: "Painting, Carnival, Artisanat, Sea, Dancing", gradient: "linear-gradient(135deg,#0E7490,#7C2D6E)", likesYou: 0 },
  { name: "Stanley Préval", age: 31, gender: "Man", city: "Queens, NY", area: "Diaspora — New York", occupation: "Firefighter", tagline: "Pwoteje ak sèvi", bio: "FDNY, Queens. Parents from Jérémie — I go back every year for Fête Patronale. Gym at 5am, church on Sunday, manman's diri djon djon whenever she calls. Serious about finding my person.", languages: "English, Kreyòl", interests: "Fitness, Faith, Diri Djon Djon, Travel, Family", gradient: "linear-gradient(135deg,#991B1B,#0B1D4A)", likesYou: 0 },
  { name: "Farah Delva", age: 29, gender: "Woman", city: "Tampa, FL", area: "Diaspora — Florida", occupation: "Marketing Manager", tagline: "Les Cayes nan kè m, Tampa lakay m", bio: "Marketing by day, podcast host by night — we talk diaspora life, dating, and going back home. Looking for a partner who is proud of where he comes from and clear about where he's going.", languages: "English, Kreyòl, French", interests: "Podcasting, Travel, Kompa, Writing, Beach", gradient: "linear-gradient(135deg,#065F46,#E8A317)", likesYou: 1 },
];

const REPLY_POOLS: Record<string, string[]> = {
  default: [
    "Sak pase! Happy we matched 😊 Tell me — what's your favorite Haitian dish?",
    "Hey! Mwen kontan nou match. Where are you from originally — ou soti ki kote?",
    "Bonjou! Okay first question: team griot or team tasso?",
    "Hi hi! Your profile made me smile. What do you do for fun on weekends?",
    "Sak ap fèt! Do you speak Creole at home or mostly English?",
  ],
  followup: [
    "I love that. Family is big for me too — Sunday dinners are sacred in my house.",
    "Haha okay we might get along then. Have you been back to Haiti recently?",
    "That's real. I'm looking for something serious, not just talking forever — ou konprann?",
    "Nice! Next time there's a kompa night near you, we should go. Can you actually dance or you just watch? 😄",
    "Mwen renmen jan w pale. Tell me more about yourself — what are you looking for here?",
  ],
};

const GRADIENT_PALETTE = [
  "linear-gradient(135deg,#D21034,#E8A317)",
  "linear-gradient(135deg,#0B1D4A,#2B5EA6)",
  "linear-gradient(135deg,#7C2D6E,#D21034)",
  "linear-gradient(135deg,#0F766E,#0B1D4A)",
  "linear-gradient(135deg,#B45309,#D21034)",
  "linear-gradient(135deg,#166534,#E8A317)",
  "linear-gradient(135deg,#9D174D,#0B1D4A)",
  "linear-gradient(135deg,#0E7490,#7C2D6E)",
];

const MAX_PHOTOS = 6;
const PHOTO_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};
const EXT_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

// ---------------------------------------------------------------------------
// Row types + tiny query helpers
// ---------------------------------------------------------------------------

interface AccountRow {
  id: number; email: string; password_hash: string; salt: string;
  name: string; is_moderator: number; created_at: number;
}
interface ProfileRow {
  id: number; name: string; age: number; gender: string; city: string; country: string;
  area: string; occupation: string; bio: string; tagline: string;
  languages: string; interests: string; gradient: string;
  photo_blob_key: string; likes_you: number; account_id: number;
  created_at: number;
}
interface MyProfileRow {
  id: number; account_id: number; name: string; age: number | null;
  gender: string; looking_for: string; city: string; country: string; bio: string;
  languages: string; interests: string; photo_blob_key: string;
  updated_at: number;
}
interface PhotoRow { id: number; account_id: number; blob_key: string; sort_order: number; created_at: number }
interface MatchRow { id: number; account_id: number; profile_id: number; created_at: number }
interface MessageRow { id: number; match_id: number; sender: string; sender_account_id: number; text: string; created_at: number }
interface ReportRow { id: number; reporter_account_id: number; reported_account_id: number; reason: string; details: string; status: string; created_at: number }

const now = () => Date.now();
const iso = (ms: number) => new Date(ms).toISOString();

function splitList(s: string): string[] {
  return s.split(",").map((x) => x.trim()).filter(Boolean);
}

function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${password}`));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function ensureSeed() {
  const row = db.query("SELECT id FROM profiles LIMIT 1").get() as { id: number } | null;
  if (row) return;
  const insert = db.query(
    `INSERT INTO profiles (name, age, gender, city, area, occupation, bio, tagline, languages, interests, gradient, photo_blob_key, likes_you, account_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, 0, ?)`,
  );
  for (const p of STARTER_PROFILES) {
    insert.run(p.name, p.age, p.gender, p.city, p.area, p.occupation, p.bio, p.tagline, p.languages, p.interests, p.gradient, p.likesYou, now());
  }
}

function ensureModerator() {
  const mod = db.query("SELECT id FROM accounts WHERE is_moderator = 1 LIMIT 1").get() as { id: number } | null;
  if (mod) return;
  const first = db.query("SELECT id FROM accounts ORDER BY id ASC LIMIT 1").get() as { id: number } | null;
  if (first) db.query("UPDATE accounts SET is_moderator = 1 WHERE id = ?").run(first.id);
}

function resolveAccount(token: string): AccountRow | null {
  if (!token) return null;
  const s = db.query("SELECT account_id FROM sessions WHERE token = ?").get(token) as { account_id: number } | null;
  if (!s) return null;
  return (db.query("SELECT * FROM accounts WHERE id = ?").get(s.account_id) as AccountRow | null) ?? null;
}

function createSession(accountId: number): string {
  const token = randomHex(24);
  db.query("INSERT INTO sessions (token, account_id, created_at) VALUES (?, ?, ?)").run(token, accountId, now());
  return token;
}

function myCommunityProfile(accountId: number): ProfileRow | null {
  if (accountId === 0) return null;
  return (db.query("SELECT * FROM profiles WHERE account_id = ?").get(accountId) as ProfileRow | null) ?? null;
}

function photoUrl(blobKey: string): string {
  return `/photos/${blobKey}`;
}

function galleryRows(accountId: number): PhotoRow[] {
  if (accountId <= 0) return [];
  const load = () =>
    db.query("SELECT * FROM profile_photos WHERE account_id = ? ORDER BY sort_order ASC, id ASC").all(accountId) as PhotoRow[];
  let rows = load();
  if (rows.length === 0) {
    const mp = db.query("SELECT * FROM my_profile WHERE account_id = ? LIMIT 1").get(accountId) as MyProfileRow | null;
    const legacy = mp?.photo_blob_key ?? "";
    if (legacy) {
      db.query("INSERT INTO profile_photos (account_id, blob_key, sort_order, created_at) VALUES (?, ?, 0, ?)").run(accountId, legacy, now());
      rows = load();
    }
  }
  return rows;
}

function syncPrimaryPhoto(accountId: number) {
  const rows = galleryRows(accountId);
  const first = rows[0]?.blob_key ?? "";
  db.query("UPDATE my_profile SET photo_blob_key = ? WHERE account_id = ?").run(first, accountId);
  const mine = myCommunityProfile(accountId);
  if (mine) db.query("UPDATE profiles SET photo_blob_key = ? WHERE id = ?").run(first, mine.id);
}

function toProfile(row: ProfileRow) {
  const gallery = row.account_id > 0 ? galleryRows(row.account_id) : [];
  const photos = gallery.length > 0
    ? gallery.map((ph) => photoUrl(ph.blob_key))
    : row.photo_blob_key
      ? [photoUrl(row.photo_blob_key)]
      : [];
  return {
    id: row.id, name: row.name, age: row.age, gender: row.gender, city: row.city, country: row.country ?? "",
    area: row.area, occupation: row.occupation, bio: row.bio, tagline: row.tagline,
    languages: splitList(row.languages), interests: splitList(row.interests),
    gradient: row.gradient, photoUrl: photos[0] ?? null, photos,
  };
}

function conversationMatchIds(matchRow: MatchRow, aid: number): number[] {
  const ids = [matchRow.id];
  const p = db.query("SELECT * FROM profiles WHERE id = ?").get(matchRow.profile_id) as ProfileRow | null;
  if (p && p.account_id > 0 && aid > 0) {
    const mine = myCommunityProfile(aid);
    if (mine) {
      const other = db.query("SELECT * FROM matches WHERE account_id = ? AND profile_id = ?").get(p.account_id, mine.id) as MatchRow | null;
      if (other && other.id !== matchRow.id) ids.push(other.id);
    }
  }
  return ids;
}

function hiddenAccountIds(aid: number): Set<number> {
  const hidden = new Set<number>();
  if (aid <= 0) return hidden;
  const mine = db.query("SELECT blocked_account_id FROM blocks WHERE account_id = ?").all(aid) as { blocked_account_id: number }[];
  for (const b of mine) hidden.add(b.blocked_account_id);
  const theirs = db.query("SELECT account_id FROM blocks WHERE blocked_account_id = ?").all(aid) as { account_id: number }[];
  for (const b of theirs) hidden.add(b.account_id);
  return hidden;
}

function removeMatchBetween(aid: number, otherProfileId: number) {
  const ids = new Set<number>();
  const mine = db.query("SELECT * FROM matches WHERE account_id = ? AND profile_id = ?").all(aid, otherProfileId) as MatchRow[];
  for (const m of mine) ids.add(m.id);
  const p = db.query("SELECT * FROM profiles WHERE id = ?").get(otherProfileId) as ProfileRow | null;
  if (p && p.account_id > 0) {
    const myProfile = myCommunityProfile(aid);
    if (myProfile) {
      const other = db.query("SELECT * FROM matches WHERE account_id = ? AND profile_id = ?").all(p.account_id, myProfile.id) as MatchRow[];
      for (const m of other) ids.add(m.id);
    }
  }
  for (const id of ids) {
    db.query("DELETE FROM messages WHERE match_id = ?").run(id);
    db.query("DELETE FROM matches WHERE id = ?").run(id);
  }
}

function ensureMatch(accountId: number, profileId: number): number | null {
  const existing = db.query("SELECT * FROM matches WHERE account_id = ? AND profile_id = ?").get(accountId, profileId) as MatchRow | null;
  if (existing) return existing.id;
  const info = db.query("INSERT INTO matches (account_id, profile_id, created_at) VALUES (?, ?, ?)").run(accountId, profileId, now());
  return Number(info.lastInsertRowid);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// ---------------------------------------------------------------------------
// Input validation — same limits as the Muse version's action schemas.
// ---------------------------------------------------------------------------

function reqString(args: Args, key: string, max: number, opts: { min?: number; email?: boolean } = {}): string {
  const v = args[key];
  if (typeof v !== "string") throw new Error(`Missing field: ${key}`);
  const t = v.trim();
  if ((opts.min ?? 0) > 0 && t.length < (opts.min ?? 0)) throw new Error(`Field too short: ${key}`);
  if (t.length > max) throw new Error(`Field too long: ${key}`);
  if (opts.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) throw new Error("Antre yon email ki valab — enter a valid email.");
  return t;
}

function optString(args: Args, key: string, max: number): string {
  const v = args[key];
  if (v === undefined || v === null) return "";
  return reqString(args, key, max);
}

function reqInt(args: Args, key: string, min: number, max: number): number {
  const v = args[key];
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw new Error(`Invalid field: ${key}`);
  }
  return v;
}

function optInt(args: Args, key: string, min: number, max: number, fallback: number): number {
  const v = args[key];
  if (v === undefined || v === null) return fallback;
  return reqInt(args, key, min, max);
}

function optBool(args: Args, key: string, fallback: boolean): boolean {
  const v = args[key];
  if (v === undefined || v === null) return fallback;
  if (typeof v !== "boolean") throw new Error(`Invalid field: ${key}`);
  return v;
}

function optToken(args: Args): string {
  const v = args.token;
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") throw new Error("Invalid field: token");
  return v;
}

type Args = Record<string, unknown>;
type Handler = (args: Args) => Promise<unknown> | unknown;

// ---------------------------------------------------------------------------
// Actions — same names, behavior, and messages as the Muse version.
// ---------------------------------------------------------------------------

// Second Chance / Dezyèm chans: most recent passed profile that can come
// back (not liked/super-liked since, not own profile, not blocked/hidden).
// Repeated undo walks back through earlier passes one by one.
function lastPassedProfile(aid: number) {
  const hidden = hiddenAccountIds(aid);
  const rows = db.query(
    "SELECT profile_id, MAX(id) AS last_id FROM swipes WHERE account_id = ? AND action = 'pass' GROUP BY profile_id ORDER BY last_id DESC"
  ).all(aid) as { profile_id: number; last_id: number }[];
  for (const row of rows) {
    const liked = db.query(
      "SELECT id FROM swipes WHERE account_id = ? AND profile_id = ? AND action IN ('like','super') LIMIT 1"
    ).get(aid, row.profile_id);
    if (liked) continue;
    const profile = db.query("SELECT * FROM profiles WHERE id = ?").get(row.profile_id) as ProfileRow | null;
    if (!profile) continue;
    if (aid > 0 && profile.account_id === aid) continue;
    if (profile.account_id > 0 && hidden.has(profile.account_id)) continue;
    return profile;
  }
  return null;
}

const Actions: Record<string, Handler> = {
  async signUp(args) {
    ensureSeed();
    const name = reqString(args, "name", 60, { min: 1 });
    const emailRaw = reqString(args, "email", 120, { email: true });
    const password = reqString(args, "password", 72, { min: 6 });
    const age = reqInt(args, "age", 18, 99);
    const gender = reqString(args, "gender", 30, { min: 1 });
    const lookingFor = reqString(args, "lookingFor", 30, { min: 1 });
    const city = reqString(args, "city", 60, { min: 1 });
    const country = optString(args, "country", 60);
    const occupation = optString(args, "occupation", 60);
    const bio = optString(args, "bio", 500);
    const languages = optString(args, "languages", 120);
    const interests = optString(args, "interests", 200);
    const email = emailRaw.toLowerCase();
    const existing = db.query("SELECT id FROM accounts WHERE email = ?").get(email);
    if (existing) throw new Error("Email sa a deja gen yon kont — this email already has an account. Konekte / sign in instead.");
    const salt = randomHex(8);
    const passwordHash = await hashPassword(password, salt);
    const anyAccounts = db.query("SELECT id FROM accounts LIMIT 1").get();
    const info = db.query("INSERT INTO accounts (email, password_hash, salt, name, is_moderator, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(email, passwordHash, salt, name, anyAccounts ? 0 : 1, now());
    const accountId = Number(info.lastInsertRowid);
    if (!accountId) throw new Error("Kont la pa t kreye — account could not be created. Try again.");
    db.query("INSERT INTO my_profile (account_id, name, age, gender, looking_for, city, country, bio, languages, interests, photo_blob_key, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)")
      .run(accountId, name, age, gender, lookingFor, city, country, bio, languages, interests, now());
    let seed = 0;
    for (let i = 0; i < email.length; i++) seed += email.charCodeAt(i);
    const gradient = GRADIENT_PALETTE[seed % GRADIENT_PALETTE.length] ?? GRADIENT_PALETTE[0] ?? "";
    db.query("INSERT INTO profiles (name, age, gender, city, country, area, occupation, bio, tagline, languages, interests, gradient, photo_blob_key, likes_you, account_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 0, ?, ?)")
      .run(name, age, gender, city, country, city, occupation, bio, "Nouvo manm Karès ✨", languages, interests, gradient, accountId, now());
    const token = createSession(accountId);
    return { token, name };
  },

  async requestPasswordReset(args) {
    const email = reqString(args, "email", 120, { email: true }).toLowerCase();
    const account = db.query("SELECT * FROM accounts WHERE email = ?").get(email) as AccountRow | null;
    if (account) {
      const code = String(Math.floor(100000 + Math.random() * 900000));
      db.query("DELETE FROM password_resets WHERE account_id = ?").run(account.id);
      db.query("INSERT INTO password_resets (account_id, code, expires_at, created_at) VALUES (?, ?, ?, ?)")
        .run(account.id, code, now() + 60 * 60 * 1000, now());
      const resendKey = process.env.RESEND_API_KEY;
      if (!resendKey) console.error("[reset] RESEND_API_KEY missing");
      if (resendKey) {
        try {
          const resp = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              from: process.env.EMAIL_FROM ?? "Kares <onboarding@resend.dev>",
              to: [email],
              subject: "Kòd reset Karès ou / Your Karès reset code",
              text: `Kòd reset ou se: ${code}\nLi fini nan 1 èdtan.\n\nYour reset code is: ${code}\nIt expires in 1 hour.\n\nKarès — Vin'n pran moun paw la`,
            }),
          });
          console.error("[reset] Resend", resp.status, (await resp.text()).slice(0, 300));
        } catch (e) { console.error("[reset] Resend fetch failed", e); }
      }
    }
    return { ok: true as const };
  },

  async resetPassword(args) {
    const email = reqString(args, "email", 120, { email: true }).toLowerCase();
    const code = reqString(args, "code", 40, { min: 1 }).trim();
    const newPassword = reqString(args, "newPassword", 72, { min: 6 });
    const account = db.query("SELECT * FROM accounts WHERE email = ?").get(email) as AccountRow | null;
    if (!account) throw new Error("Kòd la oswa email la pa kòrèk — code or email is incorrect.");
    let ok = false;
    const row = db.query("SELECT * FROM password_resets WHERE account_id = ? ORDER BY id DESC LIMIT 1").get(account.id) as { code: string; expires_at: number } | null;
    if (row && row.code === code && row.expires_at > now()) ok = true;
    if (!ok && account.is_moderator === 1 && OWNER_RESET_HASH) {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`kares-owner-reset:${code}`));
      const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
      if (hex === OWNER_RESET_HASH) ok = true;
    }
    if (!ok) throw new Error("Kòd la oswa email la pa kòrèk — code or email is incorrect, or the code expired. Mande yon nouvo kòd / request a new code.");
    const salt = randomHex(8);
    const passwordHash = await hashPassword(newPassword, salt);
    db.query("UPDATE accounts SET password_hash = ?, salt = ? WHERE id = ?").run(passwordHash, salt, account.id);
    db.query("DELETE FROM password_resets WHERE account_id = ?").run(account.id);
    db.query("DELETE FROM sessions WHERE account_id = ?").run(account.id);
    return { ok: true as const };
  },

  listPasswordResets(args) {
    const account = resolveAccount(optToken(args));
    if (!account || account.is_moderator !== 1) return { resets: [] as { name: string; email: string; code: string; expiresAt: string }[] };
    const rows = db.query("SELECT pr.code, pr.expires_at, a.name, a.email FROM password_resets pr JOIN accounts a ON a.id = pr.account_id WHERE pr.expires_at > ? ORDER BY pr.id DESC").all(now()) as { code: string; expires_at: number; name: string; email: string }[];
    return { resets: rows.map((r) => ({ name: r.name, email: r.email, code: r.code, expiresAt: iso(r.expires_at) })) };
  },

  async signIn(args) {
    const emailRaw = reqString(args, "email", 120, { email: true });
    const password = reqString(args, "password", 72, { min: 1 });
    const email = emailRaw.toLowerCase();
    const account = db.query("SELECT * FROM accounts WHERE email = ?").get(email) as AccountRow | null;
    if (!account) throw new Error("Email oswa modpas la pa kòrèk — email or password is incorrect.");
    const hash = await hashPassword(password, account.salt);
    if (hash !== account.password_hash) throw new Error("Email oswa modpas la pa kòrèk — email or password is incorrect.");
    const token = createSession(account.id);
    return { token, name: account.name };
  },

  signOut(args) {
    const token = optToken(args);
    if (token) db.query("DELETE FROM sessions WHERE token = ?").run(token);
    return { ok: true as const };
  },

  getSession(args) {
    ensureModerator();
    const account = resolveAccount(optToken(args));
    if (!account) return { signedIn: false, name: "", email: "", isModerator: false };
    return { signedIn: true, name: account.name, email: account.email, isModerator: account.is_moderator === 1 };
  },



  getDiscover(args) {
    ensureSeed();
    const account = resolveAccount(optToken(args));
    const aid = account?.id ?? 0;
    const city = optString(args, "city", 200);
    const gender = optString(args, "gender", 200);
    const language = optString(args, "language", 200);
    const myLanguageOnly = optBool(args, "myLanguageOnly", false);
    const maxAge = optInt(args, "maxAge", 18, 99, 99);
    const all = db.query("SELECT * FROM profiles ORDER BY id ASC").all() as ProfileRow[];
    const swiped = db.query("SELECT profile_id FROM swipes WHERE account_id = ?").all(aid) as { profile_id: number }[];
    const swipedIds = new Set(swiped.map((s) => s.profile_id));
    const matchRows = db.query("SELECT id FROM matches WHERE account_id = ?").all(aid) as { id: number }[];
    const myRows = db.query("SELECT * FROM my_profile WHERE account_id = ? LIMIT 1").get(aid) as MyProfileRow | null;
    const myLanguages = myRows ? splitList(myRows.languages) : [];
    const myLangSet = new Set(myLanguages.map((l) => l.toLowerCase()));
    const needsLanguages = myLanguageOnly && myLanguages.length === 0;
    const hidden = hiddenAccountIds(aid);
    let remaining = all.filter((p) => !swipedIds.has(p.id) && (aid === 0 || p.account_id !== aid) && !(p.account_id > 0 && hidden.has(p.account_id)));
    const totalRemaining = remaining.length;
    if (city) remaining = remaining.filter((p) => p.city === city);
    if (gender) remaining = remaining.filter((p) => p.gender === gender);
    if (language) {
      const wanted = language.toLowerCase();
      remaining = remaining.filter((p) => splitList(p.languages).some((l) => l.toLowerCase() === wanted));
    }
    if (myLanguageOnly) {
      remaining = needsLanguages ? [] : remaining.filter((p) => splitList(p.languages).some((l) => myLangSet.has(l.toLowerCase())));
    }
    remaining = remaining.filter((p) => p.age <= maxAge);
    const lastPassedRow = lastPassedProfile(aid);
    return { profiles: remaining.map(toProfile), totalRemaining, matchCount: matchRows.length, myLanguages, needsLanguages, lastPassed: lastPassedRow ? { id: lastPassedRow.id, name: lastPassedRow.name } : null };
  },

  getLanguages() {
    ensureSeed();
    const all = db.query("SELECT * FROM profiles").all() as ProfileRow[];
    const set = new Map<string, string>();
    for (const p of all) for (const l of splitList(p.languages)) set.set(l.toLowerCase(), l);
    return { languages: [...set.values()].sort() };
  },

  getCities() {
    ensureSeed();
    const all = db.query("SELECT * FROM profiles").all() as ProfileRow[];
    return { cities: [...new Set(all.map((p) => p.city))].sort() };
  },

  swipe(args) {
    ensureSeed();
    const account = resolveAccount(optToken(args));
    const aid = account?.id ?? 0;
    const profileId = reqInt(args, "profileId", 1, Number.MAX_SAFE_INTEGER);
    const action = args.action;
    if (action !== "like" && action !== "pass" && action !== "super") throw new Error("Invalid field: action");
    const profile = db.query("SELECT * FROM profiles WHERE id = ?").get(profileId) as ProfileRow | null;
    if (!profile) throw new Error("Profile not found");
    if (profile.account_id > 0) {
      const hidden = hiddenAccountIds(aid);
      if (hidden.has(profile.account_id)) throw new Error("Manm sa a pa disponib ankò — this member is no longer available.");
    }
    db.query("INSERT INTO swipes (account_id, profile_id, action, created_at) VALUES (?, ?, ?, ?)").run(aid, profileId, action, now());
    let matched = false;
    let matchId: number | null = null;
    if (action === "like" || action === "super") {
      if (profile.account_id === 0) {
        if (profile.likes_you === 1) {
          matchId = ensureMatch(aid, profileId);
          matched = matchId !== null;
          if (matched && matchId !== null) {
            const existingMsgs = db.query("SELECT id FROM messages WHERE match_id = ? LIMIT 1").get(matchId);
            if (!existingMsgs) {
              const greetings = REPLY_POOLS["default"] ?? ["Bonjou! Happy we matched 😊"];
              const greeting = greetings[profile.id % greetings.length] ?? greetings[0] ?? "Bonjou!";
              db.query("INSERT INTO messages (match_id, sender, sender_account_id, text, created_at) VALUES (?, 'them', 0, ?, ?)").run(matchId, greeting, now());
            }
          }
        }
      } else if (aid > 0) {
        const mine = myCommunityProfile(aid);
        if (mine) {
          const theirSwipes = db.query("SELECT action FROM swipes WHERE account_id = ? AND profile_id = ?").all(profile.account_id, mine.id) as { action: string }[];
          const theyLikeMe = theirSwipes.some((s) => s.action === "like" || s.action === "super");
          if (theyLikeMe) {
            matchId = ensureMatch(aid, profileId);
            ensureMatch(profile.account_id, mine.id);
            matched = matchId !== null;
          }
        }
      }
    }
    return { matched, matchId, name: profile.name };
  },

  undoLastPass(args) {
    ensureSeed();
    const account = resolveAccount(optToken(args));
    const aid = account?.id ?? 0;
    const profile = lastPassedProfile(aid);
    if (!profile) throw new Error("Pa gen pwofil ou pase pou w reprann — no passed profile to bring back.");
    db.query("DELETE FROM swipes WHERE account_id = ? AND profile_id = ? AND action = 'pass'").run(aid, profile.id);
    const next = lastPassedProfile(aid);
    return { ok: true as const, profileId: profile.id, name: profile.name, lastPassed: next ? { id: next.id, name: next.name } : null };
  },

  getMatches(args) {
    ensureSeed();
    const account = resolveAccount(optToken(args));
    const aid = account?.id ?? 0;
    const matchRows = db.query("SELECT * FROM matches WHERE account_id = ? ORDER BY created_at DESC").all(aid) as MatchRow[];
    const allProfiles = db.query("SELECT * FROM profiles").all() as ProfileRow[];
    const byId = new Map(allProfiles.map((p) => [p.id, p]));
    const hidden = hiddenAccountIds(aid);
    const out = [];
    for (const m of matchRows) {
      const p = byId.get(m.profile_id);
      if (!p) continue;
      if (p.account_id > 0 && hidden.has(p.account_id)) continue;
      const ids = conversationMatchIds(m, aid);
      const placeholders = ids.map(() => "?").join(",");
      const msgs = db.query(`SELECT * FROM messages WHERE match_id IN (${placeholders}) ORDER BY id DESC`).all(...ids) as MessageRow[];
      const last = msgs[0];
      out.push({
        matchId: m.id, matchedAt: iso(m.created_at), profile: toProfile(p),
        lastMessage: last?.text ?? "Say bonjou to start the conversation",
        lastMessageAt: last ? iso(last.created_at) : null,
        messageCount: msgs.length,
      });
    }
    return { matches: out };
  },

  getConversation(args) {
    const account = resolveAccount(optToken(args));
    const aid = account?.id ?? 0;
    const matchId = reqInt(args, "matchId", 1, Number.MAX_SAFE_INTEGER);
    const m = db.query("SELECT * FROM matches WHERE id = ?").get(matchId) as MatchRow | null;
    if (!m || (aid > 0 && m.account_id !== aid)) throw new Error("Match not found");
    const p = db.query("SELECT * FROM profiles WHERE id = ?").get(m.profile_id) as ProfileRow | null;
    if (!p) throw new Error("Profile not found");
    if (p.account_id > 0) {
      const hidden = hiddenAccountIds(aid);
      if (hidden.has(p.account_id)) throw new Error("Match not found");
    }
    const ids = conversationMatchIds(m, aid);
    const placeholders = ids.map(() => "?").join(",");
    const msgs = db.query(`SELECT * FROM messages WHERE match_id IN (${placeholders}) ORDER BY id ASC`).all(...ids) as MessageRow[];
    return {
      profile: toProfile(p),
      messages: msgs.map((x) => ({
        id: x.id,
        sender: (x.sender_account_id !== 0 ? (x.sender_account_id === aid ? "me" as const : "them" as const) : (x.sender as "me" | "them")),
        text: x.text, createdAt: iso(x.created_at),
      })),
    };
  },

  sendMessage(args) {
    const account = resolveAccount(optToken(args));
    const aid = account?.id ?? 0;
    const matchId = reqInt(args, "matchId", 1, Number.MAX_SAFE_INTEGER);
    const text = reqString(args, "text", 1000, { min: 1 });
    const m = db.query("SELECT * FROM matches WHERE id = ?").get(matchId) as MatchRow | null;
    if (!m || (aid > 0 && m.account_id !== aid)) throw new Error("Match not found");
    const target = db.query("SELECT * FROM profiles WHERE id = ?").get(m.profile_id) as ProfileRow | null;
    if (target && target.account_id > 0) {
      const hidden = hiddenAccountIds(aid);
      if (hidden.has(target.account_id)) throw new Error("Match not found");
    }
    db.query("INSERT INTO messages (match_id, sender, sender_account_id, text, created_at) VALUES (?, 'me', ?, ?, ?)").run(matchId, aid, text, now());
    let reply: string | null = null;
    if (target && target.account_id === 0) {
      const msgs = db.query("SELECT * FROM messages WHERE match_id = ?").all(matchId) as MessageRow[];
      const myCount = msgs.filter((x) => x.sender === "me").length;
      const pool = REPLY_POOLS["followup"] ?? ["Mwen renmen jan w pale. Tell me more about yourself!"];
      reply = pool[(m.profile_id + myCount) % pool.length] ?? pool[0] ?? "Tell me more!";
      db.query("INSERT INTO messages (match_id, sender, sender_account_id, text, created_at) VALUES (?, 'them', 0, ?, ?)").run(matchId, reply, now());
    }
    return { reply };
  },

  getMyProfile(args) {
    const account = resolveAccount(optToken(args));
    const aid = account?.id ?? 0;
    const r = db.query("SELECT * FROM my_profile WHERE account_id = ? LIMIT 1").get(aid) as MyProfileRow | null;
    if (!r || !r.name) {
      return { profile: { name: "", age: null, gender: "", lookingFor: "", city: "", country: "", bio: "", languages: [] as string[], interests: [] as string[], photoUrl: null as string | null, photos: [] as { id: number; url: string }[], hasProfile: false } };
    }
    const gallery = galleryRows(aid);
    const photos = gallery.map((ph) => ({ id: ph.id, url: photoUrl(ph.blob_key) }));
    return {
      profile: {
        name: r.name, age: r.age, gender: r.gender, lookingFor: r.looking_for, city: r.city, country: r.country ?? "", bio: r.bio,
        languages: splitList(r.languages), interests: splitList(r.interests),
        photoUrl: photos[0]?.url ?? (r.photo_blob_key ? photoUrl(r.photo_blob_key) : null),
        photos, hasProfile: true,
      },
    };
  },

  saveMyProfile(args) {
    const account = resolveAccount(optToken(args));
    const aid = account?.id ?? 0;
    const name = reqString(args, "name", 60, { min: 1 });
    const age = reqInt(args, "age", 18, 99);
    const gender = reqString(args, "gender", 30, { min: 1 });
    const lookingFor = reqString(args, "lookingFor", 30, { min: 1 });
    const city = reqString(args, "city", 60, { min: 1 });
    const country = optString(args, "country", 60);
    const bio = optString(args, "bio", 500);
    const languages = optString(args, "languages", 120);
    const interests = optString(args, "interests", 200);
    const rows = db.query("SELECT * FROM my_profile WHERE account_id = ? LIMIT 1").get(aid) as MyProfileRow | null;
    if (rows) {
      db.query("UPDATE my_profile SET name = ?, age = ?, gender = ?, looking_for = ?, city = ?, country = ?, bio = ?, languages = ?, interests = ?, updated_at = ? WHERE id = ?")
        .run(name, age, gender, lookingFor, city, country, bio, languages, interests, now(), rows.id);
    } else {
      db.query("INSERT INTO my_profile (account_id, name, age, gender, looking_for, city, country, bio, languages, interests, photo_blob_key, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)")
        .run(aid, name, age, gender, lookingFor, city, country, bio, languages, interests, now());
    }
    if (aid > 0) {
      const mine = myCommunityProfile(aid);
      if (mine) {
        db.query("UPDATE profiles SET name = ?, age = ?, gender = ?, city = ?, country = ?, area = ?, bio = ?, languages = ?, interests = ? WHERE id = ?")
          .run(name, age, gender, city, country, city, bio, languages, interests, mine.id);
      } else {
        let seed = 0;
        for (let i = 0; i < name.length; i++) seed += name.charCodeAt(i);
        const gradient = GRADIENT_PALETTE[seed % GRADIENT_PALETTE.length] ?? GRADIENT_PALETTE[0] ?? "";
        db.query("INSERT INTO profiles (name, age, gender, city, country, area, occupation, bio, tagline, languages, interests, gradient, photo_blob_key, likes_you, account_id, created_at) VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, '', 0, ?, ?)")
          .run(name, age, gender, city, country, city, bio, "Nouvo manm Karès ✨", languages, interests, gradient, aid, now());
      }
    }
    return { ok: true as const };
  },

  uploadPhoto(args) {
    const account = resolveAccount(optToken(args));
    if (!account) throw new Error("Ou dwe konekte anvan — sign in before adding a photo.");
    const image = args.image as { dataBase64?: unknown; mimeType?: unknown } | undefined;
    if (!image || typeof image.dataBase64 !== "string" || typeof image.mimeType !== "string") {
      throw new Error("Foto a pa t ka li — the photo could not be read. Try another one.");
    }
    if (image.dataBase64.length > 8_000_000) throw new Error("Foto a twò gwo — the photo is too large (max about 6 MB).");
    if (!PHOTO_MIME_TYPES.includes(image.mimeType)) {
      throw new Error("Foto a dwe JPEG, PNG, oswa WebP — the photo must be a JPEG, PNG, or WebP image.");
    }
    let bytes: Uint8Array;
    try {
      bytes = base64ToBytes(image.dataBase64);
    } catch {
      throw new Error("Foto a pa t ka li — the photo could not be read. Try another one.");
    }
    if (bytes.length === 0 || bytes.length > 6_000_000) {
      throw new Error("Foto a twò gwo — the photo is too large (max about 6 MB).");
    }
    const existing = galleryRows(account.id);
    if (existing.length >= MAX_PHOTOS) {
      throw new Error(`Ou gen ${MAX_PHOTOS} foto deja — you already have ${MAX_PHOTOS} photos, the maximum. Retire youn anvan w ajoute yon lòt.`);
    }
    const ext = MIME_EXT[image.mimeType] ?? "jpg";
    const key = `${account.id}-${randomHex(8)}.${ext}`;
    Bun.write(join(PHOTOS_DIR, key), bytes);
    db.query("INSERT INTO profile_photos (account_id, blob_key, sort_order, created_at) VALUES (?, ?, ?, ?)").run(account.id, key, existing.length, now());
    syncPrimaryPhoto(account.id);
    return { ok: true as const, photoUrl: photoUrl(key), photoCount: existing.length + 1 };
  },

  removePhoto(args) {
    const account = resolveAccount(optToken(args));
    if (!account) throw new Error("Ou dwe konekte anvan — sign in first.");
    const photoId = reqInt(args, "photoId", 1, Number.MAX_SAFE_INTEGER);
    const rows = galleryRows(account.id);
    const target = rows.find((r) => r.id === photoId);
    if (!target) throw new Error("Foto a pa jwenn — photo not found.");
    db.query("DELETE FROM profile_photos WHERE id = ?").run(target.id);
    const rest = rows.filter((r) => r.id !== target.id);
    rest.forEach((row, i) => {
      if (row.sort_order !== i) db.query("UPDATE profile_photos SET sort_order = ? WHERE id = ?").run(i, row.id);
    });
    syncPrimaryPhoto(account.id);
    return { ok: true as const };
  },

  setPrimaryPhoto(args) {
    const account = resolveAccount(optToken(args));
    if (!account) throw new Error("Ou dwe konekte anvan — sign in first.");
    const photoId = reqInt(args, "photoId", 1, Number.MAX_SAFE_INTEGER);
    const rows = galleryRows(account.id);
    const target = rows.find((r) => r.id === photoId);
    if (!target) throw new Error("Foto a pa jwenn — photo not found.");
    const ordered = [target, ...rows.filter((r) => r.id !== target.id)];
    ordered.forEach((row, i) => {
      db.query("UPDATE profile_photos SET sort_order = ? WHERE id = ?").run(i, row.id);
    });
    syncPrimaryPhoto(account.id);
    return { ok: true as const };
  },

  getStats(args) {
    ensureSeed();
    const account = resolveAccount(optToken(args));
    const aid = account?.id ?? 0;
    const sw = db.query("SELECT action FROM swipes WHERE account_id = ?").all(aid) as { action: string }[];
    const ma = db.query("SELECT * FROM matches WHERE account_id = ?").all(aid) as MatchRow[];
    const myMatchIds = new Set<number>();
    for (const m of ma) for (const id of conversationMatchIds(m, aid)) myMatchIds.add(id);
    let messages = 0;
    if (myMatchIds.size > 0) {
      const ids = [...myMatchIds];
      const placeholders = ids.map(() => "?").join(",");
      const me = db.query(`SELECT id FROM messages WHERE match_id IN (${placeholders})`).all(...ids) as { id: number }[];
      messages = me.length;
    }
    return {
      likes: sw.filter((s) => s.action === "like").length,
      passes: sw.filter((s) => s.action === "pass").length,
      supers: sw.filter((s) => s.action === "super").length,
      matches: ma.length, messages,
    };
  },

  resetDiscovery(args) {
    const account = resolveAccount(optToken(args));
    const aid = account?.id ?? 0;
    const mine = myCommunityProfile(aid);
    const myMatches = db.query("SELECT * FROM matches WHERE account_id = ?").all(aid) as MatchRow[];
    const counterpart = mine ? (db.query("SELECT * FROM matches WHERE profile_id = ?").all(mine.id) as MatchRow[]) : [];
    const matchIds = new Set([...myMatches, ...counterpart].map((m) => m.id));
    for (const id of matchIds) {
      db.query("DELETE FROM messages WHERE match_id = ?").run(id);
      db.query("DELETE FROM matches WHERE id = ?").run(id);
    }
    db.query("DELETE FROM swipes WHERE account_id = ?").run(aid);
    return { ok: true as const };
  },

  unmatch(args) {
    const account = resolveAccount(optToken(args));
    if (!account) throw new Error("Ou dwe konekte anvan — sign in first.");
    const matchId = reqInt(args, "matchId", 1, Number.MAX_SAFE_INTEGER);
    const m = db.query("SELECT * FROM matches WHERE id = ?").get(matchId) as MatchRow | null;
    if (!m || m.account_id !== account.id) throw new Error("Match not found");
    removeMatchBetween(account.id, m.profile_id);
    return { ok: true as const };
  },

  blockMember(args) {
    const account = resolveAccount(optToken(args));
    if (!account) throw new Error("Ou dwe konekte anvan — sign in first.");
    const profileId = reqInt(args, "profileId", 1, Number.MAX_SAFE_INTEGER);
    const p = db.query("SELECT * FROM profiles WHERE id = ?").get(profileId) as ProfileRow | null;
    if (!p) throw new Error("Profile not found");
    if (p.account_id === account.id) throw new Error("Ou pa ka bloke tèt ou — you can't block yourself.");
    removeMatchBetween(account.id, profileId);
    if (p.account_id > 0) {
      const existing = db.query("SELECT id FROM blocks WHERE account_id = ? AND blocked_account_id = ?").get(account.id, p.account_id);
      if (!existing) {
        db.query("INSERT INTO blocks (account_id, blocked_account_id, created_at) VALUES (?, ?, ?)").run(account.id, p.account_id, now());
      }
    }
    return { ok: true as const };
  },

  unblockMember(args) {
    const account = resolveAccount(optToken(args));
    if (!account) throw new Error("Ou dwe konekte anvan — sign in first.");
    const blockedAccountId = reqInt(args, "blockedAccountId", 1, Number.MAX_SAFE_INTEGER);
    db.query("DELETE FROM blocks WHERE account_id = ? AND blocked_account_id = ?").run(account.id, blockedAccountId);
    return { ok: true as const };
  },

  getBlockedMembers(args) {
    const account = resolveAccount(optToken(args));
    if (!account) return { blocked: [] as { accountId: number; name: string; city: string }[] };
    const rows = db.query("SELECT * FROM blocks WHERE account_id = ? ORDER BY created_at DESC").all(account.id) as { blocked_account_id: number }[];
    const out: { accountId: number; name: string; city: string }[] = [];
    for (const b of rows) {
      const prof = myCommunityProfile(b.blocked_account_id);
      const acc = db.query("SELECT * FROM accounts WHERE id = ?").get(b.blocked_account_id) as AccountRow | null;
      out.push({ accountId: b.blocked_account_id, name: prof?.name ?? acc?.name ?? "Manm Karès", city: prof?.city ?? "" });
    }
    return { blocked: out };
  },

  reportMember(args) {
    const account = resolveAccount(optToken(args));
    if (!account) throw new Error("Ou dwe konekte anvan — sign in first.");
    const profileId = reqInt(args, "profileId", 1, Number.MAX_SAFE_INTEGER);
    const reasons = ["harassment", "fake_profile", "inappropriate_content", "spam_scam", "underage", "other"];
    const reason = args.reason;
    if (typeof reason !== "string" || !reasons.includes(reason)) throw new Error("Invalid field: reason");
    const details = optString(args, "details", 500);
    const alsoBlock = optBool(args, "alsoBlock", false);
    const p = db.query("SELECT * FROM profiles WHERE id = ?").get(profileId) as ProfileRow | null;
    if (!p) throw new Error("Profile not found");
    if (p.account_id === account.id) throw new Error("Ou pa ka rapòte tèt ou — you can't report yourself.");
    db.query("INSERT INTO reports (reporter_account_id, reported_account_id, reason, details, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)")
      .run(account.id, p.account_id, reason, details, now());
    if (alsoBlock) {
      removeMatchBetween(account.id, profileId);
      if (p.account_id > 0) {
        const existing = db.query("SELECT id FROM blocks WHERE account_id = ? AND blocked_account_id = ?").get(account.id, p.account_id);
        if (!existing) {
          db.query("INSERT INTO blocks (account_id, blocked_account_id, created_at) VALUES (?, ?, ?)").run(account.id, p.account_id, now());
        }
      }
    }
    return { ok: true as const };
  },

  getReports(args) {
    ensureModerator();
    const account = resolveAccount(optToken(args));
    if (!account || account.is_moderator !== 1) return { isModerator: false, reports: [] };
    const rows = db.query("SELECT * FROM reports ORDER BY created_at DESC").all() as ReportRow[];
    const sorted = [...rows].sort((a, b) => (a.status === "pending" ? 0 : 1) - (b.status === "pending" ? 0 : 1));
    const out = [];
    for (const r of sorted) {
      let name = "Manm fondatè / Founding member";
      let city = "";
      if (r.reported_account_id > 0) {
        const prof = myCommunityProfile(r.reported_account_id);
        const acc = db.query("SELECT * FROM accounts WHERE id = ?").get(r.reported_account_id) as AccountRow | null;
        name = prof?.name ?? acc?.name ?? "Manm Karès";
        city = prof?.city ?? "";
      }
      out.push({
        id: r.id, reason: r.reason, details: r.details,
        status: r.status as "pending" | "reviewed" | "dismissed",
        createdAt: iso(r.created_at), reportedName: name, reportedCity: city,
        reportedAccountId: r.reported_account_id,
      });
    }
    return { isModerator: true, reports: out };
  },

  listModeratableMembers(args) {
    ensureModerator();
    const account = resolveAccount(optToken(args));
    if (!account || account.is_moderator !== 1) return { isModerator: false, members: [], moderatorCount: 0 };
    const allAccounts = db.query("SELECT * FROM accounts ORDER BY id ASC").all() as AccountRow[];
    const members = [];
    let moderatorCount = 0;
    for (const a of allAccounts) {
      if (a.is_moderator === 1) moderatorCount++;
      const prof = myCommunityProfile(a.id);
      members.push({
        accountId: a.id,
        name: prof?.name ?? a.name,
        email: a.email,
        city: prof?.city ?? "",
        isModerator: a.is_moderator === 1,
        isSelf: a.id === account.id,
      });
    }
    return { isModerator: true, members, moderatorCount };
  },

  setModerator(args) {
    ensureModerator();
    const account = resolveAccount(optToken(args));
    if (!account || account.is_moderator !== 1) throw new Error("Se modérateur a sèlman ki ka fè sa — moderators only.");
    const targetAccountId = reqInt(args, "targetAccountId", 1, Number.MAX_SAFE_INTEGER);
    const makeModerator = args.makeModerator;
    if (typeof makeModerator !== "boolean") throw new Error("Invalid field: makeModerator");
    const target = db.query("SELECT * FROM accounts WHERE id = ?").get(targetAccountId) as AccountRow | null;
    if (!target) throw new Error("Manm sa a pa jwenn — member not found.");
    const currentlyModerator = target.is_moderator === 1;
    if (makeModerator === currentlyModerator) return { ok: true as const };
    if (!makeModerator) {
      const mods = db.query("SELECT id FROM accounts WHERE is_moderator = 1").all() as { id: number }[];
      if (mods.length <= 1) {
        throw new Error("Karès dwe toujou gen omwen yon modérateur — Karès must always keep at least one moderator. Bay yon lòt manm modérasyon anvan w retire sa a. / Promote someone else before removing the last moderator.");
      }
    }
    db.query("UPDATE accounts SET is_moderator = ? WHERE id = ?").run(makeModerator ? 1 : 0, targetAccountId);
    return { ok: true as const };
  },

  resolveReport(args) {
    const account = resolveAccount(optToken(args));
    if (!account || account.is_moderator !== 1) throw new Error("Se modérateur a sèlman ki ka fè sa — moderators only.");
    const reportId = reqInt(args, "reportId", 1, Number.MAX_SAFE_INTEGER);
    const status = args.status;
    if (status !== "reviewed" && status !== "dismissed") throw new Error("Invalid field: status");
    const report = db.query("SELECT * FROM reports WHERE id = ?").get(reportId) as ReportRow | null;
    if (!report) throw new Error("Rapò a pa jwenn — report not found.");
    db.query("UPDATE reports SET status = ? WHERE id = ?").run(status, reportId);
    return { ok: true as const };
  },

  listSampleProfiles(args) {
    const account = resolveAccount(optToken(args));
    if (!account || account.is_moderator !== 1) return { profiles: [] as { id: number; name: string; city: string }[] };
    const rows = db.query("SELECT * FROM profiles WHERE account_id = 0 ORDER BY id ASC").all() as ProfileRow[];
    return { profiles: rows.map((p) => ({ id: p.id, name: p.name, city: p.city })) };
  },

  removeReportedProfile(args) {
    const account = resolveAccount(optToken(args));
    if (!account || account.is_moderator !== 1) throw new Error("Se modérateur a sèlman ki ka fè sa — moderators only.");
    const profileId = reqInt(args, "profileId", 1, Number.MAX_SAFE_INTEGER);
    const p = db.query("SELECT * FROM profiles WHERE id = ?").get(profileId) as ProfileRow | null;
    if (!p) throw new Error("Profile not found");
    if (p.account_id !== 0) throw new Error("Pwofil sa a se yon vrè manm — this is a real member's profile; it can't be removed here.");
    const matchRows = db.query("SELECT * FROM matches WHERE profile_id = ?").all(p.id) as MatchRow[];
    for (const m of matchRows) {
      db.query("DELETE FROM messages WHERE match_id = ?").run(m.id);
      db.query("DELETE FROM matches WHERE id = ?").run(m.id);
    }
    db.query("DELETE FROM swipes WHERE profile_id = ?").run(p.id);
    db.query("DELETE FROM profiles WHERE id = ?").run(p.id);
    return { ok: true as const };
  },

  async deleteAccount(args) {
    const account = resolveAccount(optToken(args));
    if (!account) throw new Error("Ou dwe konekte anvan — sign in first.");
    const password = reqString(args, "password", 72, { min: 1 });
    const hash = await hashPassword(password, account.salt);
    if (hash !== account.password_hash) throw new Error("Modpas la pa kòrèk — password is incorrect. Kont ou pa efase.");
    const aid = account.id;
    const gallery = galleryRows(aid);
    const blobKeys = new Set<string>(gallery.map((g) => g.blob_key));
    const mp = db.query("SELECT * FROM my_profile WHERE account_id = ? LIMIT 1").get(aid) as MyProfileRow | null;
    if (mp?.photo_blob_key) blobKeys.add(mp.photo_blob_key);
    const mine = myCommunityProfile(aid);
    if (mine?.photo_blob_key) blobKeys.add(mine.photo_blob_key);
    const myMatches = db.query("SELECT * FROM matches WHERE account_id = ?").all(aid) as MatchRow[];
    const counterpart = mine ? (db.query("SELECT * FROM matches WHERE profile_id = ?").all(mine.id) as MatchRow[]) : [];
    const matchIds = new Set([...myMatches, ...counterpart].map((m) => m.id));
    for (const id of matchIds) {
      db.query("DELETE FROM messages WHERE match_id = ?").run(id);
      db.query("DELETE FROM matches WHERE id = ?").run(id);
    }
    db.query("DELETE FROM swipes WHERE account_id = ?").run(aid);
    if (mine) db.query("DELETE FROM swipes WHERE profile_id = ?").run(mine.id);
    db.query("DELETE FROM blocks WHERE account_id = ?").run(aid);
    db.query("DELETE FROM blocks WHERE blocked_account_id = ?").run(aid);
    db.query("DELETE FROM reports WHERE reporter_account_id = ?").run(aid);
    db.query("DELETE FROM profile_photos WHERE account_id = ?").run(aid);
    db.query("DELETE FROM my_profile WHERE account_id = ?").run(aid);
    if (mine) db.query("DELETE FROM profiles WHERE id = ?").run(mine.id);
    db.query("DELETE FROM sessions WHERE account_id = ?").run(aid);
    db.query("DELETE FROM accounts WHERE id = ?").run(aid);
    for (const key of blobKeys) {
      if (!key) continue;
      const file = join(PHOTOS_DIR, key);
      try { if (existsSync(file)) unlinkSync(file); } catch { /* row data is gone either way */ }
    }
    return { ok: true as const };
  },
};

// ---------------------------------------------------------------------------
// HTTP server: /api, /photos/…, and the static client.
// ---------------------------------------------------------------------------

const STATIC_MIME: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  webp: "image/webp",
  png: "image/png",
  jpg: "image/jpeg",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  json: "application/json",
  txt: "text/plain; charset=utf-8",
};

function serveStatic(pathname: string): Response {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const filePath = normalize(join(CLIENT_DIR, rel));
  if (filePath.startsWith(CLIENT_DIR) && existsSync(filePath)) {
    const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
    return new Response(readFileSync(filePath), {
      headers: { "content-type": STATIC_MIME[ext] ?? "application/octet-stream" },
    });
  }
  // SPA fallback: unknown paths get the app shell.
  const indexPath = join(CLIENT_DIR, "index.html");
  if (existsSync(indexPath)) {
    return new Response(readFileSync(indexPath), {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
  return new Response("Karès client is not built yet. Run: bun run build", { status: 503 });
}

ensureSeed();

Bun.serve({
  port: PORT,
  maxRequestBodySize: 12 * 1024 * 1024,
  async fetch(req) {
    const url = new URL(req.url);

    if (url.pathname === "/health") {
      return Response.json({ ok: true });
    }

    if (url.pathname === "/api" && req.method === "POST") {
      try {
        const body = (await req.json()) as { action?: unknown; args?: unknown };
        const action = typeof body.action === "string" ? body.action : "";
        const handler = Actions[action];
        if (!handler) {
          return Response.json({ ok: false, error: `Unknown action: ${action}` }, { status: 400 });
        }
        const args = (body.args && typeof body.args === "object" ? body.args : {}) as Args;
        const result = await handler(args);
        return Response.json({ ok: true, result });
      } catch (e) {
        const message = e instanceof Error ? e.message : "Something went wrong — try again.";
        return Response.json({ ok: false, error: message }, { status: 400 });
      }
    }

    if (url.pathname.startsWith("/photos/") && req.method === "GET") {
      const key = decodeURIComponent(url.pathname.slice("/photos/".length));
      if (!key || key.includes("/") || key.includes("..")) {
        return new Response("Not found", { status: 404 });
      }
      const filePath = join(PHOTOS_DIR, key);
      if (!existsSync(filePath)) return new Response("Not found", { status: 404 });
      const ext = key.split(".").pop()?.toLowerCase() ?? "";
      return new Response(readFileSync(filePath), {
        headers: {
          "content-type": EXT_MIME[ext] ?? "application/octet-stream",
          "cache-control": "public, max-age=31536000, immutable",
        },
      });
    }

    if (req.method === "GET") return serveStatic(url.pathname);
    return new Response("Not found", { status: 404 });
  },
});

console.log(`Karès is running on port ${PORT} (data: ${DATA_DIR})`);
