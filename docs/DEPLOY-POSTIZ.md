# Postiz on the same server: post clips to YouTube and Facebook

ClipForge publishes through [Postiz](https://docs.postiz.com), an open-source social scheduler. Postiz holds the YouTube and Facebook logins and does the actual uploads. ClipForge sends it the rendered MP4 plus the Shorts details through the Postiz Public API.

Once this is set up, the flow is:

1. ClipForge creates clips (AI suggestions or manual).
2. **Publish all** on the video page sends every selected clip to your YouTube channel and Facebook Page. You can post them now or spread them out (e.g. one every 3 hours). Clips that aren't rendered yet are rendered first, then posted automatically.

Allow about an hour for the first setup, mostly the Google and Meta developer consoles.

---

## 1. Domain and DNS

Pick a subdomain, e.g. `postiz.example.com`, and point an **A record** at the server's public IP, the same as for ClipForge.

## 2. Turn Postiz on in the ClipForge stack

Postiz is part of the ClipForge stack (`deploy/portainer-stack.yml`) and adds only **two containers**:

- `postiz`
- `temporal`, the scheduler Postiz needs for timed posts.

Nothing is duplicated:

- **Postgres:** your existing server, through the same `DATABASE_URL` ClipForge uses, so there's no extra connection string to set.
  - Postiz works in its own `postiz` **schema** inside ClipForge's database. It must not share ClipForge's tables, because Postiz's startup (`prisma db push`) reshapes whatever schema it is given.
  - Temporal logs in with the same user and keeps two databases of its own on that server.
- **Redis:** the stack's `redis` container. Postiz uses DB 1 and ClipForge's job queue uses DB 0.

### 2a. One-time SQL on your Postgres

Temporal creates its two databases (`temporal`, `temporal_visibility`) on first start, so the database user from `DATABASE_URL` must be allowed to create databases. Run this once as a superuser, e.g. `sudo -u postgres psql`:

```sql
ALTER ROLE clipforge CREATEDB;
```

That's the only database change. ClipForge's own tables and migrations are unaffected.

**Allow connections to the new databases.** This only matters if your `pg_hba.conf` lists databases by name (e.g. `host clipforge clipforge 172.16.0.0/12 scram-sha-256`). In that case, add this line and reload Postgres:
```
host temporal,temporal_visibility,postgres clipforge 172.16.0.0/12 scram-sha-256
```
If it uses `all`, there's nothing to do.

The connection URL must have a password without `/ + @ : # ?`, or have them URL-encoded. It also needs a `?` part (e.g. `?sslmode=disable`), because `&schema=postiz` is appended to it.

### 2b. Stack variables

1. In Portainer, open **Stacks → your ClipForge stack (e.g. `clipping`) → Editor**, and scroll to **Environment variables**.
2. Add these:

   | Variable | Value |
   |---|---|
   | `POSTIZ_DOMAIN` | `postiz.example.com`, with no `https://` |
   | `POSTIZ_JWT_SECRET` | output of `openssl rand -hex 32` |
   | `POSTIZ_DATABASE_URL` | optional. Defaults to your `DATABASE_URL` plus `&schema=postiz`. Set it only if your `DATABASE_URL` has no `?…` part. |
   | `TEMPORAL_DB_USER`, `TEMPORAL_DB_PASSWORD`, `TEMPORAL_DB_HOST`, `TEMPORAL_DB_PORT` | optional. By default these are read from your `DATABASE_URL`. Set them only to give Temporal a different database login. |
   | `POSTIZ_DISABLE_SIGNUP` | `false` for now (step 4 switches it to `true`) |
   | `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` | from step 5. Leave empty for the first deploy and update the stack later. |
   | `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` | from step 6. Same as above. |
   | `POSTIZ_TAG` | optional, recommended: a fixed Postiz version (e.g. `v2.x.y` from the [releases page](https://github.com/gitroomhq/postiz-app/releases)), so ClipForge updates never upgrade Postiz by surprise. The default is `latest`. |
   | `POSTIZ_PORT` | optional, default `4007`. Use a free port. |

3. Click **Update the stack** with **Re-pull image** on, and **Prune services** on (removes containers of an older Postiz setup). `postiz` and `temporal` appear next to the ClipForge containers.
   - The first start takes 2–3 minutes. Temporal creates the `temporal` and `temporal_visibility` databases and their tables, and Postiz creates its tables in the `postiz` schema.
   - Postiz then listens on `127.0.0.1:4007`.
   - Together the two containers use about 600–800 MB of RAM.

ClipForge talks to Postiz **inside the stack** at `http://postiz:5000/api/public/v1`, so uploads don't go through nginx. Postiz still needs its own public domain (step 3), because the YouTube and Facebook logins redirect back to it and you use its web UI there.

Updating the stack only recreates containers whose image changed. Re-pulling for a new ClipForge version doesn't restart Postiz unless a new Postiz image was also published under your `POSTIZ_TAG`.

**Upgrading from the earlier setup** (with `postiz-postgres`, `postiz-redis`, `temporal-postgresql` and `temporal-elasticsearch`): after the update, remove the leftovers. They hold no data you need yet.

```bash
docker rm -f $(docker ps -aq --filter name=postiz-postgres --filter name=postiz-redis --filter name=temporal-postgresql --filter name=temporal-elasticsearch) 2>/dev/null
```
```bash
docker volume ls --format '{{.Name}}' | grep -E 'postiz-postgres|postiz-redis|temporal-postgres|temporal-elasticsearch'
```
Then `docker volume rm` each name that command lists.

## 3. CloudPanel site (HTTPS)

1. In CloudPanel, go to **Sites → Add Site → Create a Reverse Proxy**. Use domain `postiz.example.com` and reverse proxy URL `http://127.0.0.1:4007`.
2. Under **SSL/TLS**, issue a Let's Encrypt certificate.
3. Open **Vhost**. Inside the `server { listen 443 … }` block, raise the upload limit (rendered clips are uploaded to Postiz in one request) and give long uploads time to finish:

   ```nginx
   client_max_body_size 1g;
   proxy_read_timeout 600s;
   proxy_send_timeout 600s;
   ```

4. Open `https://postiz.example.com`. The Postiz sign-up page should appear.

## 4. Create your Postiz account, then close sign-ups

1. Sign up with your email. This first account owns the workspace.
2. In Portainer, set `POSTIZ_DISABLE_SIGNUP` to `true` and **Update the stack**, so nobody else can register on your server.

## 5. YouTube: Google Cloud OAuth app

Postiz needs your own Google OAuth client to upload to YouTube.

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project (e.g. "Postiz").
2. Go to **APIs & Services → Library** and enable **YouTube Data API v3**. Also enable **YouTube Analytics API** and **YouTube Reporting API**, which Postiz uses for stats.
3. Go to **OAuth consent screen**:
   - Choose **External**.
   - Set the app name and your email.
   - Under **Test users**, add the Google account that owns your YouTube channel.
   - You can keep the app in **Testing**. Only test users can connect, and that's fine for your own channel.
4. Go to **Credentials → Create credentials → OAuth client ID → Web application**:
   - **Authorized redirect URI:** `https://postiz.example.com/integrations/social/youtube`
   - Copy the **Client ID** and **Client secret** into the stack's `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`, then **Update the stack**.
5. In Postiz, go to **Add channel → YouTube**, sign in with that Google account, and pick your channel.
   - For a **Brand account** channel, follow the extra steps in the [Postiz YouTube docs](https://docs.postiz.com/providers/youtube).

**Quota:** a Google project gets 10,000 API units per day by default, and one upload costs about 1,600. That's **about 6 uploads per day**. Use spacing (step 8) to stay under it, or request more quota from Google in **APIs & Services → YouTube Data API v3 → Quotas**.

**Shorts:** YouTube decides on its own what counts as a Short. A vertical video of 3 minutes or less becomes a Short. ClipForge's 9:16 clips qualify, and the `#Shorts` hashtag in Details helps.

## 6. Facebook Page: Meta app

1. At [developers.facebook.com](https://developers.facebook.com/), go to **My Apps → Create app**. Choose use case **Other**, then type **Business**.
2. Add the **Facebook Login for Business** product:
   - **Valid OAuth Redirect URI:** `https://postiz.example.com/integrations/social/facebook`
3. Under **App settings → Basic**, copy the **App ID** and **App secret** into `FACEBOOK_APP_ID` and `FACEBOOK_APP_SECRET`, then **Update the stack**.
4. In Postiz, go to **Add channel → Facebook Page** and pick your Page.

**Development vs Live:** in Development mode, posts made through the app are only visible to the app's admins, developers and testers. To make posts public:
- Switch the app to **Live**. That needs a privacy policy URL, and for public use Meta business verification.
- Request the permissions `pages_show_list`, `pages_manage_posts`, `pages_read_engagement` and `business_management`.

If only you use the app on your own Page, the [Postiz Facebook docs](https://docs.postiz.com/providers/facebook) explain which steps you can skip.

Clips are posted to the Page as **video posts**. Postiz's Facebook integration doesn't create Reels.

## 7. Connect ClipForge to Postiz

1. In Postiz, open **Settings → Public API** and copy the API key.
2. In ClipForge, open **Settings → Postiz**:
   - **API URL:** leave the default `http://postiz:5000/api/public/v1` (the Postiz in this stack). For a Postiz elsewhere, use `https://its-domain/api/public/v1`. The `/api` part is required for self-hosted Postiz.
   - **API key:** the key you copied.
   - Click **Test connection**. It should list your YouTube channel and Facebook Page.
3. Under **Default channels**, tick the YouTube channel and the Facebook Page.
4. Set **Time between posts**, e.g. 180 minutes. Click **Save settings**.

## 8. Publish

On a video page:

1. Fill in the clips' **Details** (title, description, hashtags). **Write with AI** does this in one click.
2. Click **Publish all** in the header.
   - Tick the clips you want. Clips already posted are unticked.
   - Choose **Post now** or **Schedule**, with a first post time and spacing.
   - Optionally choose **Save as drafts in Postiz** to review there before anything goes out.
   - Click **Publish**.

Each clip card then shows *Rendering → Queued → Scheduled/Posted*, or *Failed* with the reason. In Postiz, the posts appear in the calendar.

## Troubleshooting

- **Test connection says the key was rejected:** copy the key again from Postiz → Settings → Public API.
- **404 from Postiz:** the URL must end in `/api/public/v1`.
- **"rate limit reached":** Postiz allows `POSTIZ_API_LIMIT` (default 90) posts per hour through the API. Raise it in the stack.
- **YouTube upload fails with a quota error:** you've hit the ~6 uploads per day limit. Schedule the rest for tomorrow, or request more quota.
- **Facebook posts aren't visible to others:** the Meta app is still in Development mode (see step 6).
- **Upload to Postiz fails with 413:** raise `client_max_body_size` in the Postiz vhost (step 3).
- **Temporal keeps restarting on first deploy:** check its log.
  - `password authentication failed` or `no pg_hba.conf entry`: allow the `temporal`, `temporal_visibility` and `postgres` databases in `pg_hba.conf` (step 2a).
  - `permission denied to create database`: run `ALTER ROLE clipforge CREATEDB;` (step 2a).
  - A dynamic-config error: remove the `DYNAMIC_CONFIG_FILE_PATH` line from the `temporal` service in `deploy/portainer-stack.yml` in your fork.
- **Postiz log shows `P1013 … invalid port number`:** the password in your `DATABASE_URL` contains a special character. Use a letters-and-digits password, or URL-encode it (`/` → `%2F`, `@` → `%40`, `+` → `%2B`).
- **Upgrading Postiz:** set `POSTIZ_TAG` to a version and update the stack. Read the [Postiz migration notes](https://docs.postiz.com/installation/migration) before jumping major versions.
