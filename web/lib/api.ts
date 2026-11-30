// Typed client for the ClipForge Go API. All calls are same-origin (/api/*).

export type Word = { s: number; e: number; t: string; p?: number };
export type Segment = { s: number; e: number; t: string };

export type Video = {
  id: string;
  sourceUrl: string;
  platform: "youtube" | "twitch" | "upload";
  title: string;
  channel: string;
  durationMs: number;
  width: number;
  height: number;
  thumbnail: string;
  status: "uploading" | "queued" | "downloading" | "transcribing" | "ready" | "failed";
  progress: number;
  stage: string;
  error: string;
  hasProxy: boolean;
  clipCount: number;
  createdAt: string;
  meta: {
    chapters?: { start_time: number; end_time: number; title: string }[];
    webpageUrl?: string;
    upload?: { filename: string; size: number; ext: string };
    layout?: ClipLayout;
  };
};

export type Transcript = { videoId: string; language: string; provider: string; words: Word[]; segments: Segment[] };

export type Aspect = "9:16" | "16:9" | "1:1";

export type Clip = {
  id: string;
  videoId: string;
  startMs: number;
  endMs: number;
  title: string;
  description: string;
  aspect: Aspect;
  cropX: number;
  captionsEnabled: boolean;
  captionStyleId: string | null;
  wordOverrides: Word[];
  source: "manual" | "ai";
  aiScore: number;
  aiReason: string;
  status: "draft" | "queued" | "rendering" | "done" | "failed";
  progress: number;
  error: string;
  hasOutput: boolean;
  renderedAt: string | null;
  updatedAt: string;
  /** Subject-tracking path (absolute ms, u = subject centre 0..1 of width); empty = fixed cropX. */
  cropTrack: TrackPoint[];
  /** YouTube Shorts upload details (title/description live on the clip). */
  meta: ClipMeta;
  layout: ClipLayout;
};

export type Rect = { x: number; y: number; w: number; h: number };
/** single = one cover crop; stack = facecam (cam) on top of gameplay (game). Mirrors media.ClipLayout. */
export type ClipLayout = { mode: "single" | "stack"; cam: Rect; game: Rect; split: number; headline: { enabled: boolean; text: string } };

export type Visibility = "public" | "unlisted" | "private";
export type ClipMeta = { hashtags: string[]; tags: string[]; visibility: Visibility; category: string; madeForKids: boolean };
export type MetaDraft = { title: string; description: string; hashtags: string[]; tags: string[] };

/** Common YouTube category ids. */
export const YT_CATEGORIES: [string, string][] = [
  ["20", "Gaming"],
  ["24", "Entertainment"],
  ["23", "Comedy"],
  ["17", "Sports"],
  ["22", "People & Blogs"],
  ["27", "Education"],
  ["28", "Science & Technology"],
  ["26", "Howto & Style"],
  ["10", "Music"],
  ["1", "Film & Animation"],
  ["2", "Autos & Vehicles"],
  ["15", "Pets & Animals"],
  ["19", "Travel & Events"],
  ["25", "News & Politics"],
];

export type TrackPoint = { t: number; u: number };
export type TrackBox = { x: number; y: number; w: number; h: number };
export type TrackState = { status: "idle" | "queued" | "running" | "done" | "failed"; progress?: number; error?: string };

export type StyleConfig = {
  font: string;
  weight: number;
  size: number;
  primary: string;
  highlight: string;
  outline: string;
  outlineWidth: number;
  shadow: number;
  position: "bottom" | "middle" | "top";
  marginV: number;
  wordsPerLine: number;
  uppercase: boolean;
  animation: "highlight" | "karaoke" | "pop" | "none";
};

export type CaptionStyle = { id: string; name: string; config: StyleConfig; isDefault: boolean };

export type Settings = {
  whisperModel: string;
  whisperLanguage: string;
  transcribeProvider: "local" | "openai" | "groq";
  fallbackProvider: "none" | "openai" | "groq";
  fallbackOverMinutes: number;
  claudeModel: string;
  aiProvider: "auto" | "claude" | "gemini";
  geminiModel: string;
  postizUrl: string;
  suggestMinSec: number;
  suggestMaxSec: number;
  suggestCount: number;
  suggestInstructions: string;
  autoSuggest: boolean;
  shortsHashtags: string[];
  shortsTags: string[];
  shortsCategory: string;
  shortsVisibility: Visibility;
  publishTargets: PublishTarget[];
  publishSpacingMin: number;
  secrets: Record<"anthropicApiKey" | "openaiApiKey" | "groqApiKey" | "postizApiKey" | "geminiApiKey", string>;
};

export type PublishTarget = { integrationId: string; identifier: string; name: string };
export type PublishState = { clipId: string; status: "waiting" | "queued" | "sent" | "failed"; scheduledAt: string | null; error: string; createdAt: string; sent: boolean };
export type PublishResult = { clipId: string; status: "waiting" | "queued" | "failed"; scheduledAt: string | null; error?: string };

export type Integration = { id: string; name: string; identifier: string; picture: string; disabled: boolean };

export type Publication = {
  id: string;
  clipId: string;
  content: string;
  scheduledAt: string | null;
  status: "queued" | "sent" | "failed";
  error: string;
  createdAt: string;
};

export type SystemInfo = { ytdlpVersion: string; whisperModels: string[]; cookiesSet: boolean };

export type ServerEvent = {
  kind: "video" | "clip" | "suggest" | "publication" | "track";
  id: string;
  videoId?: string;
  status: string;
  stage?: string;
  progress: number;
  error?: string;
};

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = {
    method,
    credentials: "same-origin",
    headers: { "X-Requested-With": "clipforge" },
  };
  if (body instanceof FormData) {
    init.body = body;
  } else if (body !== undefined) {
    (init.headers as Record<string, string>)["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`/api${path}`, init);
  if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/auth/")) {
    window.location.href = "/login";
    throw new ApiError(401, "unauthorized");
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error || res.statusText);
  return data as T;
}

export const api = {
  login: (email: string, password: string) => request<{ email: string }>("POST", "/auth/login", { email, password }),
  logout: () => request("POST", "/auth/logout"),
  me: () => request<{ email: string }>("GET", "/auth/me"),
  system: () => request<SystemInfo>("GET", "/system"),

  videos: () => request<Video[]>("GET", "/videos"),
  video: (id: string) => request<Video>("GET", `/videos/${id}`),
  addVideo: (url: string) => request<Video>("POST", "/videos", { url }),
  deleteVideo: (id: string) => request("DELETE", `/videos/${id}`),
  retryVideo: (id: string) => request("POST", `/videos/${id}/retry`),
  retranscribe: (id: string) => request("POST", `/videos/${id}/transcribe`),
  transcript: (id: string) => request<Transcript>("GET", `/videos/${id}/transcript`),
  proxyUrl: (id: string) => `/api/videos/${id}/proxy`,

  clips: (videoId: string) => request<Clip[]>("GET", `/videos/${videoId}/clips`),
  clip: (id: string) => request<Clip>("GET", `/clips/${id}`),
  createClip: (videoId: string, c: Partial<Clip>) => request<Clip>("POST", `/videos/${videoId}/clips`, c),
  updateClip: (id: string, c: Partial<Clip>) => request<Clip>("PUT", `/clips/${id}`, c),
  deleteClip: (id: string) => request("DELETE", `/clips/${id}`),
  renderClip: (id: string) => request("POST", `/clips/${id}/render`),
  trackSubject: (id: string, atMs: number, box: TrackBox) => request("POST", `/clips/${id}/track`, { atMs, box }),
  trackStatus: (id: string) => request<TrackState>("GET", `/clips/${id}/track`),
  clearTrack: (id: string) => request<Clip>("DELETE", `/clips/${id}/track`),
  generateMeta: (id: string, hint: { startMs: number; endMs: number; title: string }) =>
    request<MetaDraft>("POST", `/clips/${id}/meta/generate`, hint),
  clipFile: (id: string, kind: "mp4" | "srt" | "thumb" | "meta", download = false, v?: string) =>
    `/api/clips/${id}/file/${kind}?${download ? "download=1&" : ""}v=${encodeURIComponent(v || "")}`,

  suggest: (videoId: string, replace: boolean, instructions: string) =>
    request("POST", `/videos/${videoId}/suggest`, { replace, instructions }),
  suggestStatus: (videoId: string) =>
    request<{ status: string; stage?: string; error?: string; count?: number }>("GET", `/videos/${videoId}/suggest`),

  styles: () => request<CaptionStyle[]>("GET", "/styles"),
  saveStyle: (s: Partial<CaptionStyle>) =>
    s.id ? request<CaptionStyle>("PUT", `/styles/${s.id}`, s) : request<CaptionStyle>("POST", "/styles", s),
  deleteStyle: (id: string) => request("DELETE", `/styles/${id}`),

  settings: () => request<Settings>("GET", "/settings"),
  saveSettings: (s: Record<string, unknown>) => request<Settings>("PUT", "/settings", s),
  uploadCookies: (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    return request<{ ok: boolean; youtubeCookies: number; twitchCookies: number; loggedIn: boolean; twitchLoggedIn: boolean; warning?: string }>("POST", "/settings/cookies", fd);
  },
  geminiModels: () => request<{ models: string[] }>("GET", "/settings/gemini-models"),
  youtubeTest: () => request<{ ok: boolean; cookiesUsed: boolean; title?: string; error?: string }>("POST", "/settings/youtube-test"),
  deleteCookies: () => request("DELETE", "/settings/cookies"),

  integrations: () => request<{ configured: boolean; integrations: Integration[] }>("GET", "/postiz/integrations"),
  postizTest: (url: string, key: string) => request<{ ok: boolean; error?: string; integrations?: Integration[] }>("POST", "/settings/postiz-test", { url, key }),
  publishAll: (videoId: string, body: { clipIds: string[]; targets: { integrationId: string; identifier: string }[]; startAt: string | null; spacingMin: number; draft: boolean }) =>
    request<{ results: PublishResult[] }>("POST", `/videos/${videoId}/publish-all`, body),
  setVideoLayout: (videoId: string, layout: ClipLayout, applyToClips: boolean) =>
    request<{ layout: ClipLayout; updatedClips: number }>("PUT", `/videos/${videoId}/layout`, { layout, applyToClips }),
  detectFacecam: (videoId: string, startMs: number, endMs: number) => request<{ cam: Rect }>("POST", `/videos/${videoId}/detect-facecam`, { startMs, endMs }),
  videoPublications: (videoId: string) => request<PublishState[]>("GET", `/videos/${videoId}/publications`),
  publications: (clipId: string) => request<Publication[]>("GET", `/clips/${clipId}/publications`),
  publish: (
    clipId: string,
    body: {
      targets: { integrationId: string; identifier: string; settings?: Record<string, unknown> }[];
      content: string;
      scheduledAt: string | null;
      draft: boolean;
    },
  ) => request<Publication>("POST", `/clips/${clipId}/publish`, body),
};
