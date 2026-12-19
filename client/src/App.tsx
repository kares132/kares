import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Profile } from "./api";
import karesLogo from "./assets/kares-logo.webp";

// Standalone shims replacing the Muse space SDK helpers.
function SafeAreaTopScrim(_props: { backgroundColor?: string }) {
  return null;
}

async function fileToBase64(file: File): Promise<{ dataBase64: string; mimeType: string }> {
  const buf = await file.arrayBuffer();
  let binary = "";
  const bytes = new Uint8Array(buf);
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return { dataBase64: btoa(binary), mimeType: file.type };
}

// The Muse build injected input limits from the action schemas; on the
// standalone build the same limits are enforced by the server (server/index.ts).
const FIELDS = {
  reportMember: { details: { maxLength: 500 } },
  sendMessage: { text: { maxLength: 1000 } },
  saveMyProfile: {
    name: { maxLength: 60 }, age: {}, city: { maxLength: 60 }, country: { maxLength: 60 }, bio: { maxLength: 500 },
    languages: { maxLength: 120 }, interests: { maxLength: 200 },
  },
  deleteAccount: { password: { maxLength: 72 } },
  signUp: {
    name: { maxLength: 60 }, email: { maxLength: 120 }, password: { maxLength: 72 },
    city: { maxLength: 60 }, country: { maxLength: 60 }, age: {}, occupation: { maxLength: 60 },
    languages: { maxLength: 120 }, interests: { maxLength: 200 }, bio: { maxLength: 500 },
  },
  signIn: { email: { maxLength: 120 }, password: { maxLength: 72 } },
} as const;

const MIN_PHOTOS = 5;
const MAX_PHOTOS = 6;

// Profile type is exported from ./api (see that file).

function place(p: { city: string; country?: string }) {
  return p.country ? `${p.city}, ${p.country}` : p.city;
}

function initials(name: string) {
  return name.split(" ").map((w) => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();
}

// Downscales a picked photo to at most 1200px on its long edge (as JPEG)
// before upload, so phone photos stay small; falls back to the raw file.
async function preparePhoto(file: File): Promise<{ dataBase64: string; mimeType: string }> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    if (scale >= 1 && file.size <= 2_000_000 && ["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      bitmap.close();
      return await fileToBase64(file);
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) { bitmap.close(); return await fileToBase64(file); }
    ctx2d.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob) return await fileToBase64(file);
    return await fileToBase64(new File([blob], "photo.jpg", { type: "image/jpeg" }));
  } catch {
    return await fileToBase64(file);
  }
}

function Avatar({ profile, size = "lg" }: { profile: Profile; size?: "sm" | "md" | "lg" }) {
  const dims = size === "lg" ? "h-[26rem] text-7xl sm:h-[30rem]" : size === "md" ? "h-20 w-20 text-2xl rounded-2xl" : "h-12 w-12 text-base rounded-full";
  if (profile.photoUrl) {
    return (
      <div className={`relative overflow-hidden ${size === "lg" ? "w-full" : "shrink-0"} ${dims}`} aria-hidden="true">
        <img src={profile.photoUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
        {size === "lg" && <span className="absolute bottom-3 right-4 text-xs font-sans font-medium text-white bg-black/30 rounded-full px-2.5 py-1 backdrop-blur-sm">{profile.area}</span>}
      </div>
    );
  }
  return (
    <div
      className={`relative flex items-center justify-center overflow-hidden font-display font-bold text-white ${size === "lg" ? "w-full" : ""} ${dims}`}
      style={{ background: profile.gradient }}
      aria-hidden="true"
    >
      <div className="absolute inset-0 opacity-20" style={{ backgroundImage: "radial-gradient(circle at 20% 20%, white 1.5px, transparent 1.5px), radial-gradient(circle at 80% 70%, white 1.5px, transparent 1.5px)", backgroundSize: "26px 26px, 34px 34px" }} />
      <span className="relative drop-shadow">{initials(profile.name)}</span>
      {size === "lg" && <span className="absolute bottom-3 right-4 text-xs font-sans font-medium bg-black/30 rounded-full px-2.5 py-1 backdrop-blur-sm">{profile.area}</span>}
    </div>
  );
}

// Big main photo with segmented bars and a count badge. Tapping it opens
// the full profile, where every photo is stacked to scroll through.
function PhotoGallery({ profile }: { profile: Profile }) {
  const photos = profile.photos;
  const total = photos.length;
  if (total === 0) return <Avatar profile={profile} />;
  return (
    <div className="relative w-full overflow-hidden">
      <img src={photos[0]} alt={`Foto ${profile.name} — photo 1 of ${total}`} draggable={false} className="h-[26rem] w-full object-cover object-[center_25%] sm:h-[30rem]" />
      {total > 1 && (
        <div className="absolute inset-x-3 top-3 flex gap-1" aria-hidden="true">
          {photos.map((_, i) => (
            <span key={i} className={`h-1 flex-1 rounded-full ${i === 0 ? "bg-white" : "bg-white/40"}`} />
          ))}
        </div>
      )}
      <span className="absolute bottom-3 left-3 rounded-full bg-black/45 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur-sm">{total} foto</span>
    </div>
  );
}

function Chips({ items, tone = "light", goldItems }: { items: string[]; tone?: "light" | "gold"; goldItems?: string[] }) {
  const goldSet = new Set((goldItems ?? []).map((g) => g.toLowerCase()));
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((it) => {
        const gold = tone === "gold" || goldSet.has(it.toLowerCase());
        return (
          <span key={it} className={`rounded-full px-2.5 py-1 text-xs font-medium ${gold ? "bg-[#E8A317]/15 text-[#8A5E00] dark:text-[#E8A317]" : "bg-[var(--surface-alt)] text-[var(--text)]"}`}>{gold && goldItems ? "✓ " : ""}{it}</span>
        );
      })}
    </div>
  );
}

const REPORT_REASONS: { value: string; label: string }[] = [
  { value: "harassment", label: "Arasman / Harassment" },
  { value: "fake_profile", label: "Fo pwofil / Fake profile" },
  { value: "inappropriate_content", label: "Kontni ki pa kòrèk / Inappropriate content" },
  { value: "spam_scam", label: "Spam oswa anbak / Spam or scam" },
  { value: "underage", label: "Moun ki poko gen 18 an / Underage" },
  { value: "other", label: "Yon lòt rezon / Other" },
];

function reasonLabel(value: string) {
  return REPORT_REASONS.find((r) => r.value === value)?.label ?? value;
}

// Safety menu for one member: report, block, and (inside a conversation)
// unmatch. Rendered as a bottom-sheet style dialog from the ⋯ button.
function MemberSafetyMenu({ token, profile, matchId, onDone }: {
  token: string;
  profile: { id: number; name: string };
  matchId?: number;
  onDone?: () => void;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"menu" | "report" | "block" | "unmatch">("menu");
  const [reason, setReason] = useState("harassment");
  const [details, setDetails] = useState("");
  const [alsoBlock, setAlsoBlock] = useState(true);
  const [error, setError] = useState("");
  const [sent, setSent] = useState("");

  const invalidateSafety = () => {
    queryClient.invalidateQueries({ queryKey: ["discover"] });
    queryClient.invalidateQueries({ queryKey: ["matches"] });
    queryClient.invalidateQueries({ queryKey: ["blocked"] });
    queryClient.invalidateQueries({ queryKey: ["stats"] });
  };
  const report = useMutation({
    mutationFn: async () => await api.reportMember({ token, profileId: profile.id, reason: reason as "harassment" | "fake_profile" | "inappropriate_content" | "spam_scam" | "underage" | "other", details: details.trim(), alsoBlock }),
    onSuccess: () => { invalidateSafety(); setSent("Rapò a ale jwenn ekip modérasyon an. Mèsi paske w ede kenbe Karès an sekirite. / Your report was sent to the moderation team."); },
    onError: (e) => setError(e instanceof Error ? e.message : "Rapò a pa t ale — try again."),
  });
  const block = useMutation({
    mutationFn: async () => await api.blockMember({ token, profileId: profile.id }),
    onSuccess: () => { invalidateSafety(); setOpen(false); onDone?.(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Blokaj la pa t mache — try again."),
  });
  const unmatch = useMutation({
    mutationFn: async () => await api.unmatch({ token, matchId: matchId ?? 0 }),
    onSuccess: () => { invalidateSafety(); setOpen(false); onDone?.(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Match la pa t retire — try again."),
  });
  const busy = report.isPending || block.isPending || unmatch.isPending;

  const close = () => { setOpen(false); setView("menu"); setError(""); setSent(""); setDetails(""); };

  return (
    <>
      <button
        type="button"
        aria-label={`Sekirite ak plis opsyon pou ${profile.name} — safety and more options for ${profile.name}`}
        onClick={() => { setOpen(true); setView("menu"); setError(""); setSent(""); }}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface-alt)] text-lg font-bold leading-none text-[var(--dim)]"
      >⋯</button>
      {open && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={`Opsyon pou ${profile.name}`}>
          <div className="w-full max-w-md rounded-t-3xl bg-[var(--surface)] p-5 pb-safe sm:rounded-3xl">
            {sent ? (
              <>
                <p className="text-[15px] leading-relaxed">{sent}</p>
                <button type="button" onClick={() => { close(); if (alsoBlock) onDone?.(); }} className="mt-4 w-full rounded-full bg-[var(--navy)] py-3 font-semibold text-white dark:bg-[var(--accent)]">OK</button>
              </>
            ) : view === "menu" ? (
              <>
                <h3 className="font-display text-xl font-bold">{profile.name}</h3>
                <div className="mt-3 space-y-2">
                  {matchId !== undefined && (
                    <button type="button" disabled={busy} onClick={() => setView("unmatch")} className="w-full rounded-2xl border border-[var(--border)] px-4 py-3 text-left text-[15px] font-medium disabled:opacity-50">💔 Retire match la / Unmatch</button>
                  )}
                  <button type="button" disabled={busy} onClick={() => setView("report")} className="w-full rounded-2xl border border-[var(--border)] px-4 py-3 text-left text-[15px] font-medium disabled:opacity-50">🚩 Rapòte / Report</button>
                  <button type="button" disabled={busy} onClick={() => setView("block")} className="w-full rounded-2xl border border-[var(--border)] px-4 py-3 text-left text-[15px] font-medium text-[var(--accent)] disabled:opacity-50">🚫 Bloke / Block</button>
                  <button type="button" onClick={close} className="w-full rounded-full py-2.5 text-sm font-medium text-[var(--dim)]">Anile / Cancel</button>
                </div>
              </>
            ) : view === "report" ? (
              <form onSubmit={(e) => { e.preventDefault(); setError(""); report.mutate(); }}>
                <h3 className="font-display text-xl font-bold">Rapòte {profile.name}</h3>
                <p className="mt-1 text-sm text-[var(--dim)]">Poukisa w ap rapòte manm sa a? Ekip modérasyon an ap gade l. / Why are you reporting this member? The moderation team will review it.</p>
                <div className="mt-3 space-y-2" role="radiogroup" aria-label="Reason for report">
                  {REPORT_REASONS.map((r) => (
                    <label key={r.value} className={`flex cursor-pointer items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-[15px] ${reason === r.value ? "border-[var(--accent)] bg-[var(--accent)]/5 font-medium" : "border-[var(--border)]"}`}>
                      <input type="radio" name="report-reason" value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} className="accent-[#D21034]" />
                      {r.label}
                    </label>
                  ))}
                </div>
                <label className="mt-3 block text-sm font-medium">Detay (si w vle) / Details (optional)
                  <textarea {...FIELDS.reportMember.details} value={details} onChange={(e) => setDetails(e.target.value)} rows={3} placeholder="Sa k pase a…" className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[15px]" />
                </label>
                <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-[15px]">
                  <input type="checkbox" checked={alsoBlock} onChange={(e) => setAlsoBlock(e.target.checked)} className="mt-1 accent-[#D21034]" />
                  <span>Bloke manm sa a tou — ou p ap wè l ankò. / Also block this member so you never see them again.</span>
                </label>
                {error && <p className="mt-2 text-sm font-medium text-[var(--accent)]">{error}</p>}
                <div className="mt-4 flex gap-2">
                  <button type="button" onClick={() => setView("menu")} className="flex-1 rounded-full border border-[var(--border)] py-3 text-sm font-medium">Retounen / Back</button>
                  <button type="submit" disabled={busy} className="flex-1 rounded-full bg-[var(--accent)] py-3 text-sm font-semibold text-white disabled:opacity-50">{report.isPending ? "Ap voye…" : "Voye rapò a / Send report"}</button>
                </div>
              </form>
            ) : view === "block" ? (
              <>
                <h3 className="font-display text-xl font-bold">Bloke {profile.name}?</h3>
                <p className="mt-2 text-[15px] leading-relaxed">Nou p ap wè youn lòt ankò nan Dekouvri, match nou an ap efase, epi nou p ap ka voye mesaj ankò. Ou ka debloke l pita nan Pwofil ou. / You won't see each other in Discover anymore, your match and conversation will be removed, and you can unblock them later from your Profile.</p>
                {error && <p className="mt-2 text-sm font-medium text-[var(--accent)]">{error}</p>}
                <div className="mt-4 flex gap-2">
                  <button type="button" onClick={() => setView("menu")} className="flex-1 rounded-full border border-[var(--border)] py-3 text-sm font-medium">Retounen / Back</button>
                  <button type="button" disabled={busy} onClick={() => { setError(""); block.mutate(); }} className="flex-1 rounded-full bg-[var(--accent)] py-3 text-sm font-semibold text-white disabled:opacity-50">{block.isPending ? "Ap bloke…" : "Wi, bloke / Yes, block"}</button>
                </div>
              </>
            ) : (
              <>
                <h3 className="font-display text-xl font-bold">Retire match la ak {profile.name}?</h3>
                <p className="mt-2 text-[15px] leading-relaxed">Match la ak tout konvèsasyon an ap efase pou nou tou de. / The match and the whole conversation will be deleted for both of you.</p>
                {error && <p className="mt-2 text-sm font-medium text-[var(--accent)]">{error}</p>}
                <div className="mt-4 flex gap-2">
                  <button type="button" onClick={() => setView("menu")} className="flex-1 rounded-full border border-[var(--border)] py-3 text-sm font-medium">Retounen / Back</button>
                  <button type="button" disabled={busy} onClick={() => { setError(""); unmatch.mutate(); }} className="flex-1 rounded-full bg-[var(--accent)] py-3 text-sm font-semibold text-white disabled:opacity-50">{unmatch.isPending ? "Ap retire…" : "Wi, retire / Yes, unmatch"}</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function LegalModal({ doc, onSwitch, onClose }: { doc: "privacy" | "terms"; onSwitch: (d: "privacy" | "terms") => void; onClose: () => void }) {
  const h3 = "mt-5 font-display text-lg font-bold";
  const p = "mt-1.5 text-[15px] leading-relaxed text-[var(--text)]";
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={doc === "privacy" ? "Privacy Policy" : "Terms of Service"}>
      <div className="flex max-h-[92vh] w-full max-w-xl flex-col rounded-t-3xl bg-[var(--surface)] sm:rounded-3xl">
        <div className="flex items-center gap-2 border-b border-[var(--border)] p-4 pb-3">
          <div className="flex flex-1 rounded-full bg-[var(--surface-alt)] p-1" role="tablist" aria-label="Legal documents">
            <button type="button" role="tab" aria-selected={doc === "privacy"} onClick={() => onSwitch("privacy")} className={`flex-1 rounded-full py-2 text-sm font-semibold transition ${doc === "privacy" ? "bg-[var(--navy)] text-white dark:bg-[var(--accent)]" : "text-[var(--dim)]"}`}>Konfidansyalite / Privacy</button>
            <button type="button" role="tab" aria-selected={doc === "terms"} onClick={() => onSwitch("terms")} className={`flex-1 rounded-full py-2 text-sm font-semibold transition ${doc === "terms" ? "bg-[var(--navy)] text-white dark:bg-[var(--accent)]" : "text-[var(--dim)]"}`}>Kondisyon / Terms</button>
          </div>
          <button type="button" onClick={onClose} aria-label="Fèmen — close" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--surface-alt)] text-lg">✕</button>
        </div>
        <div className="overflow-y-auto p-5 pt-2 pb-safe">
          {doc === "privacy" ? (
            <article>
              <h2 className="font-display text-2xl font-bold">Règleman Konfidansyalite</h2>
              <p className="text-sm text-[var(--dim)]">Privacy Policy — last updated December 3, 2026</p>
              <h3 className={h3}>Sa nou kolekte / What we collect</h3>
              <p className={p}>Your account information (name, email address, and your password stored only as a salted hash — never in plain text), the profile you create (age, gender, city, occupation, bio, languages, interests), the photos you upload, your likes, passes and super likes, your matches, the messages you send, and safety reports and blocks.</p>
              <h3 className={h3}>Kijan nou itilize l / How we use it</h3>
              <p className={p}>We use this information only to run Karès: to show your profile to other members, help you discover people, create matches, deliver your messages, and keep the community safe. We do not sell your personal information, and we do not use it for advertising.</p>
              <h3 className={h3}>Ki moun ki wè sa / Who sees what</h3>
              <p className={p}>Other signed-in members can see your profile and photos in discovery. Only members you match with can send you messages. When you report a member, the Karès moderation team can see that report — who you reported, the reason, and any details you wrote. Nobody outside Karès receives your information from us.</p>
              <h3 className={h3}>Chwa ou yo / Your choices</h3>
              <p className={p}>You can edit your profile and photos at any time from your Profile tab. You can block any member so you never see each other again, and report anyone who breaks the rules. You can delete your account permanently from your Profile tab: deletion removes your profile, photos, matches, messages, likes, blocks and account, and it cannot be undone.</p>
              <h3 className={h3}>Sekirite / Safety</h3>
              <p className={p}>Karès is for adults 18 and older only. Passwords are stored hashed, and account access is protected by sign-in. No dating service can verify everything about its members, so please meet new people in public places first and trust your judgment.</p>
              <h3 className={h3}>Chanjman / Changes</h3>
              <p className={p}>If this policy changes, the updated version will appear here with a new date. Questions about your privacy: ask the Karès team, or use the Report option on any profile to reach moderation.</p>
            </article>
          ) : (
            <article>
              <h2 className="font-display text-2xl font-bold">Kondisyon Sèvis la</h2>
              <p className="text-sm text-[var(--dim)]">Terms of Service — last updated December 3, 2026</p>
              <h3 className={h3}>Ki moun ki ka itilize Karès / Who can use Karès</h3>
              <p className={p}>You must be 18 years or older to create an account. You may create one account, with information that is true and about yourself. You are responsible for keeping your password private and for everything done with your account.</p>
              <h3 className={h3}>Règ kominote a / Community rules</h3>
              <p className={p}>Treat people with respect. The following are not allowed on Karès: harassment or threats; hate speech; fake profiles or impersonating someone else; spam, scams, or asking other members for money; sexually explicit photos or messages sent without consent; content involving anyone under 18; and any illegal activity. Photos must be of you.</p>
              <h3 className={h3}>Foto ak kontni ou / Your photos and content</h3>
              <p className={p}>Your photos and profile text remain yours. By posting them on Karès you give Karès permission to display them inside the app, to other members, for as long as your account is active. When you delete your account, your photos and profile are removed.</p>
              <h3 className={h3}>Modérasyon / Moderation</h3>
              <p className={p}>Members can report, block, and unmatch at any time. The Karès moderation team reviews reports and may remove profiles or content that break these terms, and may suspend or delete accounts that do — including without warning for serious violations.</p>
              <h3 className={h3}>Efase kont ou / Deleting your account</h3>
              <p className={p}>You may delete your account at any time from your Profile tab, with your password. Deletion is permanent: your profile, photos, matches, and messages are removed and cannot be recovered.</p>
              <h3 className={h3}>Responsablite / The service</h3>
              <p className={p}>Karès is provided "as is." Karès does not run background checks on members and cannot guarantee any member's identity or behavior. You are responsible for your interactions with other members — meet in public, tell someone where you're going, and use the block and report tools whenever something feels wrong.</p>
              <h3 className={h3}>Chanjman / Changes</h3>
              <p className={p}>If these terms change, the updated version will appear here with a new date. Continuing to use Karès after a change means you accept the new terms.</p>
            </article>
          )}
        </div>
      </div>
    </div>
  );
}

// One profile as a Facebook-Dating-style swipe card: one big photo first,
// name and age below it, and round X / heart buttons overlapping the bottom
// of the photo. Drag the photo left to pass or right to like; a tap (under
// 8px of movement) opens the full profile to scroll through every photo.
type SwipeAction = "like" | "pass" | "super";

function SwipeCard({ profile, myLanguages, onSwipe, swiping, token }: {
  profile: Profile;
  myLanguages: string[];
  onSwipe: (profileId: number, action: SwipeAction) => Promise<void>;
  swiping: boolean;
  token: string;
}) {
  const [drag, setDrag] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [leaving, setLeaving] = useState<SwipeAction | null>(null);
  const [showProfile, setShowProfile] = useState(false);
  const startRef = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const suppressClickUntil = useRef(0);
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  // The full profile scrolls on its own; don't scroll the page behind it.
  useEffect(() => {
    if (!showProfile) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previous; };
  }, [showProfile]);

  const busy = swiping || leaving !== null;

  // Fly the card out first, then tell the server. If the swipe fails, the
  // card comes back instead of staying lost off-screen.
  const commit = (action: SwipeAction) => {
    if (busy) return;
    setDragging(false);
    setLeaving(action);
    setDrag(
      action === "super"
        ? { x: 0, y: -(window.innerHeight + 80) }
        : { x: (action === "like" ? 1 : -1) * (window.innerWidth + 80), y: drag.y - 40 },
    );
    timerRef.current = window.setTimeout(() => {
      onSwipe(profile.id, action).catch(() => {
        setLeaving(null);
        setDrag({ x: 0, y: 0 });
      });
    }, 280);
  };

  // X / heart inside the full profile: close it, then fly the same card out.
  const actFromProfile = (action: SwipeAction) => {
    setShowProfile(false);
    commit(action);
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (busy || e.button !== 0) return;
    if ((e.target as HTMLElement).closest("[data-no-drag]")) return;
    startRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    if (!start || start.id !== e.pointerId) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (!start.moved) {
      // Under 8px this is still a tap, not a drag.
      if (Math.hypot(dx, dy) < 8) return;
      start.moved = true;
      setDragging(true);
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* drag still works without capture */ }
    }
    setDrag({ x: dx, y: dy * 0.35 });
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const start = startRef.current;
    if (!start || start.id !== e.pointerId) return;
    startRef.current = null;
    setDragging(false);
    if (!start.moved) {
      // A clean tap opens the full profile; a cancelled pointer (the page
      // took over to scroll) never does.
      if (!cancelled) setShowProfile(true);
      return;
    }
    suppressClickUntil.current = Date.now() + 350;
    const dx = e.clientX - start.x;
    if (!cancelled && dx >= 90) commit("like");
    else if (!cancelled && dx <= -90) commit("pass");
    else setDrag({ x: 0, y: 0 });
  };

  const movedCard = drag.x !== 0 || drag.y !== 0;
  const likeHint = Math.max(0, Math.min(1, drag.x / 90));
  const passHint = Math.max(0, Math.min(1, -drag.x / 90));

  return (
    <article
      className="overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--surface)] shadow-[0_14px_36px_-16px_rgba(11,29,74,0.4)]"
      style={{
        // No transform at rest: a transformed card would trap the safety
        // menu's fixed-position dialog inside the card.
        transform: movedCard ? `translate(${drag.x}px, ${drag.y}px) rotate(${Math.max(-12, Math.min(12, drag.x * 0.04))}deg)` : undefined,
        transition: dragging ? "none" : "transform 300ms cubic-bezier(0.22, 1, 0.36, 1)",
        willChange: dragging || leaving ? "transform" : undefined,
      }}
    >
      <div
        className="relative cursor-grab select-none active:cursor-grabbing"
        style={{ touchAction: "pan-y" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endDrag(e, false)}
        onPointerCancel={(e) => endDrag(e, true)}
        onClickCapture={(e) => {
          if (Date.now() < suppressClickUntil.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
      >
        <PhotoGallery profile={profile} />
        {likeHint > 0 && (
          <span aria-hidden="true" className="absolute left-4 top-12 z-10 -rotate-12 rounded-xl border-[3px] border-[var(--accent)] bg-white/85 px-3 py-1 text-lg font-extrabold uppercase tracking-wide text-[var(--accent)]" style={{ opacity: likeHint }}>♥ M renmen</span>
        )}
        {passHint > 0 && (
          <span aria-hidden="true" className="absolute right-4 top-12 z-10 rotate-12 rounded-xl border-[3px] border-[var(--navy)] bg-white/85 px-3 py-1 text-lg font-extrabold uppercase tracking-wide text-[var(--navy)]" style={{ opacity: passHint }}>✕ Pase</span>
        )}
        <div data-no-drag className="absolute right-3 top-6 z-20">
          <MemberSafetyMenu token={token} profile={profile} />
        </div>
        <div data-no-drag className="absolute -bottom-8 right-4 z-20 flex items-end gap-2.5">
          <button
            type="button"
            aria-label={`Pase ${profile.name} — pass`}
            title="Pase / Pass"
            disabled={busy}
            onClick={() => commit("pass")}
            className="flex h-16 w-16 items-center justify-center rounded-full bg-white text-[26px] font-semibold leading-none text-[var(--accent)] shadow-[0_8px_22px_rgba(11,29,74,0.35)] transition active:scale-90 disabled:opacity-50"
          >✕</button>
          <button
            type="button"
            aria-label={`M renmen ${profile.name} — like`}
            title="M renmen / Like"
            disabled={busy}
            onClick={() => commit("like")}
            className="flex h-16 w-16 items-center justify-center rounded-full bg-[var(--accent)] text-[28px] leading-none text-white shadow-[0_8px_22px_rgba(210,16,52,0.45)] transition active:scale-90 disabled:opacity-50"
          >♥</button>
        </div>
      </div>
      <div className="px-4 pb-5 pt-3">
        <button type="button" onClick={() => setShowProfile(true)} aria-label={`Wè pwofil ${profile.name} — see full profile`} className="block w-full text-left">
          <h2 className="truncate pr-40 font-display text-[26px] font-bold leading-tight text-[var(--text)]">{profile.name}, {profile.age}</h2>
          <p className="mt-0.5 truncate pr-40 text-[15px] font-medium text-[var(--text)]">📍 {place(profile)}</p>
        </button>
        <div className="mt-4 flex flex-wrap items-center gap-1.5">
          <span className="rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-[11px] font-semibold text-[var(--dim)]">{profile.gender === "Woman" ? "Fanm" : profile.gender === "Man" ? "Gason" : profile.gender}</span>
          {profile.occupation && <span className="rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-[11px] font-semibold text-[var(--dim)]">💼 {profile.occupation}</span>}
          <button
            type="button"
            aria-label={`Sipè like ${profile.name} — super like`}
            title="Sipè like / Super like"
            disabled={busy}
            onClick={() => commit("super")}
            className="ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-white text-lg leading-none text-[#B97E06] shadow-[0_4px_12px_rgba(11,29,74,0.18)] transition active:scale-90 disabled:opacity-50"
          >★</button>
        </div>
        {profile.tagline && <p className="mt-3 font-display text-[15px] italic text-[var(--accent)]">“{profile.tagline}”</p>}
        {profile.bio && <p className="mt-1.5 text-[15px] leading-relaxed text-[var(--text)]">{profile.bio}</p>}
        <div className="mt-3">
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">Lang / Languages{myLanguages.length > 0 ? " — ✓ = nou pale menm lang" : ""}</p>
          <Chips items={profile.languages} goldItems={myLanguages} />
        </div>
        <div className="mt-3">
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">Enterè / Interests</p>
          <Chips items={profile.interests} />
        </div>
      </div>
      {showProfile && (
        <div className="fixed inset-0 z-40 overflow-y-auto bg-[var(--bg)]" role="dialog" aria-modal="true" aria-label={`Pwofil ${profile.name} — full profile`}>
          <div className="relative mx-auto w-full max-w-xl pb-32">
            <button
              type="button"
              aria-label="Tounen — back to the card"
              onClick={() => setShowProfile(false)}
              className="fixed left-4 top-4 z-50 flex h-11 w-11 items-center justify-center rounded-full bg-white text-2xl font-semibold leading-none text-[var(--navy)] shadow-[0_6px_18px_rgba(11,29,74,0.35)] transition active:scale-90"
            >‹</button>
            {profile.photos.length > 0 ? (
              <img src={profile.photos[0]} alt={`Foto ${profile.name} — photo 1 of ${profile.photos.length}`} className="h-[30rem] w-full object-cover object-[center_25%]" />
            ) : (
              <Avatar profile={profile} />
            )}
            <div className="bg-[var(--surface)] px-4 py-4">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <h2 className="font-display text-[30px] font-bold leading-tight text-[var(--text)]">{profile.name}, {profile.age}</h2>
                  <p className="mt-0.5 text-[15px] font-medium text-[var(--text)]">📍 {place(profile)}</p>
                </div>
                <MemberSafetyMenu token={token} profile={profile} />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <span className="rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-[11px] font-semibold text-[var(--dim)]">{profile.gender === "Woman" ? "Fanm" : profile.gender === "Man" ? "Gason" : profile.gender}</span>
                {profile.occupation && <span className="rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-[11px] font-semibold text-[var(--dim)]">💼 {profile.occupation}</span>}
              </div>
              {profile.tagline && <p className="mt-3 font-display text-[15px] italic text-[var(--accent)]">“{profile.tagline}”</p>}
              {profile.bio && <p className="mt-1.5 text-[15px] leading-relaxed text-[var(--text)]">{profile.bio}</p>}
              <div className="mt-4">
                <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">Lang / Languages{myLanguages.length > 0 ? " — ✓ = nou pale menm lang" : ""}</p>
                <Chips items={profile.languages} goldItems={myLanguages} />
              </div>
              <div className="mt-3">
                <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">Enterè / Interests</p>
                <Chips items={profile.interests} />
              </div>
              {profile.photos.length > 1 && (
                <p className="mt-5 text-center text-xs text-[var(--dim)]">↓ Desann pou w wè lòt foto yo — scroll down for more photos</p>
              )}
            </div>
            {profile.photos.slice(1).map((src, i) => (
              <img
                key={src}
                src={src}
                alt={`Foto ${profile.name} — photo ${i + 2} of ${profile.photos.length}`}
                loading="lazy"
                className="mt-3 h-[30rem] w-full object-cover object-[center_25%]"
              />
            ))}
          </div>
          <div className="fixed inset-x-0 bottom-0 z-50 flex items-center justify-center gap-4 bg-[var(--bg)]/85 px-4 pt-3 backdrop-blur" style={{ paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom))" }}>
            <button
              type="button"
              aria-label={`Pase ${profile.name} — pass`}
              title="Pase / Pass"
              disabled={busy}
              onClick={() => actFromProfile("pass")}
              className="flex h-16 w-16 items-center justify-center rounded-full bg-white text-[26px] font-semibold leading-none text-[var(--accent)] shadow-[0_8px_22px_rgba(11,29,74,0.35)] transition active:scale-90 disabled:opacity-50"
            >✕</button>
            <button
              type="button"
              aria-label={`Sipè like ${profile.name} — super like`}
              title="Sipè like / Super like"
              disabled={busy}
              onClick={() => actFromProfile("super")}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-lg leading-none text-[#B97E06] shadow-[0_6px_18px_rgba(11,29,74,0.3)] transition active:scale-90 disabled:opacity-50"
            >★</button>
            <button
              type="button"
              aria-label={`M renmen ${profile.name} — like`}
              title="M renmen / Like"
              disabled={busy}
              onClick={() => actFromProfile("like")}
              className="flex h-16 w-16 items-center justify-center rounded-full bg-[var(--accent)] text-[28px] leading-none text-white shadow-[0_8px_22px_rgba(210,16,52,0.45)] transition active:scale-90 disabled:opacity-50"
            >♥</button>
          </div>
        </div>
      )}
    </article>
  );
}

function DiscoverTab({ token, onMatch }: { token: string; onMatch: (name: string) => void }) {
  const queryClient = useQueryClient();
  const [city, setCity] = useState("");
  const [gender, setGender] = useState("");
  const [language, setLanguage] = useState("");
  const [myLangOnly, setMyLangOnly] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const cities = useQuery({ queryKey: ["cities"], queryFn: () => api.getCities({}) });
  const languages = useQuery({ queryKey: ["languages"], queryFn: () => api.getLanguages({}) });
  const discover = useQuery({
    queryKey: ["discover", token, city, gender, language, myLangOnly],
    queryFn: () => api.getDiscover({ token, city, gender, language, myLanguageOnly: myLangOnly, maxAge: 99 }),
  });
  const [pinnedId, setPinnedId] = useState<number | null>(null);
  const [undoError, setUndoError] = useState("");
  const swipe = useMutation({
    mutationFn: async (vars: { profileId: number; action: "like" | "pass" | "super" }) => await api.swipe({ token, ...vars }),
    onSuccess: (res, vars) => {
      if (res.matched) onMatch(res.name);
      setPinnedId((cur) => (cur === vars.profileId ? null : cur));
      queryClient.invalidateQueries({ queryKey: ["discover"] });
      queryClient.invalidateQueries({ queryKey: ["matches"] });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
    },
    onError: () => {},
  });
  // Dezyèm chans / Second Chance: bring the last passed profile back on top
  // so it can be liked. Works for passes from earlier sessions too; tapping
  // again walks back to the pass before that.
  const undoPass = useMutation({
    mutationFn: async () => await api.undoLastPass({ token }),
    onSuccess: (res) => {
      setUndoError("");
      setPinnedId(res.profileId);
      setCity(""); setGender(""); setLanguage(""); setMyLangOnly(false);
      queryClient.invalidateQueries({ queryKey: ["discover"] });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
    },
    onError: (e) => setUndoError(e instanceof Error ? e.message : "Dezyèm chans la pa mache — try again."),
  });

  const rawProfiles = discover.data?.profiles ?? [];
  const profiles = pinnedId === null ? rawProfiles : [
    ...rawProfiles.filter((p) => p.id === pinnedId),
    ...rawProfiles.filter((p) => p.id !== pinnedId),
  ];
  const current = profiles[0];
  const lastPassed = discover.data?.lastPassed ?? null;

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-[var(--dim)]">
          {discover.data ? `${discover.data.totalRemaining} moun rete · ${discover.data.matchCount} match` : "Chaje…"}
        </p>
        <button type="button" onClick={() => setShowFilters((v) => !v)} className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 text-sm font-medium" aria-expanded={showFilters}>
          Filtre {showFilters ? "▲" : "▼"}
        </button>
      </div>

      {lastPassed && (
        <button
          type="button"
          disabled={undoPass.isPending}
          onClick={() => undoPass.mutate()}
          aria-label={`Dezyèm chans — Second Chance, bring back ${lastPassed.name}`}
          title="Dezyèm chans / Second Chance"
          className="mt-3 w-full rounded-full border-2 border-[#E8A317] bg-[#E8A317]/10 py-2.5 text-sm font-bold text-[var(--text)] transition active:scale-[0.99] disabled:opacity-50"
        >
          ↩ Dezyèm chans — Second Chance: {lastPassed.name}
        </button>
      )}
      {undoError && <p className="mt-2 text-center text-sm text-[var(--accent)]">{undoError}</p>}

      {showFilters && (
        <div className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-xs font-medium text-[var(--dim)]">Vil / City</span>
              <select aria-label="Filter by city" value={city} onChange={(e) => setCity(e.target.value)} className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-2 text-sm">
                <option value="">Tout kote</option>
                {(cities.data?.cities ?? []).map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-medium text-[var(--dim)]">M ap chèche</span>
              <select aria-label="Filter by gender" value={gender} onChange={(e) => setGender(e.target.value)} className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-2 text-sm">
                <option value="">Tout moun</option>
                <option value="Woman">Fanm / Women</option>
                <option value="Man">Gason / Men</option>
              </select>
            </label>
            <label className="block col-span-2">
              <span className="text-xs font-medium text-[var(--dim)]">Lang / Language they speak</span>
              <select aria-label="Filter by language" value={language} onChange={(e) => { setLanguage(e.target.value); if (e.target.value) setMyLangOnly(false); }} className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-2 text-sm">
                <option value="">Tout lang</option>
                {(languages.data?.languages ?? []).map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
            </label>
          </div>
          <button
            type="button"
            aria-pressed={myLangOnly}
            onClick={() => { setMyLangOnly((v) => !v); if (!myLangOnly) setLanguage(""); }}
            className={`mt-3 w-full rounded-full py-2.5 text-sm font-semibold transition ${myLangOnly ? "bg-[#E8A317] text-white" : "border border-[var(--border)] bg-[var(--bg)] text-[var(--text)]"}`}
          >
            🗣️ Pale lang mwen — only people who speak my language
          </button>
          {myLangOnly && discover.data && discover.data.myLanguages.length > 0 && (
            <p className="mt-2 text-center text-xs text-[var(--dim)]">Lang ou pale: {discover.data.myLanguages.join(" · ")}</p>
          )}
        </div>
      )}

      <div className="mt-4">
        {current ? (
          <>
            <SwipeCard
              key={current.id}
              profile={current}
              myLanguages={discover.data?.myLanguages ?? []}
              swiping={swipe.isPending}
              token={token}
              onSwipe={async (profileId, action) => { await swipe.mutateAsync({ profileId, action }); }}
            />
            <p className="mt-3 text-center text-xs text-[var(--dim)]">Peze foto a pou w wè pwofil la · glise agoch pou pase ✕ · adwat pou renmen ♥</p>
          </>
        ) : discover.isPending ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center text-[var(--dim)]">Ap chaje pwofil yo…</div>
        ) : discover.data?.needsLanguages ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center">
            <p className="text-4xl" aria-hidden="true">🗣️</p>
            <h2 className="mt-3 font-display text-2xl font-bold">Di nou ki lang ou pale</h2>
            <p className="mt-2 text-sm text-[var(--dim)]">Add the languages you speak in your profile first — then Karès can show you only people who speak your language.</p>
            <button type="button" onClick={() => setMyLangOnly(false)} className="mt-4 rounded-full bg-[var(--navy)] px-5 text-sm font-semibold text-white dark:bg-[var(--accent)]">Wè tout moun</button>
          </div>
        ) : (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center">
            <p className="text-4xl" aria-hidden="true">🌺</p>
            <h2 className="mt-3 font-display text-2xl font-bold">Ou wè tout moun!</h2>
            <p className="mt-2 text-sm text-[var(--dim)]">You've seen everyone in the founding community for now. Change your filters, check your matches, or start over from your profile tab.</p>
            {(city || gender || language || myLangOnly) && (
              <button type="button" onClick={() => { setCity(""); setGender(""); setLanguage(""); setMyLangOnly(false); }} className="mt-4 rounded-full bg-[var(--navy)] px-5 text-sm font-semibold text-white dark:bg-[var(--accent)]">Efase filtre yo</button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function MatchesTab({ token, onOpenChat }: { token: string; onOpenChat: (matchId: number) => void }) {
  const matches = useQuery({ queryKey: ["matches", token], queryFn: () => api.getMatches({ token }) });
  const list = matches.data?.matches ?? [];
  if (matches.isPending) return <p className="py-10 text-center text-[var(--dim)]">Ap chaje match yo…</p>;
  if (list.length === 0) {
    return (
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center">
        <p className="text-4xl" aria-hidden="true">💌</p>
        <h2 className="mt-3 font-display text-2xl font-bold">Pokò gen match</h2>
        <p className="mt-2 text-sm text-[var(--dim)]">No matches yet. When you like someone who already liked you, they'll appear here — epi konvèsasyon an ka kòmanse.</p>
      </div>
    );
  }
  return (
    <ul className="space-y-3">
      {list.map((m) => (
        <li key={m.matchId}>
          <button type="button" onClick={() => onOpenChat(m.matchId)} className="flex w-full items-center gap-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-3 text-left active:scale-[0.99] transition" aria-label={`Open conversation with ${m.profile.name}`}>
            <Avatar profile={m.profile} size="md" />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className="font-display text-lg font-bold truncate">{m.profile.name}, {m.profile.age}</span>
                <span className="shrink-0 rounded-full bg-[var(--accent)]/10 px-2 py-0.5 text-[11px] font-semibold text-[var(--accent)]">MATCH</span>
              </span>
              <span className="block text-sm font-medium">📍 {place(m.profile)}{m.profile.occupation ? ` · 💼 ${m.profile.occupation}` : ""}</span>
              <span className="mt-1 block truncate text-sm text-[var(--text)]">{m.lastMessage}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function ConversationView({ token, matchId, onBack }: { token: string; matchId: number; onBack: () => void }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const convo = useQuery({ queryKey: ["conversation", token, matchId], queryFn: () => api.getConversation({ token, matchId }) });
  const send = useMutation({
    mutationFn: async (text: string) => await api.sendMessage({ token, matchId, text }),
    onSuccess: () => {
      setDraft("");
      queryClient.invalidateQueries({ queryKey: ["conversation"] });
      queryClient.invalidateQueries({ queryKey: ["matches"] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Message didn't send — try again."),
  });
  const bottomRef = useRef<HTMLDivElement>(null);
  const msgs = convo.data?.messages ?? [];
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs.length]);

  const profile = convo.data?.profile;
  return (
    <div>
      <div className="flex items-center gap-3">
        <button type="button" onClick={onBack} className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 text-sm font-medium" aria-label="Back to matches">← Match yo</button>
        {profile && <Avatar profile={profile} size="sm" />}
        {profile && (
          <div className="min-w-0 flex-1">
            <p className="font-display text-lg font-bold leading-tight truncate">{profile.name}, {profile.age}</p>
            <p className="text-sm font-medium truncate">📍 {place(profile)} · “{profile.tagline}”</p>
          </div>
        )}
        {profile && <MemberSafetyMenu token={token} profile={profile} matchId={matchId} onDone={onBack} />}
      </div>

      <div className="mt-4 space-y-2.5">
        {convo.isPending && <p className="text-center text-[var(--dim)]">Ap chaje konvèsasyon an…</p>}
        {msgs.map((msg) => (
          <div key={msg.id} className={`flex ${msg.sender === "me" ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[82%] rounded-3xl px-4 py-2.5 text-[15px] leading-snug ${msg.sender === "me" ? "bg-[var(--navy)] text-white rounded-br-md dark:bg-[var(--accent)]" : "bg-[var(--surface)] border border-[var(--border)] rounded-bl-md"}`}>
              {msg.text}
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      <form
        className="sticky bottom-4 mt-4"
        onSubmit={(e) => {
          e.preventDefault();
          setError("");
          if (!draft.trim()) { setError("Ekri yon mesaj anvan w voye l."); return; }
          send.mutate(draft.trim());
        }}
      >
        <div className="flex gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-sm">
          <input
            {...FIELDS.sendMessage.text}
            aria-label="Message text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Ekri yon mesaj… / Say bonjou…"
            className="min-w-0 flex-1 bg-transparent px-3 text-[15px] outline-none"
          />
          <button type="submit" disabled={send.isPending} className="shrink-0 rounded-full bg-[var(--accent)] px-5 text-sm font-semibold text-white disabled:opacity-50">Voye</button>
        </div>
        {error && <p className="mt-2 text-center text-sm text-[var(--accent)]">{error}</p>}
      </form>
    </div>
  );
}

// Own-profile photo slider: swipe (or arrows/dots) through your photos and
// switch the main profile photo right from the slide you're viewing.
function OwnPhotoSlider({ photos, busy, onSetPrimary }: {
  photos: { id: number; url: string }[];
  busy: boolean;
  onSetPrimary: (photoId: number) => void;
}) {
  const [index, setIndex] = useState(0);
  const startX = useRef<number | null>(null);
  const total = photos.length;
  useEffect(() => { if (index > total - 1) setIndex(Math.max(0, total - 1)); }, [total, index]);
  if (total === 0) return null;
  const current = photos[Math.min(index, total - 1)] ?? photos[0]!;
  const go = (dir: number) => setIndex((i) => (i + dir + total) % total);
  const isMain = current.id === photos[0]?.id;
  return (
    <div className="mt-3">
      <div
        className="relative w-full touch-pan-y select-none overflow-hidden rounded-2xl bg-[var(--surface-alt)]"
        role="region"
        aria-roledescription="carousel"
        aria-label="Foto pwofil ou — your profile photos, swipe to slide"
        onPointerDown={(e) => { startX.current = e.clientX; }}
        onPointerUp={(e) => {
          if (startX.current === null) return;
          const dx = e.clientX - startX.current;
          startX.current = null;
          if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1);
        }}
        onPointerCancel={() => { startX.current = null; }}
      >
        <img
          src={current.url}
          alt={`Foto ${index + 1} sou ${total} — your photo ${index + 1} of ${total}`}
          draggable={false}
          className="h-[24rem] w-full object-contain sm:h-[28rem]"
        />
        {total > 1 && (
          <div className="absolute inset-x-3 top-3 flex gap-1" aria-hidden="true">
            {photos.map((ph, i) => (
              <span key={ph.id} className={`h-1 flex-1 rounded-full ${i === index ? "bg-white shadow" : "bg-white/40"}`} />
            ))}
          </div>
        )}
        <span className="absolute left-3 top-6 rounded-full bg-black/55 px-2.5 py-1 text-xs font-semibold text-white backdrop-blur-sm">{index + 1}/{total}</span>
        {isMain && <span className="absolute right-3 top-6 rounded-full bg-[var(--navy)]/85 px-2.5 py-1 text-[11px] font-bold text-white">PRENSIPAL</span>}
        {total > 1 && (
          <>
            <button type="button" aria-label="Foto anvan — previous photo" onClick={() => go(-1)} className="absolute left-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-2xl leading-none text-white backdrop-blur-sm active:scale-90">‹</button>
            <button type="button" aria-label="Foto apre — next photo" onClick={() => go(1)} className="absolute right-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-2xl leading-none text-white backdrop-blur-sm active:scale-90">›</button>
          </>
        )}
        {!isMain && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onSetPrimary(current.id)}
            aria-label={`Mete foto ${index + 1} sa kòm prensipal — make photo ${index + 1} your main profile photo`}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-[var(--navy)] px-4 py-2 text-sm font-bold text-white shadow-lg disabled:opacity-50 dark:bg-[var(--accent)]"
          >
            ★ Mete sa kòm prensipal / Set this as main
          </button>
        )}
      </div>
      {total > 1 && (
        <div className="mt-2 flex items-center justify-center gap-1.5">
          {photos.map((ph, i) => (
            <button
              key={ph.id}
              type="button"
              aria-label={`Ale nan foto ${i + 1} — go to photo ${i + 1}`}
              aria-current={i === index}
              onClick={() => setIndex(i)}
              className={`h-2.5 rounded-full transition-all ${i === index ? "w-6 bg-[var(--accent)]" : "w-2.5 bg-[var(--border)]"}`}
            />
          ))}
        </div>
      )}
      <p className="mt-1.5 text-center text-xs text-[var(--dim)]">Glise foto a pou w wè lòt yo — swipe the photo to slide through them. Peze ★ Mete sa kòm prensipal pou w chanje foto prensipal la.</p>
    </div>
  );
}

function ProfileTab({ token, isModerator, onShowLegal, onSignedOut }: {
  token: string;
  isModerator: boolean;
  onShowLegal: (doc: "privacy" | "terms") => void;
  onSignedOut: () => void;
}) {
  const queryClient = useQueryClient();
  const mine = useQuery({ queryKey: ["my-profile", token], queryFn: () => api.getMyProfile({ token }) });
  const stats = useQuery({ queryKey: ["stats", token], queryFn: () => api.getStats({ token }) });
  const [name, setName] = useState("");
  const [age, setAge] = useState("");
  const [gender, setGender] = useState("Man");
  const [lookingFor, setLookingFor] = useState("Woman");
  const [city, setCity] = useState("");
  const [country, setCountry] = useState("");
  const [bio, setBio] = useState("");
  const [languages, setLanguages] = useState("");
  const [interests, setInterests] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (mine.data && !loaded) {
      const p = mine.data.profile;
      setName(p.name); setAge(p.age ? String(p.age) : ""); setGender(p.gender || "Man");
      setLookingFor(p.lookingFor || "Woman"); setCity(p.city); setCountry(p.country || ""); setBio(p.bio);
      setLanguages(p.languages.join(", ")); setInterests(p.interests.join(", "));
      setLoaded(true);
    }
  }, [mine.data, loaded]);

  const save = useMutation({
    mutationFn: async () => await api.saveMyProfile({
      token,
      name: name.trim(), age: Number(age), gender, lookingFor, city: city.trim(), country: country.trim(),
      bio: bio.trim(), languages: languages.trim(), interests: interests.trim(),
    }),
    onSuccess: () => { setSaved(true); queryClient.invalidateQueries({ queryKey: ["my-profile"] }); },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't save — check the fields and try again."),
  });

  const reset = useMutation({
    mutationFn: async () => await api.resetDiscovery({ token }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["discover"] });
      queryClient.invalidateQueries({ queryKey: ["matches"] });
      queryClient.invalidateQueries({ queryKey: ["stats"] });
    },
    onError: () => {},
  });

  // Safety: blocked members I can unblock.
  const blocked = useQuery({ queryKey: ["blocked", token], queryFn: () => api.getBlockedMembers({ token }) });
  const unblock = useMutation({
    mutationFn: async (blockedAccountId: number) => await api.unblockMember({ token, blockedAccountId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["blocked"] });
      queryClient.invalidateQueries({ queryKey: ["discover"] });
    },
    onError: () => {},
  });

  // Moderation (moderator accounts only): the report queue and sample profiles.
  const reports = useQuery({ queryKey: ["reports", token], queryFn: () => api.getReports({ token }), enabled: isModerator });
  const passwordResets = useQuery({ queryKey: ["password-resets", token], queryFn: () => api.listPasswordResets({ token }), enabled: isModerator });
  const resolveReport = useMutation({
    mutationFn: async (vars: { reportId: number; status: "reviewed" | "dismissed" }) => await api.resolveReport({ token, ...vars }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["reports"] }),
    onError: () => {},
  });
  // Moderator team: promote / demote other real members.
  const [moderatorSearch, setModeratorSearch] = useState("");
  const [moderatorError, setModeratorError] = useState("");
  const moderatorMembers = useQuery({ queryKey: ["moderator-members", token], queryFn: () => api.listModeratableMembers({ token }), enabled: isModerator });
  const setModerator = useMutation({
    mutationFn: async (vars: { targetAccountId: number; makeModerator: boolean }) => await api.setModerator({ token, ...vars }),
    onSuccess: () => {
      setModeratorError("");
      queryClient.invalidateQueries({ queryKey: ["moderator-members"] });
      queryClient.invalidateQueries({ queryKey: ["session"] });
    },
    onError: (e) => setModeratorError(e instanceof Error ? e.message : "Chanjman modérasyon an pa t mache — try again."),
  });
  const sampleProfiles = useQuery({ queryKey: ["sample-profiles", token], queryFn: () => api.listSampleProfiles({ token }), enabled: isModerator });
  const removeSample = useMutation({
    mutationFn: async (profileId: number) => await api.removeReportedProfile({ token, profileId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sample-profiles"] });
      queryClient.invalidateQueries({ queryKey: ["discover"] });
      queryClient.invalidateQueries({ queryKey: ["matches"] });
    },
    onError: () => {},
  });

  // Permanent account deletion, confirmed with the account password.
  const [showDelete, setShowDelete] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const deleteAccount = useMutation({
    mutationFn: async () => await api.deleteAccount({ token, password: deletePassword }),
    onSuccess: () => onSignedOut(),
    onError: (e) => setDeleteError(e instanceof Error ? e.message : "Kont la pa t efase — try again."),
  });

  const photoInputRef = useRef<HTMLInputElement>(null);
  const [photoError, setPhotoError] = useState("");
  const invalidatePhotos = () => {
    queryClient.invalidateQueries({ queryKey: ["my-profile"] });
    queryClient.invalidateQueries({ queryKey: ["discover"] });
    queryClient.invalidateQueries({ queryKey: ["matches"] });
  };
  const uploadPhoto = useMutation({
    mutationFn: async (files: File[]) => {
      for (const f of files) {
        await api.uploadPhoto({ token, image: await preparePhoto(f) });
      }
    },
    onSuccess: () => { setPhotoError(""); invalidatePhotos(); },
    onError: (e) => setPhotoError(e instanceof Error ? e.message : "Foto a pa t monte — the photo didn't upload. Try again."),
  });
  const removePhoto = useMutation({
    mutationFn: async (photoId: number) => await api.removePhoto({ token, photoId }),
    onSuccess: () => { setPhotoError(""); invalidatePhotos(); },
    onError: (e) => setPhotoError(e instanceof Error ? e.message : "Foto a pa t retire — try again."),
  });
  const setPrimary = useMutation({
    mutationFn: async (photoId: number) => await api.setPrimaryPhoto({ token, photoId }),
    onSuccess: () => { setPhotoError(""); invalidatePhotos(); },
    onError: (e) => setPhotoError(e instanceof Error ? e.message : "Foto a pa t vin prensipal — try again."),
  });
  const myPhotos = mine.data?.profile.photos ?? [];
  const photoBusy = uploadPhoto.isPending || removePhoto.isPending || setPrimary.isPending;

  const inputCls = "mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[15px]";
  const labelCls = "block text-sm font-medium";

  const displayName = mine.data?.profile.name || name;
  const mainPhoto = myPhotos[0];

  return (
    <div className="space-y-5">
      <section className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
        <div className="relative h-36 overflow-hidden" style={{ background: "linear-gradient(120deg,#0B1D4A 0%,#2B5EA6 45%,#D21034 130%)" }} aria-hidden="true">
          {mainPhoto && <img src={mainPhoto.url} alt="" className="absolute inset-0 h-full w-full object-cover object-[center_25%] opacity-60" />}
          {!mainPhoto && <div className="absolute inset-0 opacity-25" style={{ backgroundImage: "radial-gradient(circle at 18% 30%, white 1.5px, transparent 1.5px), radial-gradient(circle at 82% 65%, white 1.5px, transparent 1.5px)", backgroundSize: "30px 30px, 38px 38px" }} />}
        </div>
        <div className="px-5 pb-5">
          <div className="relative z-10 -mt-12 flex items-end gap-3">
            {mainPhoto ? (
              <img src={mainPhoto.url} alt="Foto pwofil ou — your profile photo" className="h-24 w-24 shrink-0 rounded-full border-4 border-[var(--surface)] object-cover" />
            ) : (
              <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-full border-4 border-[var(--surface)] bg-[var(--surface-alt)] font-display text-3xl font-bold text-[var(--dim)]" aria-hidden="true">
                {displayName ? initials(displayName) : "📷"}
              </div>
            )}
            <div className="min-w-0 pb-1">
              <h2 className="truncate font-display text-2xl font-bold leading-tight">{displayName || "Pwofil mwen"}{mine.data?.profile.age ? `, ${mine.data.profile.age}` : ""}</h2>
              <p className="truncate text-sm text-[var(--dim)]">{mine.data?.profile.city ? place(mine.data.profile) : city || "Ajoute vil ou anba a"}</p>
            </div>
          </div>
          {mine.data?.profile.bio ? (
            <p className="mt-3 whitespace-pre-line text-sm">{mine.data.profile.bio}</p>
          ) : (
            <p className="mt-3 text-sm text-[var(--dim)]">Ajoute yon bio anba a — add a bio below so people know you.</p>
          )}
        </div>
      </section>

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="font-display text-xl font-bold">Foto / Photos</h3>
          <p className="text-sm font-semibold text-[var(--dim)]">{myPhotos.length}/{MAX_PHOTOS} foto</p>
        </div>
        {myPhotos.length < MIN_PHOTOS ? (
          <p className="mt-1.5 rounded-xl bg-[#E8A317]/15 px-3 py-2 text-sm font-medium text-[#8A5E00] dark:text-[#E8A317]">
            Ou bezwen omwen {MIN_PHOTOS} foto sou pwofil ou — ajoute {MIN_PHOTOS - myPhotos.length} foto ankò. You need at least {MIN_PHOTOS} photos on your profile.
          </p>
        ) : (
          <p className="mt-1.5 text-sm font-medium text-emerald-600">✓ Ou gen {MIN_PHOTOS} foto oswa plis — pwofil ou pare!</p>
        )}
        <input
          ref={photoInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          aria-label="Choose profile photos"
          className="sr-only"
          onChange={(e) => {
            const picked = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (picked.length === 0) return;
            const room = MAX_PHOTOS - myPhotos.length;
            if (room <= 0) { setPhotoError(`Ou gen ${MAX_PHOTOS} foto deja — you already have the maximum of ${MAX_PHOTOS} photos.`); return; }
            setPhotoError("");
            uploadPhoto.mutate(picked.slice(0, room));
          }}
        />
        <OwnPhotoSlider photos={myPhotos} busy={photoBusy} onSetPrimary={(id) => setPrimary.mutate(id)} />
        <div className="mt-3 grid grid-cols-3 gap-2">
          {myPhotos.map((ph, i) => (
            <div key={ph.id} className="group relative aspect-square overflow-hidden rounded-xl">
              <img src={ph.url} alt={`Foto ${i + 1} sou pwofil ou — your profile photo ${i + 1}`} className="absolute inset-0 h-full w-full object-cover" />
              {i === 0 && <span className="absolute left-1.5 top-1.5 rounded-full bg-[var(--navy)]/85 px-2 py-0.5 text-[10px] font-bold text-white">PRENSIPAL</span>}
              <span className="absolute bottom-1.5 left-1.5 right-1.5 flex items-end gap-1">
                {i !== 0 && (
                  <button type="button" aria-label={`Mete foto ${i + 1} sa kòm prensipal — make photo ${i + 1} the main photo`} disabled={photoBusy} onClick={() => setPrimary.mutate(ph.id)} className="flex min-h-8 flex-1 items-center justify-center rounded-full bg-black/55 px-1.5 py-1 text-center text-[10px] font-semibold leading-tight text-white backdrop-blur-sm disabled:opacity-50">★ Mete sa kòm prensipal</button>
                )}
                <button type="button" aria-label={`Retire foto ${i + 1} — remove photo ${i + 1}`} disabled={photoBusy} onClick={() => removePhoto.mutate(ph.id)} className="flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-sm text-white backdrop-blur-sm disabled:opacity-50">✕</button>
              </span>
            </div>
          ))}
          {myPhotos.length < MAX_PHOTOS && (
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              disabled={photoBusy}
              aria-label="Add photos to your profile"
              className="flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-[var(--border)] bg-[var(--surface-alt)] text-[var(--dim)] disabled:opacity-50"
            >
              <span className="text-3xl leading-none" aria-hidden="true">＋</span>
              <span className="px-1 text-center text-xs font-semibold">{uploadPhoto.isPending ? "Ap monte…" : "Ajoute foto"}</span>
            </button>
          )}
        </div>
        <p className="mt-2 text-xs text-[var(--dim)]">Foto w yo parèt sou pwofil ou nan Dekouvri — your photos show on your profile in Discover. Peze <strong>★ Mete sa kòm prensipal</strong> sou nenpòt foto pou w chanje foto prensipal la — tap ★ Mete sa kòm prensipal on any photo to make it your main photo.</p>
        {photoError && <p className="mt-1.5 text-sm font-medium text-[var(--accent)]">{photoError}</p>}
      </section>

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h3 className="font-display text-xl font-bold">Sou mwen / About me</h3>
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            setError(""); setSaved(false);
            if (!name.trim()) { setError("Non ou obligatwa — your name is required."); return; }
            const a = Number(age);
            if (!age || Number.isNaN(a) || a < 18 || a > 99) { setError("Laj ou dwe ant 18 ak 99 — age must be 18–99."); return; }
            if (!city.trim()) { setError("Vil ou obligatwa — your city is required."); return; }
            save.mutate();
          }}
        >
          <div className="grid grid-cols-[1fr_96px] gap-3">
            <label className={labelCls}>Non / Prenon
              <input {...FIELDS.saveMyProfile.name} value={name} onChange={(e) => setName(e.target.value)} placeholder="egzanp: Kerly" className={inputCls} />
            </label>
            <label className={labelCls}>Laj / Age
              <input {...FIELDS.saveMyProfile.age} inputMode="numeric" value={age} onChange={(e) => setAge(e.target.value)} placeholder="28" className={inputCls} />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className={labelCls}>Mwen se / I am
              <select aria-label="My gender" value={gender} onChange={(e) => setGender(e.target.value)} className={inputCls}>
                <option value="Man">Gason / Man</option>
                <option value="Woman">Fanm / Woman</option>
              </select>
            </label>
            <label className={labelCls}>M ap chèche / Looking for
              <select aria-label="Looking for" value={lookingFor} onChange={(e) => setLookingFor(e.target.value)} className={inputCls}>
                <option value="Woman">Fanm / Women</option>
                <option value="Man">Gason / Men</option>
                <option value="Everyone">Tout moun / Everyone</option>
              </select>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className={labelCls}>Vil / City
              <input {...FIELDS.saveMyProfile.city} value={city} onChange={(e) => setCity(e.target.value)} placeholder="egzanp: Taunton, MA" className={inputCls} />
            </label>
            <label className={labelCls}>Peyi / Country
              <input {...FIELDS.saveMyProfile.country} value={country} onChange={(e) => setCountry(e.target.value)} placeholder="egzanp: USA · Ayiti" className={inputCls} />
            </label>
          </div>
          <label className={labelCls}>Bio
            <textarea {...FIELDS.saveMyProfile.bio} value={bio} onChange={(e) => setBio(e.target.value)} rows={3} placeholder="Pale de ou menm — kote w soti, sa w renmen, sa w ap chèche…" className={inputCls} />
          </label>
          <label className={labelCls}>Lang / Languages <span className="font-normal text-[var(--dim)]">(separe ak vigil)</span>
            <input {...FIELDS.saveMyProfile.languages} value={languages} onChange={(e) => setLanguages(e.target.value)} placeholder="Kreyòl, English, French" className={inputCls} />
          </label>
          <label className={labelCls}>Enterè / Interests <span className="font-normal text-[var(--dim)]">(separe ak vigil)</span>
            <input {...FIELDS.saveMyProfile.interests} value={interests} onChange={(e) => setInterests(e.target.value)} placeholder="Kompa, Griot, Travel, Church" className={inputCls} />
          </label>
          {error && <p className="text-sm font-medium text-[var(--accent)]">{error}</p>}
          {saved && <p className="text-sm font-medium text-emerald-600">✓ Pwofil ou anrejistre!</p>}
          <button type="submit" disabled={save.isPending} className="w-full rounded-full bg-[var(--accent)] py-3 font-semibold text-white disabled:opacity-50">
            {save.isPending ? "Ap anrejistre…" : "Anrejistre pwofil la"}
          </button>
        </form>
      </section>

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h3 className="font-display text-xl font-bold">Aktivite ou</h3>
        <div className="mt-3 grid grid-cols-4 gap-2 text-center">
          {[
            { n: stats.data?.likes ?? 0, l: "Like" },
            { n: stats.data?.supers ?? 0, l: "Sipè" },
            { n: stats.data?.matches ?? 0, l: "Match" },
            { n: stats.data?.messages ?? 0, l: "Mesaj" },
          ].map((s) => (
            <div key={s.l} className="rounded-2xl bg-[var(--surface-alt)] py-3">
              <p className="font-display text-2xl font-bold">{s.n}</p>
              <p className="text-xs text-[var(--dim)]">{s.l}</p>
            </div>
          ))}
        </div>
        <button
          type="button"
          disabled={reset.isPending}
          onClick={() => reset.mutate()}
          className="mt-4 w-full rounded-full border border-[var(--border)] py-2.5 text-sm font-medium disabled:opacity-50"
        >
          Rekòmanse — clear swipes, matches & messages
        </button>
        <p className="mt-2 text-center text-xs text-[var(--dim)]">Your profile is visible to other members in discovery. Founding community members are sample profiles so you can try the full experience; real members who sign up appear in discovery too.</p>
      </section>

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h3 className="font-display text-xl font-bold">Sekirite / Safety</h3>
        <p className="mt-1 text-sm text-[var(--dim)]">Ou ka rapòte oswa bloke nenpòt manm ak bouton ⋯ sou pwofil li oswa nan konvèsasyon an. / You can report or block any member with the ⋯ button on their profile or in your conversation.</p>
        <h4 className="mt-4 text-sm font-semibold">Manm ou bloke / Members you blocked</h4>
        {(blocked.data?.blocked.length ?? 0) === 0 ? (
          <p className="mt-1.5 text-sm text-[var(--dim)]">Ou poko bloke pèsonn. / You haven't blocked anyone.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {(blocked.data?.blocked ?? []).map((b) => (
              <li key={b.accountId} className="flex items-center gap-3 rounded-2xl bg-[var(--surface-alt)] px-3.5 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{b.name}</span>
                  {b.city && <span className="block truncate text-xs text-[var(--dim)]">{b.city}</span>}
                </span>
                <button type="button" disabled={unblock.isPending} onClick={() => unblock.mutate(b.accountId)} className="shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 text-sm font-medium disabled:opacity-50">Debloke / Unblock</button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => onShowLegal("privacy")} className="rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-medium">Règleman Konfidansyalite / Privacy Policy</button>
          <button type="button" onClick={() => onShowLegal("terms")} className="rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-medium">Kondisyon Sèvis / Terms of Service</button>
        </div>
      </section>

      {isModerator && (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h3 className="font-display text-xl font-bold">Modérasyon / Moderation</h3>
          {(passwordResets.data?.resets.length ?? 0) > 0 && (
            <div className="mt-3 rounded-2xl bg-[var(--surface-alt)] px-3.5 py-3">
              <h4 className="text-sm font-semibold">Kòd reset modpas / Password reset codes</h4>
              <p className="mt-1 text-sm text-[var(--dim)]">Manm sa yo mande reset — ba yo kòd yo. Kòd yo ekspire nan 1 èdtan. / These members requested a reset — give them their code. Codes expire in 1 hour.</p>
              <ul className="mt-2 space-y-1.5">
                {(passwordResets.data?.resets ?? []).map((r) => (
                  <li key={r.email} className="flex items-center justify-between gap-2 rounded-xl bg-[var(--surface)] px-3 py-2 text-sm">
                    <span className="min-w-0 truncate">{r.name} · {r.email}</span>
                    <span className="shrink-0 font-mono font-bold">{r.code}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="mt-3 rounded-2xl bg-[var(--surface-alt)] px-3.5 py-3">
            <h4 className="text-sm font-semibold">Ekip modérasyon an / Moderator team</h4>
            <p className="mt-1 text-sm text-[var(--dim)]">Bay yon lòt manm pouvwa modérasyon — l ap ka wè rapò yo, retire pwofil egzanp yo, epi ede ak sekirite a, menm jan avè w. / Give another member moderator access — they'll be able to see reports, remove sample profiles, and handle safety, just like you. Retire aksè a nenpòt lè. / You can remove access at any time.</p>
            <label className="mt-3 block text-sm font-medium">Chèche yon manm / Find a member
              <input value={moderatorSearch} onChange={(e) => setModeratorSearch(e.target.value)} placeholder="Non oswa email — name or email" aria-label="Search members to make moderator" className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[15px]" />
            </label>
            {moderatorError && <p className="mt-2 text-sm font-medium text-[var(--accent)]">{moderatorError}</p>}
            {moderatorMembers.isPending ? (
              <p className="mt-3 text-sm text-[var(--dim)]">Ap chaje manm yo… / Loading members…</p>
            ) : (moderatorMembers.data?.members.length ?? 0) === 0 ? (
              <p className="mt-3 text-sm text-[var(--dim)]">Pokò gen lòt manm ki enskri. / No other members have signed up yet — someone has to create a Karès account first before you can make them a moderator.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {(moderatorMembers.data?.members ?? [])
                  .filter((m) => {
                    const q = moderatorSearch.trim().toLowerCase();
                    if (!q) return true;
                    return m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q) || m.city.toLowerCase().includes(q);
                  })
                  .map((m) => (
                    <li key={m.accountId} className="flex items-center gap-3 rounded-2xl bg-[var(--surface)] px-3.5 py-2.5">
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate font-medium">{m.name}</span>
                          {m.isSelf && <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-semibold text-[var(--dim)]">OU / YOU</span>}
                          {m.isModerator && <span className="rounded-full bg-[var(--navy)] px-2 py-0.5 text-[11px] font-semibold text-white dark:bg-[var(--accent)]">MODÉRATÈ / MODERATOR</span>}
                        </span>
                        <span className="block truncate text-xs text-[var(--dim)]">{m.email}{m.city ? ` · ${m.city}` : ""}</span>
                      </span>
                      {m.isModerator ? (
                        <button
                          type="button"
                          disabled={setModerator.isPending || (moderatorMembers.data?.moderatorCount ?? 0) <= 1}
                          title={(moderatorMembers.data?.moderatorCount ?? 0) <= 1 ? "Karès must always keep at least one moderator" : undefined}
                          onClick={() => { setModeratorError(""); setModerator.mutate({ targetAccountId: m.accountId, makeModerator: false }); }}
                          className="shrink-0 rounded-full border border-[var(--accent)] px-3.5 text-sm font-medium text-[var(--accent)] disabled:opacity-50"
                        >Retire / Remove</button>
                      ) : (
                        <button
                          type="button"
                          disabled={setModerator.isPending}
                          onClick={() => { setModeratorError(""); setModerator.mutate({ targetAccountId: m.accountId, makeModerator: true }); }}
                          className="shrink-0 rounded-full bg-[var(--navy)] px-3.5 text-sm font-semibold text-white disabled:opacity-50 dark:bg-[var(--accent)]"
                        >Fè l modératè / Make moderator</button>
                      )}
                    </li>
                  ))}
              </ul>
            )}
            {(moderatorMembers.data?.members ?? []).filter((m) => {
              const q = moderatorSearch.trim().toLowerCase();
              if (!q) return false;
              return !(m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q) || m.city.toLowerCase().includes(q));
            }).length > 0 && (moderatorMembers.data?.members ?? []).filter((m) => {
              const q = moderatorSearch.trim().toLowerCase();
              return m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q) || m.city.toLowerCase().includes(q);
            }).length === 0 && (
              <p className="mt-2 text-sm text-[var(--dim)]">Nou pa jwenn manm sa a. / No member matches that search.</p>
            )}
            <p className="mt-2 text-xs text-[var(--dim)]">Karès ap toujou kenbe omwen yon modératè — ou pa ka retire dènye a. / Karès always keeps at least one moderator, so the last one can't be removed.</p>
          </div>
          <p className="mt-4 text-sm font-semibold">Rapò / Reports</p>
          <p className="mt-1 text-sm text-[var(--dim)]">Rapò manm yo voye. / Reports members have filed.</p>
          {(reports.data?.reports.length ?? 0) === 0 ? (
            <p className="mt-3 text-sm text-[var(--dim)]">Pokò gen rapò. / No reports yet.</p>
          ) : (
            <ul className="mt-3 space-y-2.5">
              {(reports.data?.reports ?? []).map((r) => (
                <li key={r.id} className="rounded-2xl bg-[var(--surface-alt)] px-3.5 py-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="font-medium">{r.reportedName}{r.reportedCity ? <span className="text-sm font-normal text-[var(--dim)]"> · {r.reportedCity}</span> : null}</p>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${r.status === "pending" ? "bg-[#E8A317]/20 text-[#8A5E00] dark:text-[#E8A317]" : "bg-[var(--surface)] text-[var(--dim)]"}`}>{r.status === "pending" ? "ANN ATANT / PENDING" : r.status === "reviewed" ? "TRETE / REVIEWED" : "REJTE / DISMISSED"}</span>
                  </div>
                  <p className="mt-0.5 text-sm">{reasonLabel(r.reason)}</p>
                  {r.details && <p className="mt-0.5 text-sm text-[var(--dim)]">“{r.details}”</p>}
                  <p className="mt-0.5 text-xs text-[var(--dim)]">{new Date(r.createdAt).toLocaleDateString()}</p>
                  {r.status === "pending" && (
                    <div className="mt-2 flex gap-2">
                      <button type="button" disabled={resolveReport.isPending} onClick={() => resolveReport.mutate({ reportId: r.id, status: "reviewed" })} className="rounded-full bg-[var(--navy)] px-3.5 text-sm font-semibold text-white disabled:opacity-50 dark:bg-[var(--accent)]">Make l trete / Mark reviewed</button>
                      <button type="button" disabled={resolveReport.isPending} onClick={() => resolveReport.mutate({ reportId: r.id, status: "dismissed" })} className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 text-sm font-medium disabled:opacity-50">Rejte / Dismiss</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {(sampleProfiles.data?.profiles.length ?? 0) > 0 && (
            <>
              <h4 className="mt-5 text-sm font-semibold">Manm fondatè (egzanp) / Founding sample members</h4>
              <p className="mt-1 text-sm text-[var(--dim)]">Retire yon pwofil egzanp si yon rapò konfime l, oswa anvan lansman piblik la. / Remove a sample profile when a report is upheld, or before public launch.</p>
              <ul className="mt-2 space-y-2">
                {(sampleProfiles.data?.profiles ?? []).map((sp) => (
                  <li key={sp.id} className="flex items-center gap-3 rounded-2xl bg-[var(--surface-alt)] px-3.5 py-2.5">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{sp.name}</span>
                      <span className="block truncate text-xs text-[var(--dim)]">{sp.city}</span>
                    </span>
                    <button type="button" disabled={removeSample.isPending} onClick={() => removeSample.mutate(sp.id)} className="shrink-0 rounded-full border border-[var(--accent)] px-3.5 text-sm font-medium text-[var(--accent)] disabled:opacity-50">Retire / Remove</button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      <section className="rounded-2xl border border-[var(--accent)]/40 bg-[var(--surface)] p-5">
        <h3 className="font-display text-xl font-bold text-[var(--accent)]">Efase kont mwen / Delete my account</h3>
        {!showDelete ? (
          <>
            <p className="mt-1.5 text-sm text-[var(--dim)]">Sa ap efase kont ou nèt: pwofil ou, foto w yo, match ou yo ak mesaj ou yo — ou p ap ka reprann yo. / This permanently deletes your account: your profile, photos, matches and messages. It cannot be undone.</p>
            <button type="button" onClick={() => { setShowDelete(true); setDeleteError(""); }} className="mt-3 w-full rounded-full border border-[var(--accent)] py-2.5 text-sm font-semibold text-[var(--accent)]">Efase kont mwen / Delete my account</button>
          </>
        ) : (
          <form
            className="mt-3 space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              setDeleteError("");
              if (!deletePassword) { setDeleteError("Antre modpas ou pou konfime — enter your password to confirm."); return; }
              deleteAccount.mutate();
            }}
          >
            <label className="block text-sm font-medium">Modpas ou / Your password
              <input {...FIELDS.deleteAccount.password} type="password" autoComplete="current-password" value={deletePassword} onChange={(e) => setDeletePassword(e.target.value)} placeholder="Modpas ou" className="mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[15px]" />
            </label>
            {deleteError && <p className="text-sm font-medium text-[var(--accent)]">{deleteError}</p>}
            <div className="flex gap-2">
              <button type="button" onClick={() => { setShowDelete(false); setDeletePassword(""); setDeleteError(""); }} className="flex-1 rounded-full border border-[var(--border)] py-3 text-sm font-medium">Anile / Cancel</button>
              <button type="submit" disabled={deleteAccount.isPending} className="flex-1 rounded-full bg-[var(--accent)] py-3 text-sm font-semibold text-white disabled:opacity-50">{deleteAccount.isPending ? "Ap efase…" : "Wi, efase nèt / Yes, delete forever"}</button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}

function AuthScreen({ onSignedIn, onShowLegal }: { onSignedIn: (token: string, name: string) => void; onShowLegal: (doc: "privacy" | "terms") => void }) {
  const [mode, setMode] = useState<"signup" | "signin" | "reset">("signup");
  const [resetCode, setResetCode] = useState("");
  const [resetMsg, setResetMsg] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [age, setAge] = useState("");
  const [gender, setGender] = useState("Man");
  const [lookingFor, setLookingFor] = useState("Woman");
  const [city, setCity] = useState("");
  const [country, setCountry] = useState("");
  const [occupation, setOccupation] = useState("");
  const [languages, setLanguages] = useState("");
  const [interests, setInterests] = useState("");
  const [bio, setBio] = useState("");
  const [error, setError] = useState("");
  const [photoFiles, setPhotoFiles] = useState<File[]>([]);
  const [photoPreviews, setPhotoPreviews] = useState<string[]>([]);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const signUp = useMutation({
    mutationFn: async () => {
      const res = await api.signUp({
        name: name.trim(), email: email.trim(), password,
        age: Number(age), gender, lookingFor, city: city.trim(), country: country.trim(),
        occupation: occupation.trim(), bio: bio.trim(),
        languages: languages.trim(), interests: interests.trim(),
      });
      // Photos are added after the account exists; each upload is
      // best-effort — any that fail can be added later from the profile tab.
      for (const f of photoFiles.slice(0, MAX_PHOTOS)) {
        try { await api.uploadPhoto({ token: res.token, image: await preparePhoto(f) }); } catch { /* add it later from Pwofil */ }
      }
      return res;
    },
    onSuccess: (res) => onSignedIn(res.token, res.name),
    onError: (e) => setError(e instanceof Error ? e.message : "Kont la pa t kreye — try again."),
  });

  const signIn = useMutation({
    mutationFn: async () => await api.signIn({ email: email.trim(), password }),
    onSuccess: (res) => onSignedIn(res.token, res.name),
    onError: (e) => setError(e instanceof Error ? e.message : "Koneksyon an pa mache — try again."),
  });

  const requestReset = useMutation({
    mutationFn: async () => await api.requestPasswordReset({ email: email.trim() }),
    onSuccess: () => setResetMsg("Si email sa a gen yon kont, yon kòd reset pare. Kontakte ekip Karès la pou kòd la, oswa antre kòd ou genyen an anba a. / If this email has an account, a reset code is ready — contact the Karès team for it, or enter your code below."),
    onError: (e) => setError(e instanceof Error ? e.message : "Sa pa t mache — try again."),
  });

  const doReset = useMutation({
    mutationFn: async () => await api.resetPassword({ email: email.trim(), code: resetCode.trim(), newPassword: password }),
    onSuccess: () => { setMode("signin"); setPassword(""); setResetCode(""); setResetMsg(""); setError("Modpas ou chanje! Konekte ak nouvo modpas la. / Password changed — sign in with your new password."); },
    onError: (e) => setError(e instanceof Error ? e.message : "Reset la pa t mache — try again."),
  });

  const inputCls = "mt-1 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-[15px]";
  const labelCls = "block text-sm font-medium";
  const busy = signUp.isPending || signIn.isPending;

  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="flex rounded-full bg-[var(--surface-alt)] p-1" role="tablist" aria-label="Sign up or sign in">
        <button type="button" role="tab" aria-selected={mode === "signup"} onClick={() => { setMode("signup"); setError(""); }} className={`flex-1 rounded-full py-2 text-sm font-semibold transition ${mode === "signup" ? "bg-[var(--navy)] text-white dark:bg-[var(--accent)]" : "text-[var(--dim)]"}`}>
          Kreye kont / Sign up
        </button>
        <button type="button" role="tab" aria-selected={mode === "signin"} onClick={() => { setMode("signin"); setError(""); }} className={`flex-1 rounded-full py-2 text-sm font-semibold transition ${mode === "signin" ? "bg-[var(--navy)] text-white dark:bg-[var(--accent)]" : "text-[var(--dim)]"}`}>
          Konekte / Sign in
        </button>
      </div>

      {mode === "signup" ? (
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            setError("");
            if (!name.trim()) { setError("Non ou obligatwa — your name is required."); return; }
            if (!email.trim() || !email.includes("@")) { setError("Antre yon email ki valab — enter a valid email."); return; }
            if (password.length < 6) { setError("Modpas la dwe gen 6 karaktè pou pi piti — password must be at least 6 characters."); return; }
            const a = Number(age);
            if (!age || Number.isNaN(a) || a < 18 || a > 99) { setError("Laj ou dwe ant 18 ak 99 — age must be 18–99."); return; }
            if (!city.trim()) { setError("Vil ou obligatwa — your city is required."); return; }
            signUp.mutate();
          }}
        >
          <h2 className="font-display text-2xl font-bold">Antre nan kominote a</h2>
          <p className="text-sm text-[var(--dim)]">Create your account and your profile — other members will be able to discover you, and you'll discover them.</p>
          <p className="text-sm text-[var(--dim)]">Louvri kont ou e kreye pwofil ou, konsa lòt moun ap kapab wè w e ou menm tou w ap kapab wè lòt moun.</p>
          <label className={labelCls}>Non / Prenon
            <input {...FIELDS.signUp.name} value={name} onChange={(e) => setName(e.target.value)} placeholder="egzanp: Kerly Charlot" className={inputCls} />
          </label>
          <label className={labelCls}>Email
            <input {...FIELDS.signUp.email} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="ou@egzanp.com" className={inputCls} />
          </label>
          <label className={labelCls}>Modpas / Password
            <input {...FIELDS.signUp.password} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="6 karaktè pou pi piti" className={inputCls} />
          </label>
          <div className="grid grid-cols-[1fr_96px] gap-3">
            <label className={labelCls}>Vil / City
              <input {...FIELDS.signUp.city} value={city} onChange={(e) => setCity(e.target.value)} placeholder="egzanp: Taunton, MA" className={inputCls} />
            </label>
            <label className={labelCls}>Laj / Age
              <input {...FIELDS.signUp.age} inputMode="numeric" value={age} onChange={(e) => setAge(e.target.value)} placeholder="28" className={inputCls} />
            </label>
          </div>
          <label className={labelCls}>Peyi / Country
            <input {...FIELDS.signUp.country} value={country} onChange={(e) => setCountry(e.target.value)} placeholder="egzanp: USA · Ayiti · Kanada" className={inputCls} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className={labelCls}>Mwen se / I am
              <select aria-label="My gender" value={gender} onChange={(e) => setGender(e.target.value)} className={inputCls}>
                <option value="Man">Gason / Man</option>
                <option value="Woman">Fanm / Woman</option>
              </select>
            </label>
            <label className={labelCls}>M ap chèche / Looking for
              <select aria-label="Looking for" value={lookingFor} onChange={(e) => setLookingFor(e.target.value)} className={inputCls}>
                <option value="Woman">Fanm / Women</option>
                <option value="Man">Gason / Men</option>
                <option value="Everyone">Tout moun / Everyone</option>
              </select>
            </label>
          </div>
          <label className={labelCls}>Travay / Occupation <span className="font-normal text-[var(--dim)]">(si w vle)</span>
            <input {...FIELDS.signUp.occupation} value={occupation} onChange={(e) => setOccupation(e.target.value)} placeholder="egzanp: Nurse, Teacher, Engineer…" className={inputCls} />
          </label>
          <label className={labelCls}>Lang / Languages <span className="font-normal text-[var(--dim)]">(separe ak vigil)</span>
            <input {...FIELDS.signUp.languages} value={languages} onChange={(e) => setLanguages(e.target.value)} placeholder="Kreyòl, English, French" className={inputCls} />
          </label>
          <label className={labelCls}>Enterè / Interests <span className="font-normal text-[var(--dim)]">(separe ak vigil)</span>
            <input {...FIELDS.signUp.interests} value={interests} onChange={(e) => setInterests(e.target.value)} placeholder="Kompa, Griot, Travel, Church" className={inputCls} />
          </label>
          <label className={labelCls}>Bio <span className="font-normal text-[var(--dim)]">(si w vle)</span>
            <textarea {...FIELDS.signUp.bio} value={bio} onChange={(e) => setBio(e.target.value)} rows={3} placeholder="Pale de ou menm — kote w soti, sa w renmen, sa w ap chèche…" className={inputCls} />
          </label>
          <div>
            <span className={labelCls}>Foto / Photos <span className="font-normal text-[var(--dim)]">(omwen {MIN_PHOTOS} — at least {MIN_PHOTOS})</span></span>
            <input
              ref={photoInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              aria-label="Choose your profile photos"
              className="sr-only"
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                e.target.value = "";
                if (picked.length === 0) return;
                const room = MAX_PHOTOS - photoFiles.length;
                const added = picked.slice(0, Math.max(0, room));
                if (added.length === 0) return;
                setPhotoFiles((prev) => [...prev, ...added]);
                setPhotoPreviews((prev) => [...prev, ...added.map((f) => URL.createObjectURL(f))]);
              }}
            />
            <div className="mt-2 grid grid-cols-3 gap-2">
              {photoPreviews.map((src, i) => (
                <div key={src} className="relative aspect-square overflow-hidden rounded-xl">
                  <img src={src} alt={`Foto ou chwazi ${i + 1} — your chosen photo ${i + 1}`} className="absolute inset-0 h-full w-full object-cover" />
                  {i === 0 && <span className="absolute left-1.5 top-1.5 rounded-full bg-[var(--navy)]/85 px-2 py-0.5 text-[10px] font-bold text-white">PRENSIPAL</span>}
                  <button
                    type="button"
                    aria-label={`Retire foto ${i + 1} — remove photo ${i + 1}`}
                    onClick={() => {
                      URL.revokeObjectURL(src);
                      setPhotoFiles((prev) => prev.filter((_, j) => j !== i));
                      setPhotoPreviews((prev) => prev.filter((_, j) => j !== i));
                    }}
                    className="absolute bottom-1.5 right-1.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-sm text-white backdrop-blur-sm"
                  >✕</button>
                </div>
              ))}
              {photoFiles.length < MAX_PHOTOS && (
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  aria-label="Add photos to your profile"
                  className="flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-[var(--border)] bg-[var(--surface-alt)] text-[var(--dim)]"
                >
                  <span className="text-3xl leading-none" aria-hidden="true">＋</span>
                  <span className="px-1 text-center text-xs font-semibold">Ajoute foto</span>
                </button>
              )}
            </div>
            <p className={`mt-1.5 text-xs ${photoFiles.length >= MIN_PHOTOS ? "font-medium text-emerald-600" : "text-[var(--dim)]"}`}>
              {photoFiles.length >= MIN_PHOTOS
                ? `✓ Ou gen ${photoFiles.length} foto — pafè!`
                : `${photoFiles.length}/${MIN_PHOTOS} foto — ajoute omwen ${MIN_PHOTOS} foto pou pwofil ou pare byen. Add at least ${MIN_PHOTOS} photos so your profile looks its best.`}
            </p>
          </div>
          {error && <p className="text-sm font-medium text-[var(--accent)]">{error}</p>}
          <button type="submit" disabled={busy} className="w-full rounded-full bg-[var(--accent)] py-3 font-semibold text-white disabled:opacity-50">
            {signUp.isPending ? "Ap kreye kont ou…" : "Kreye kont mwen — Sign up"}
          </button>
          <p className="text-center text-xs leading-relaxed text-[var(--dim)]">
            Lè w kreye yon kont, ou dakò ou gen 18 an oswa plis, epi ou aksepte{" "}
            <button type="button" onClick={() => onShowLegal("terms")} className="font-semibold text-[var(--text)] underline underline-offset-2">Kondisyon Sèvis yo</button>{" "}
            ak{" "}
            <button type="button" onClick={() => onShowLegal("privacy")} className="font-semibold text-[var(--text)] underline underline-offset-2">Règleman Konfidansyalite a</button>.
            <br />By creating an account you confirm you are 18 or older and agree to the Terms of Service and Privacy Policy.
          </p>
        </form>
      ) : mode === "signin" ? (
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            setError("");
            if (!email.trim() || !email.includes("@")) { setError("Antre yon email ki valab — enter a valid email."); return; }
            if (!password) { setError("Antre modpas ou — enter your password."); return; }
            signIn.mutate();
          }}
        >
          <h2 className="font-display text-2xl font-bold">Byenveni ankò!</h2>
          <p className="text-sm text-[var(--dim)]">Sign in with the email and password you signed up with.</p>
          <label className={labelCls}>Email
            <input {...FIELDS.signIn.email} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="ou@egzanp.com" className={inputCls} />
          </label>
          <label className={labelCls}>Modpas / Password
            <input {...FIELDS.signIn.password} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Modpas ou" className={inputCls} />
          </label>
          {error && <p className="text-sm font-medium text-[var(--accent)]">{error}</p>}
          <button type="submit" disabled={busy} className="w-full rounded-full bg-[var(--accent)] py-3 font-semibold text-white disabled:opacity-50">
            {signIn.isPending ? "Ap konekte…" : "Konekte — Sign in"}
          </button>
          <button type="button" onClick={() => { setMode("reset"); setError(""); setResetMsg(""); }} className="w-full text-center text-sm font-semibold text-[var(--accent)] underline underline-offset-2">
            Modpas bliye? / Forgot password?
          </button>
        </form>
      ) : (
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            setError("");
            if (!email.trim() || !email.includes("@")) { setError("Antre yon email ki valab — enter a valid email."); return; }
            if (!resetCode.trim()) { setError("Antre kòd reset la — enter the reset code."); return; }
            if (password.length < 6) { setError("Nouvo modpas la dwe gen 6 karaktè pou pi piti — new password needs at least 6 characters."); return; }
            doReset.mutate();
          }}
        >
          <h2 className="font-display text-2xl font-bold">Reset modpas ou</h2>
          <p className="text-sm text-[var(--dim)]">Etap 1: antre email ou epi mande yon kòd. / Step 1: enter your email and request a code.</p>
          <label className={labelCls}>Email
            <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="ou@egzanp.com" className={inputCls} />
          </label>
          <button type="button" disabled={requestReset.isPending} onClick={() => { setError(""); if (!email.trim() || !email.includes("@")) { setError("Antre yon email ki valab — enter a valid email."); return; } requestReset.mutate(); }} className="w-full rounded-full border border-[var(--accent)] py-3 font-semibold text-[var(--accent)] disabled:opacity-50">
            {requestReset.isPending ? "Ap voye…" : "Mande yon kòd / Request a code"}
          </button>
          {resetMsg && <p className="text-sm text-[var(--dim)]">{resetMsg}</p>}
          {resetMsg && (<>
            <p className="text-sm text-[var(--dim)]">Etap 2: mete kòd la ak nouvo modpas ou. / Step 2: enter the code and your new password.</p>
            <label className={labelCls}>Kòd reset / Reset code
              <input value={resetCode} onChange={(e) => setResetCode(e.target.value)} placeholder="egzanp: 123456" className={inputCls} />
            </label>
            <label className={labelCls}>Nouvo modpas / New password
              <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="6 karaktè pou pi piti" className={inputCls} />
            </label>
            {error && <p className="text-sm font-medium text-[var(--accent)]">{error}</p>}
            <button type="submit" disabled={doReset.isPending} className="w-full rounded-full bg-[var(--accent)] py-3 font-semibold text-white disabled:opacity-50">
              {doReset.isPending ? "Ap chanje…" : "Chanje modpas la / Reset password"}
            </button>
          </>)}
          <button type="button" onClick={() => { setMode("signin"); setError(""); }} className="w-full text-center text-sm font-semibold underline underline-offset-2">
            ← Retounen konekte / Back to sign in
          </button>
        </form>
      )}
      <div className="mt-5 flex flex-wrap justify-center gap-2 border-t border-[var(--border)] pt-4">
        <button type="button" onClick={() => onShowLegal("privacy")} className="rounded-full px-3 py-1.5 text-xs font-medium text-[var(--dim)] underline underline-offset-2">Konfidansyalite / Privacy Policy</button>
        <button type="button" onClick={() => onShowLegal("terms")} className="rounded-full px-3 py-1.5 text-xs font-medium text-[var(--dim)] underline underline-offset-2">Kondisyon / Terms of Service</button>
      </div>
    </section>
  );
}

const TOKEN_KEY = "kares-session-token";

function loadToken(): string {
  try { return window.localStorage.getItem(TOKEN_KEY) ?? ""; } catch { return ""; }
}

export function App() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<"discover" | "matches" | "profile">("discover");
  const [openMatchId, setOpenMatchId] = useState<number | null>(null);
  const [matchToast, setMatchToast] = useState<string | null>(null);
  const [token, setToken] = useState<string>(() => loadToken());
  const [legalDoc, setLegalDoc] = useState<"privacy" | "terms" | null>(null);
  const session = useQuery({
    queryKey: ["session", token],
    queryFn: () => api.getSession({ token }),
    enabled: token !== "",
  });
  const signedIn = token !== "" && session.data?.signedIn === true;
  const matches = useQuery({ queryKey: ["matches", token], queryFn: () => api.getMatches({ token }), enabled: signedIn });
  const matchCount = matches.data?.matches.length ?? 0;

  const handleSignedIn = (newToken: string) => {
    try { window.localStorage.setItem(TOKEN_KEY, newToken); } catch { /* keep in memory only */ }
    setToken(newToken);
    setTab("discover");
    setOpenMatchId(null);
    queryClient.invalidateQueries();
  };

  const clearSession = () => {
    try { window.localStorage.removeItem(TOKEN_KEY); } catch { /* nothing to clear */ }
    setToken("");
    setOpenMatchId(null);
    setMatchToast(null);
    queryClient.invalidateQueries();
  };

  const signOut = useMutation({
    mutationFn: async () => await api.signOut({ token }),
    onSettled: clearSession,
  });

  useEffect(() => {
    if (!matchToast) return;
    const t = setTimeout(() => setMatchToast(null), 4500);
    return () => clearTimeout(t);
  }, [matchToast]);

  const topNavBtn = (active: boolean) =>
    `relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-xl transition ${active ? "bg-[var(--navy)] text-white dark:bg-[var(--accent)]" : "bg-[var(--surface-alt)] text-[var(--text)]"}`;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--surface)" />
      <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--surface)]/95 shadow-[0_2px_12px_-6px_rgba(11,29,74,0.25)] backdrop-blur pt-safe">
        <div className="mx-auto flex w-full max-w-xl items-center gap-3 px-4 py-2.5">
          <img src={karesLogo} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-[22px] font-bold leading-none">Karès</h1>
            <p className="mt-0.5 truncate text-xs text-[var(--dim)]">Vin'n pran moun paw la</p>
          </div>
          {signedIn && (
            <nav className="flex items-center gap-2" aria-label="Main">
              <button type="button" className={topNavBtn(tab === "discover")} onClick={() => { setTab("discover"); setOpenMatchId(null); }} aria-label="Discover profiles">
                <span aria-hidden="true">🔥</span>
              </button>
              <button type="button" className={topNavBtn(tab === "matches")} onClick={() => setTab("matches")} aria-label="View matches and messages">
                <span aria-hidden="true">💬</span>
                {matchCount > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[11px] font-bold text-white ring-2 ring-[var(--surface)]">{matchCount}</span>}
              </button>
              <button type="button" className={topNavBtn(tab === "profile")} onClick={() => { setTab("profile"); setOpenMatchId(null); }} aria-label="My profile">
                <span aria-hidden="true">👤</span>
              </button>
            </nav>
          )}
        </div>
        <div className="flex h-1 w-full" aria-hidden="true">
          <span className="flex-1 bg-[#00209F]" /><span className="flex-1 bg-white dark:bg-[#F5EFE8]" /><span className="flex-1 bg-[#D21034]" />
        </div>
      </header>

      <main className="mx-auto w-full max-w-xl px-4 pb-10 pt-4">
        {!signedIn ? (
          token !== "" && session.isPending ? (
            <p className="py-10 text-center text-[var(--dim)]">Ap verifye koneksyon ou…</p>
          ) : (
            <AuthScreen onSignedIn={handleSignedIn} onShowLegal={(d) => setLegalDoc(d)} />
          )
        ) : (
        <>
        <div className="mb-4 flex items-center justify-between gap-3 px-1">
          <p className="truncate text-sm text-[var(--dim)]">Konekte kòm <span className="font-semibold text-[var(--text)]">{session.data?.name}</span></p>
          <button type="button" onClick={() => signOut.mutate()} disabled={signOut.isPending} className="shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 text-sm font-medium disabled:opacity-50">
            Dekonekte / Sign out
          </button>
        </div>

        {matchToast && (
          <div className="mb-4 rounded-2xl bg-[var(--navy)] px-5 py-4 text-center text-white shadow-lg dark:bg-[var(--accent)]" role="status">
            <p className="font-display text-xl font-bold">🎉 Se yon match!</p>
            <p className="text-sm opacity-90">Ou menm ak {matchToast} renmen youn lòt. Voye yon mesaj!</p>
            <button type="button" onClick={() => { setTab("matches"); setMatchToast(null); }} className="mt-2 rounded-full bg-white px-4 text-sm font-semibold text-[var(--navy)]">Wè match yo</button>
          </div>
        )}

        {tab === "discover" && <DiscoverTab token={token} onMatch={(name) => setMatchToast(name)} />}
        {tab === "matches" && (openMatchId !== null
          ? <ConversationView token={token} matchId={openMatchId} onBack={() => setOpenMatchId(null)} />
          : <MatchesTab token={token} onOpenChat={(id) => setOpenMatchId(id)} />)}
        {tab === "profile" && <ProfileTab token={token} isModerator={session.data?.isModerator === true} onShowLegal={(d) => setLegalDoc(d)} onSignedOut={clearSession} />}
        </>
        )}
      </main>
      {legalDoc && <LegalModal doc={legalDoc} onSwitch={setLegalDoc} onClose={() => setLegalDoc(null)} />}
    </div>
  );
}
