# Putting the Daily Scrum Tracker online (Supabase + Vercel)

Allow about 15 minutes. You need a Supabase account, a Vercel account and, for drafting with Claude, an Anthropic API key.
Keep keys out of chat, email and git. Paste them only into the Vercel and Supabase dashboards.

## 1. Supabase (the database)

1. Create a project on the free plan, in the region closest to your team. Save the database password somewhere safe. The site doesn't use it.
2. **SQL Editor → New query**: paste all of `supabase/schema.sql`, then **Run**. You should see "Success. No rows returned". It's safe to run again.
3. **New query**: paste all of `export/data.sql`, then **Run**. This loads the roster and the 98 items from the claude.ai tracker.
   Run it **once only**, before the team starts using the site. Running it again overwrites those items with the old exported copy.
   *Shortcut from this PC:* set `SUPABASE_DB_URL` in `.env.local` to the **Connect → Direct** connection string (with your database password), then run `npm run db:setup -- --data`. It does steps 2 and 3, and it skips the data if the table already has records.
4. Copy three values:
   - **Project URL**: the **Connect** button, or Project Settings → Data API.
   - **Publishable key** (`sb_publishable_…`): Project Settings → API Keys. The legacy `anon` key also works.
   - **Secret key** (`sb_secret_…`): same page. The legacy `service_role` key also works. This key stays on the server only.

## 2. Vercel (the website)

**Option A: from this folder, no git needed** (in PowerShell):

```powershell
cd D:\Daily-Updates\portal
$env:npm_config_cache = "D:\Daily-Updates\.npm-cache"   # C: is full
npx vercel          # log in, accept the defaults; vercel.json sets up the build
```

**Option B: from GitHub.** Push this folder to a **private** repo. `.gitignore` already keeps team data and keys out. Then in Vercel go to **Add New → Project → Import**. Leave the framework preset as "Other".

Then, in the project, open **Settings → Environment Variables** and add:

| Name | Value |
|---|---|
| `SUPABASE_URL` | Project URL |
| `SUPABASE_PUBLISHABLE_KEY` | publishable key |
| `SUPABASE_SECRET_KEY` | secret key (mark it **Sensitive**) |
| `ADMIN_PASSCODE` | a long phrase only you know, e.g. three random words (Sensitive) |
| `ANTHROPIC_API_KEY` | from console.anthropic.com (Sensitive). Optional: without it you enter items by hand. |

Redeploy so the settings apply: **Deployments → ⋯ → Redeploy**, or run `npx vercel --prod`. The site picks up changed settings only on a new deployment.

## 3. Using it

- **Team members:** open the link and pick their name. There is no sign-in. They can update status, owner, timeline and remarks on any item, and every change shows up live for everyone.
- **You (admin):** click your name at the top right → **Scrum admin** → enter the passcode. You can also open `<site>/#post`. **Post today's scrum** then appears: paste the transcript or minutes, choose **Generate with Claude** (or **Enter items by hand**), review, then **Publish to tracker**.
- **Sharing:** post the link in Teams or WhatsApp; it shows a preview card. The page is hidden from search engines, but anyone who has the link can open it.

## Good to know

- Only the passcode holder can post meetings, delete items or edit the roster. If the passcode leaks, change `ADMIN_PASSCODE` and redeploy; old passcodes stop working on the next page load.
- Names are self-chosen, so the change history records whatever name someone picked.
- Drafts use `claude-opus-5-5` at effort `medium`. If Claude declines a request, the API re-runs it on a fallback model. Optional variables: `ANTHROPIC_MODEL`, `ANTHROPIC_EFFORT` (low, medium, high, xhigh or max) and `ANTHROPIC_FALLBACKS=off`. Each draft is billed to your Anthropic account. To use a different LLM, replace `api/draft.js`; nothing else calls the model.
- Free Supabase projects pause after a week with no activity. Daily use keeps the project awake; if it does pause, restore it from the dashboard.
- Vercel's free Hobby plan is meant for non-commercial use, so a company team tool may need Vercel Pro.
- Faster saves: set the Vercel function region to match the Supabase region (Settings → Functions).
- Snapshots: use **Download Excel** on the site, or export the read-only `tracker` view from Supabase's Table Editor.

## If something's wrong

| You see | Fix |
|---|---|
| "This site isn't connected to its database yet" | Add the Supabase variables in Vercel, then redeploy. |
| "the tracker table is missing" | Run `supabase/schema.sql` in the SQL Editor. |
| "Supabase rejected the site's key" | Check `SUPABASE_PUBLISHABLE_KEY` (it must not be the secret key), then redeploy. |
| "Admin actions are off" | Set `ADMIN_PASSCODE`, then redeploy. |
| Claude drafts fail with a key error | Check `ANTHROPIC_API_KEY` and your Anthropic billing. |
| Changes only appear after a reload | Run `supabase/schema.sql` again; it adds the table to live updates. |
| Deploy error about `maxDuration` | Turn on Fluid compute (Settings → Functions), or change 300 to 60 in `vercel.json`. |

## Testing on your PC

- `npm run dev:fake` runs the site at http://localhost:8787 against built-in fake versions of Supabase and Claude. No keys are needed, and the passcode is `scrum admin test`.
- `npm run dev` does the same against the real services. Copy `.env.example` to `.env.local` and fill it in first; that file never leaves your PC.
- `npm run build` still rebuilds the claude.ai artifact version from the same code.
