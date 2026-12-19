// Standalone API client for Karès on Railway.
//
// The Muse version of this app talked to the space SDK. This client talks
// to the app's own server instead: every call is a POST to /api with
// { action, args }, and the server (server/index.ts) runs the same action
// names the React app already uses. Responses and error messages match the
// Muse version, so App.tsx works unchanged.

export interface Profile {
  id: number;
  name: string;
  age: number;
  gender: string;
  city: string;
  country: string;
  area: string;
  occupation: string;
  bio: string;
  tagline: string;
  languages: string[];
  interests: string[];
  gradient: string;
  photoUrl: string | null;
  photos: string[];
}

export interface MyProfile {
  name: string;
  age: number | null;
  gender: string;
  lookingFor: string;
  city: string;
  country: string;
  bio: string;
  languages: string[];
  interests: string[];
  photoUrl: string | null;
  photos: { id: number; url: string }[];
  hasProfile: boolean;
}

async function call<T>(action: string, args: Record<string, unknown> = {}): Promise<T> {
  const res = await fetch("/api", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, args }),
  });
  const data = (await res.json().catch(() => null)) as
    | { ok: true; result: T }
    | { ok: false; error: string }
    | null;
  if (!data) throw new Error("Sèvè a pa reponn — the server didn't respond. Try again.");
  if (!data.ok) throw new Error(data.error);
  return data.result;
}

type ReportReason =
  | "harassment"
  | "fake_profile"
  | "inappropriate_content"
  | "spam_scam"
  | "underage"
  | "other";

export const api = {
  signUp: (args: {
    name: string; email: string; password: string; age: number;
    gender: string; lookingFor: string; city: string; country?: string; occupation?: string;
    bio?: string; languages?: string; interests?: string;
  }) => call<{ token: string; name: string }>("signUp", args),

  requestPasswordReset: (args: { email: string }) =>
    call<{ ok: true }>("requestPasswordReset", args),

  resetPassword: (args: { email: string; code: string; newPassword: string }) =>
    call<{ ok: true }>("resetPassword", args),

  listPasswordResets: (args: { token?: string }) =>
    call<{ resets: { name: string; email: string; code: string; expiresAt: string }[] }>("listPasswordResets", args),

  signIn: (args: { email: string; password: string }) =>
    call<{ token: string; name: string }>("signIn", args),

  signOut: (args: { token?: string }) => call<{ ok: true }>("signOut", args),

  getSession: (args: { token?: string }) =>
    call<{ signedIn: boolean; name: string; email: string; isModerator: boolean }>("getSession", args),

  getDiscover: (args: {
    token?: string; city?: string; gender?: string; language?: string;
    myLanguageOnly?: boolean; maxAge?: number;
  }) =>
    call<{
      profiles: Profile[]; totalRemaining: number; matchCount: number;
      myLanguages: string[]; needsLanguages: boolean;
      lastPassed: { id: number; name: string } | null;
    }>("getDiscover", args),

  getLanguages: (args: Record<string, never> = {}) =>
    call<{ languages: string[] }>("getLanguages", args),

  getCities: (args: Record<string, never> = {}) =>
    call<{ cities: string[] }>("getCities", args),

  swipe: (args: { token?: string; profileId: number; action: "like" | "pass" | "super" }) =>
    call<{ matched: boolean; matchId: number | null; name: string }>("swipe", args),

  undoLastPass: (args: { token?: string }) =>
    call<{ ok: true; profileId: number; name: string; lastPassed: { id: number; name: string } | null }>("undoLastPass", args),

  getMatches: (args: { token?: string }) =>
    call<{
      matches: {
        matchId: number; matchedAt: string; profile: Profile;
        lastMessage: string; lastMessageAt: string | null; messageCount: number;
      }[];
    }>("getMatches", args),

  getConversation: (args: { token?: string; matchId: number }) =>
    call<{
      profile: Profile;
      messages: { id: number; sender: "me" | "them"; text: string; createdAt: string }[];
    }>("getConversation", args),

  sendMessage: (args: { token?: string; matchId: number; text: string }) =>
    call<{ reply: string | null }>("sendMessage", args),

  getMyProfile: (args: { token?: string }) =>
    call<{ profile: MyProfile }>("getMyProfile", args),

  saveMyProfile: (args: {
    token?: string; name: string; age: number; gender: string; lookingFor: string;
    city: string; country?: string; bio?: string; languages?: string; interests?: string;
  }) => call<{ ok: true }>("saveMyProfile", args),

  uploadPhoto: (args: { token?: string; image: { dataBase64: string; mimeType: string } }) =>
    call<{ ok: true; photoUrl: string; photoCount: number }>("uploadPhoto", args),

  removePhoto: (args: { token?: string; photoId: number }) =>
    call<{ ok: true }>("removePhoto", args),

  setPrimaryPhoto: (args: { token?: string; photoId: number }) =>
    call<{ ok: true }>("setPrimaryPhoto", args),

  getStats: (args: { token?: string }) =>
    call<{ likes: number; passes: number; supers: number; matches: number; messages: number }>("getStats", args),

  resetDiscovery: (args: { token?: string }) => call<{ ok: true }>("resetDiscovery", args),

  unmatch: (args: { token?: string; matchId: number }) => call<{ ok: true }>("unmatch", args),

  blockMember: (args: { token?: string; profileId: number }) =>
    call<{ ok: true }>("blockMember", args),

  unblockMember: (args: { token?: string; blockedAccountId: number }) =>
    call<{ ok: true }>("unblockMember", args),

  getBlockedMembers: (args: { token?: string }) =>
    call<{ blocked: { accountId: number; name: string; city: string }[] }>("getBlockedMembers", args),

  reportMember: (args: {
    token?: string; profileId: number; reason: ReportReason;
    details?: string; alsoBlock?: boolean;
  }) => call<{ ok: true }>("reportMember", args),

  getReports: (args: { token?: string }) =>
    call<{
      isModerator: boolean;
      reports: {
        id: number; reason: string; details: string;
        status: "pending" | "reviewed" | "dismissed";
        createdAt: string; reportedName: string; reportedCity: string;
        reportedAccountId: number;
      }[];
    }>("getReports", args),

  listModeratableMembers: (args: { token?: string }) =>
    call<{
      isModerator: boolean;
      members: {
        accountId: number; name: string; email: string; city: string;
        isModerator: boolean; isSelf: boolean;
      }[];
      moderatorCount: number;
    }>("listModeratableMembers", args),

  setModerator: (args: { token?: string; targetAccountId: number; makeModerator: boolean }) =>
    call<{ ok: true }>("setModerator", args),

  resolveReport: (args: { token?: string; reportId: number; status: "reviewed" | "dismissed" }) =>
    call<{ ok: true }>("resolveReport", args),

  listSampleProfiles: (args: { token?: string }) =>
    call<{ profiles: { id: number; name: string; city: string }[] }>("listSampleProfiles", args),

  removeReportedProfile: (args: { token?: string; profileId: number }) =>
    call<{ ok: true }>("removeReportedProfile", args),

  deleteAccount: (args: { token?: string; password: string }) =>
    call<{ ok: true }>("deleteAccount", args),
};
