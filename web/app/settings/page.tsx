"use client";

import { useEffect, useState } from "react";
import { Loader2, PlayCircle, PlugZap, Save, Upload } from "lucide-react";
import { Shell } from "@/components/Shell";
import { api, YT_CATEGORIES, type Integration, type PublishTarget, type Settings, type SystemInfo, type Visibility } from "@/lib/api";
import { cn } from "@/lib/util";
import { ChipInput } from "@/components/ChipInput";
import { cleanHashtag } from "@/components/editor/ClipDetailsTab";

type SecretKey = keyof Settings["secrets"];

const WHISPER_MODELS = ["tiny", "base", "base.en", "small", "small.en", "medium", "medium.en", "large-v3-turbo"];

export default function SettingsPage() {
  const [s, setS] = useState<Settings | null>(null);
  const [sys, setSys] = useState<SystemInfo | null>(null);
  const [secrets, setSecrets] = useState<Record<SecretKey, string>>({
    anthropicApiKey: "",
    openaiApiKey: "",
    groqApiKey: "",
    postizApiKey: "",
    geminiApiKey: "",
  });
  const [msg, setMsg] = useState("");
  const [cookieWarn, setCookieWarn] = useState("");
  const [models, setModels] = useState<{ list: string[]; loading: boolean; error: string }>({ list: [], loading: false, error: "" });
  async function loadModels() {
    setModels((m) => ({ ...m, loading: true, error: "" }));
    try {
      const r = await api.geminiModels();
      setModels({ list: r.models, loading: false, error: r.models.length ? "" : "No models support generateContent for this key" });
    } catch (e) {
      setModels({ list: [], loading: false, error: (e as Error).message });
    }
  }
  const [postiz, setPostiz] = useState<{ busy: boolean; error: string; channels: Integration[]; tested?: boolean }>({ busy: false, error: "", channels: [] });
  const [ytTest, setYtTest] = useState<null | "running" | { ok: boolean; cookiesUsed: boolean; title?: string; error?: string }>(null);

  useEffect(() => {
    api.settings().then((st) => {
      setS(st);
      if (st.secrets.geminiApiKey) loadModels();
      if (st.postizUrl && st.secrets.postizApiKey)
        api
          .integrations()
          .then((r) => setPostiz((p) => ({ ...p, channels: r.integrations || [] })))
          .catch(() => {});
    });
    api
      .system()
      .then(setSys)
      .catch(() => {});
  }, []);
  if (!s) return <Shell>Loading…</Shell>;
  const set = (p: Partial<Settings>) => setS({ ...s, ...p });

  async function save(clear: SecretKey[] = []) {
    if (!s) return;
    try {
      const { secrets: _masked, ...rest } = s;
      void _masked;
      const next = await api.saveSettings({ ...rest, ...secrets, clearSecrets: clear });
      setS(next);
      setSecrets({ anthropicApiKey: "", openaiApiKey: "", groqApiKey: "", postizApiKey: "", geminiApiKey: "" });
      setMsg("Saved");
      setTimeout(() => setMsg(""), 2000);
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  const secret = (k: SecretKey, label: string, hint?: string) => (
    <div>
      <label className="label">{label}</label>
      <div className="flex gap-2">
        <input
          className="input font-mono"
          type="password"
          autoComplete="off"
          placeholder={s.secrets[k] ? `${s.secrets[k]} (set)` : "not set"}
          value={secrets[k]}
          onChange={(e) => setSecrets({ ...secrets, [k]: e.target.value })}
        />
        {s.secrets[k] && (
          <button className="btn-ghost" onClick={() => save([k])}>
            Clear
          </button>
        )}
      </div>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );

  return (
    <Shell>
      <div className="mx-auto max-w-3xl space-y-6">
        <Section title="Transcription">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Provider</label>
              <select
                className="input"
                value={s.transcribeProvider}
                onChange={(e) => set({ transcribeProvider: e.target.value as Settings["transcribeProvider"] })}
              >
                <option value="local">Local whisper.cpp</option>
                <option value="openai">OpenAI Whisper API</option>
                <option value="groq">Groq Whisper API</option>
              </select>
            </div>
            <div>
              <label className="label">Local model</label>
              <select className="input" value={s.whisperModel} onChange={(e) => set({ whisperModel: e.target.value })}>
                {Array.from(new Set([s.whisperModel, ...WHISPER_MODELS, ...(sys?.whisperModels || [])])).map((m) => (
                  <option key={m} value={m}>
                    {m}
                    {sys?.whisperModels.includes(m) ? " ✓ downloaded" : ""}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-muted">Models download automatically on first use (small ≈ 470 MB, medium ≈ 1.5 GB).</p>
            </div>
            <div>
              <label className="label">Language</label>
              <input className="input" value={s.whisperLanguage} onChange={(e) => set({ whisperLanguage: e.target.value })} placeholder="auto, en, si, ta…" />
            </div>
            <div>
              <label className="label">Fallback API</label>
              <select className="input" value={s.fallbackProvider} onChange={(e) => set({ fallbackProvider: e.target.value as Settings["fallbackProvider"] })}>
                <option value="none">None</option>
                <option value="openai">OpenAI</option>
                <option value="groq">Groq</option>
              </select>
            </div>
            <div className="col-span-2">
              <label className="label">Use fallback API first for videos longer than (minutes, 0 = only on failure)</label>
              <input className="input" type="number" value={s.fallbackOverMinutes} onChange={(e) => set({ fallbackOverMinutes: Number(e.target.value) })} />
            </div>
            {secret("openaiApiKey", "OpenAI API key")}
            {secret("groqApiKey", "Groq API key")}
          </div>
        </Section>

        <Section title="AI clip suggestions">
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="label">Provider</label>
              <select className="input" value={s.aiProvider} onChange={(e) => set({ aiProvider: e.target.value as Settings["aiProvider"] })}>
                <option value="auto">Auto (Claude if its key is set, otherwise Gemini)</option>
                <option value="claude">Claude (Anthropic)</option>
                <option value="gemini">Gemini (Google)</option>
              </select>
            </div>
            <div className="col-span-2">
              {secret("anthropicApiKey", "Anthropic API key", "Leave blank to keep the current key, or use ANTHROPIC_API_KEY in the environment.")}
            </div>
            <div className="col-span-2">
              <label className="label">Claude model</label>
              <input className="input font-mono" value={s.claudeModel} onChange={(e) => set({ claudeModel: e.target.value })} />
            </div>
            <div className="col-span-2">
              {secret("geminiApiKey", "Gemini API key", "Create one at aistudio.google.com → Get API key. Or set GEMINI_API_KEY in the environment.")}
            </div>
            <div className="col-span-2">
              <label className="label">Gemini model</label>
              <div className="flex gap-2">
                <input
                  className="input font-mono"
                  list="gemini-models"
                  value={s.geminiModel}
                  onChange={(e) => set({ geminiModel: e.target.value })}
                  placeholder="gemini-3.5-flash-lite"
                />
                <button type="button" className="btn-ghost shrink-0" disabled={models.loading} onClick={loadModels}>
                  {models.loading ? "Loading…" : "Load models"}
                </button>
              </div>
              <datalist id="gemini-models">
                {models.list.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
              {models.error ? (
                <p className="mt-1 text-xs text-red-400">{models.error}</p>
              ) : models.list.length > 0 ? (
                <p className="mt-1 text-xs text-muted">{models.list.length} models available for your key. Pick one from the list.</p>
              ) : null}
            </div>
            <label className="col-span-2 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={s.autoSuggest} onChange={(e) => set({ autoSuggest: e.target.checked })} />
              Automatically suggest clips with AI after transcription
            </label>
            <div>
              <label className="label">Number of clips</label>
              <input className="input" type="number" value={s.suggestCount} onChange={(e) => set({ suggestCount: Number(e.target.value) })} />
            </div>
            <div>
              <label className="label">Min length (s)</label>
              <input className="input" type="number" value={s.suggestMinSec} onChange={(e) => set({ suggestMinSec: Number(e.target.value) })} />
            </div>
            <div>
              <label className="label">Max length (s)</label>
              <input className="input" type="number" value={s.suggestMaxSec} onChange={(e) => set({ suggestMaxSec: Number(e.target.value) })} />
            </div>
            <div className="col-span-2">
              <label className="label">Standing instructions</label>
              <textarea
                className="input min-h-20"
                value={s.suggestInstructions}
                onChange={(e) => set({ suggestInstructions: e.target.value })}
                placeholder="e.g. Audience is Sri Lankan tech founders; prefer practical tips and strong opinions."
              />
            </div>
          </div>
        </Section>

        <Section title="YouTube Shorts defaults">
          <div className="space-y-3">
            <p className="text-xs text-muted">New clips start with these details. AI-written hashtags and tags are added after them.</p>
            <ChipInput
              label="Default hashtags"
              prefix="#"
              values={s.shortsHashtags || []}
              onChange={(v) => set({ shortsHashtags: v })}
              clean={cleanHashtag}
              placeholder="Shorts, DMZ"
            />
            <ChipInput
              label="Default tags"
              values={s.shortsTags || []}
              onChange={(v) => set({ shortsTags: v })}
              clean={(t) => t.replace(/\s+/g, " ").trim()}
              placeholder="dmz, call of duty"
            />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="def-vis" className="label">
                  Visibility
                </label>
                <select
                  id="def-vis"
                  className="input"
                  value={s.shortsVisibility || "public"}
                  onChange={(e) => set({ shortsVisibility: e.target.value as Visibility })}
                >
                  <option value="public">Public</option>
                  <option value="unlisted">Unlisted</option>
                  <option value="private">Private</option>
                </select>
              </div>
              <div>
                <label htmlFor="def-cat" className="label">
                  Category
                </label>
                <select id="def-cat" className="input" value={s.shortsCategory || "20"} onChange={(e) => set({ shortsCategory: e.target.value })}>
                  {YT_CATEGORIES.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </Section>

        <Section title="Postiz">
          <div className="space-y-3">
            <div>
              <label htmlFor="postiz-url" className="label">
                Public API URL
              </label>
              <input
                id="postiz-url"
                className="input font-mono"
                value={s.postizUrl}
                onChange={(e) => set({ postizUrl: e.target.value })}
                placeholder="http://postiz:5000/api/public/v1"
              />
              <p className="mt-1 text-[11px] text-muted">
                Postiz in the same stack: <code>http://postiz:5000/api/public/v1</code> (the default). Elsewhere: <code>https://your-postiz-domain/api/public/v1</code>.
              </p>
            </div>
            {secret("postizApiKey", "API key", "Postiz → Settings → Public API.")}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                className="btn-ghost"
                disabled={postiz.busy}
                onClick={async () => {
                  setPostiz({ busy: true, error: "", channels: postiz.channels });
                  try {
                    const r = await api.postizTest(s.postizUrl, secrets.postizApiKey);
                    setPostiz({ busy: false, error: r.ok ? "" : r.error || "Connection failed", channels: r.integrations || [], tested: r.ok });
                  } catch (e) {
                    setPostiz({ busy: false, error: (e as Error).message, channels: [] });
                  }
                }}
              >
                {postiz.busy ? <Loader2 size={14} className="animate-spin" /> : <PlugZap size={14} />} Test connection
              </button>
              {postiz.tested && (
                <span className="text-sm text-emerald-400">
                  Connected · {postiz.channels.length} channel{postiz.channels.length === 1 ? "" : "s"}
                </span>
              )}
              {postiz.error && <span className="text-sm text-red-400">{postiz.error}</span>}
            </div>

            <div>
              <span className="label">Default channels for Publish all</span>
              {postiz.channels.length === 0 && (s.publishTargets || []).length === 0 ? (
                <p className="text-xs text-muted">
                  Click Test connection to load your Postiz channels, then tick the ones to post to (e.g. your YouTube channel and Facebook Page).
                </p>
              ) : (
                <div className="space-y-1">
                  {mergeChannels(postiz.channels, s.publishTargets || []).map((ch) => {
                    const on = (s.publishTargets || []).some((t) => t.integrationId === ch.integrationId);
                    return (
                      <label key={ch.integrationId} className={cn("flex items-center gap-2 text-sm", ch.missing && "text-muted")}>
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={(e) =>
                            set({
                              publishTargets: e.target.checked
                                ? [...(s.publishTargets || []), { integrationId: ch.integrationId, identifier: ch.identifier, name: ch.name }]
                                : (s.publishTargets || []).filter((t) => t.integrationId !== ch.integrationId),
                            })
                          }
                        />
                        {ch.name} <span className="text-xs text-muted">{ch.identifier}</span>
                        {ch.missing && <span className="text-xs text-amber-300">not found in Postiz</span>}
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="max-w-xs">
              <label htmlFor="spacing" className="label">
                Time between posts (minutes)
              </label>
              <input
                id="spacing"
                className="input"
                type="number"
                min={0}
                step={15}
                value={s.publishSpacingMin || 0}
                onChange={(e) => set({ publishSpacingMin: Math.max(0, Number(e.target.value) || 0) })}
              />
              <p className="mt-1 text-[11px] text-muted">
                0 posts everything at once. YouTube allows about 6 uploads a day per Google project, so 180–240 works well.
              </p>
            </div>
          </div>
        </Section>

        <div className="flex items-center gap-3">
          <button className="btn-primary" onClick={() => save()}>
            <Save size={14} /> Save settings
          </button>
          <span className="text-sm text-muted">{msg}</span>
        </div>

        <Section title="YouTube & Twitch access (cookies)" id="youtube">
          <p className="mb-2 text-sm text-muted">
            YouTube often blocks cloud servers (&quot;Sign in to confirm you&apos;re not a bot&quot;). Give ClipForge cookies from a logged-in browser. Status:{" "}
            <b>{sys?.cookiesSet ? "uploaded" : "not set"}</b> · yt-dlp {sys?.ytdlpVersion}
          </p>
          <ol className="mb-3 list-decimal space-y-0.5 pl-5 text-xs text-muted">
            <li>
              Open a <b>private/incognito</b> window and log in to YouTube with a <b>throwaway</b> Google account.
            </li>
            <li>In that same window, open youtube.com and export cookies with the &quot;Get cookies.txt LOCALLY&quot; extension (allow it in incognito).</li>
            <li>
              <b>Close the private window</b> right away. Browsing on in it makes YouTube rotate the cookies and the export stops working.
            </li>
            <li>
              Upload the file here, then click <b>Test YouTube access</b>.
            </li>
          </ol>
          <p className="mb-3 text-xs text-muted">
            For <b>subscriber-only Twitch VODs</b>, export cookies the same way while on twitch.tv with an account subscribed to that channel. Uploads are
            merged per site, so a Twitch upload keeps your YouTube cookies (and vice versa).
          </p>
          {cookieWarn && <p className="mb-2 rounded bg-amber-950/40 p-2 text-xs text-amber-300">{cookieWarn}</p>}
          <div className="flex flex-wrap gap-2">
            <label className="btn-ghost cursor-pointer">
              <Upload size={14} /> Upload cookies.txt
              <input
                type="file"
                accept=".txt"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  setYtTest(null);
                  try {
                    const r = await api.uploadCookies(f);
                    setCookieWarn(r.warning || "");
                    setSys(await api.system());
                    setMsg(
                      `Cookies saved: YouTube ${r.youtubeCookies}${r.loggedIn ? " (logged in)" : ""}, Twitch ${r.twitchCookies}${r.twitchLoggedIn ? " (logged in)" : ""}`,
                    );
                  } catch (err) {
                    setCookieWarn((err as Error).message);
                  }
                  e.target.value = "";
                }}
              />
            </label>
            {sys?.cookiesSet && (
              <button className="btn-danger" onClick={async () => (await api.deleteCookies(), setSys(await api.system()), setYtTest(null))}>
                Remove
              </button>
            )}
            <button
              className="btn-ghost"
              disabled={ytTest === "running"}
              onClick={async () => {
                setYtTest("running");
                try {
                  setYtTest(await api.youtubeTest());
                } catch (err) {
                  setYtTest({ ok: false, cookiesUsed: false, error: (err as Error).message });
                }
              }}
            >
              {ytTest === "running" ? <Loader2 size={14} className="animate-spin" /> : <PlayCircle size={14} />} Test YouTube access
            </button>
          </div>
          {ytTest && ytTest !== "running" && (
            <p className={ytTest.ok ? "mt-2 text-sm text-emerald-300" : "mt-2 whitespace-pre-wrap text-sm text-red-300"}>
              {ytTest.ok ? `✅ Works — fetched “${ytTest.title}”${ytTest.cookiesUsed ? " using your cookies" : " (no cookies needed)"}.` : `❌ ${ytTest.error}`}
            </p>
          )}
        </Section>
      </div>
    </Shell>
  );
}

function Section({ title, children, id }: { title: string; children: React.ReactNode; id?: string }) {
  return (
    <section className="card scroll-mt-20 p-5" id={id}>
      <h2 className="mb-4 font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** Channels from Postiz plus saved defaults that Postiz no longer lists. */
function mergeChannels(live: Integration[], saved: PublishTarget[]): (PublishTarget & { missing?: boolean })[] {
  const out: (PublishTarget & { missing?: boolean })[] = live
    .filter((i) => !i.disabled)
    .map((i) => ({ integrationId: i.id, identifier: i.identifier, name: i.name }));
  for (const t of saved) if (!out.some((o) => o.integrationId === t.integrationId)) out.push({ ...t, missing: live.length > 0 });
  return out;
}
