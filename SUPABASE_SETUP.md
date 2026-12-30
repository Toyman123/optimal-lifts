# Supabase setup

Sign-in is required. Each user's workouts are stored in Supabase; the browser keeps only a working cache for the signed-in user, which is cleared on sign-out.

If the project URL stops resolving, the free-tier project was paused and then deleted. Restore it or create a new project and repeat these steps.

1. Create a Supabase project.
2. Open **SQL Editor**, paste the contents of `supabase/migrations/001_user_workout_data.sql`, and run it once. Then do the same with `supabase/migrations/002_api_usage_limits.sql`, which adds daily and per-minute limits per user for the server endpoints. The app works without the second file, but those limits then only hold within a single server instance.
3. In **Authentication → URL Configuration**, set the production Vercel URL as the Site URL. Add `http://127.0.0.1:5173/**` as an additional redirect URL for local development.
4. In **Authentication → Sign In / Providers**, keep Email enabled. To support the “Continue with Google” button, enable Google and add a Google OAuth client ID and secret. In Google Cloud, use the Supabase callback URL shown on that provider screen as the authorized redirect URI.
5. Copy the Project URL and Publishable key from the Supabase project settings.
6. Add these variables locally and in the Vercel project:

   ```text
   VITE_SUPABASE_URL=https://your-project.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
   ```

7. Redeploy after adding the Vercel variables.
8. Open the app and sign in with an email/password account or Google. Email confirmation behavior follows the setting in **Authentication → Sign In / Providers → Email**.

The publishable key is designed for browser use. Access to workout data is enforced by authentication and row-level security. Never place a Supabase service-role key in a `VITE_` variable or browser code.

Each user has one private JSON workout document in `public.user_workout_data`. It includes routines, variations, sessions, order snapshots, sets, comments, and the unfinished draft. When two devices both have changes, `src/merge.ts` combines them against the last copy they shared, so sets logged on either device are kept. Each write names the version it started from, and the database refuses it if another device wrote first; the app then merges and tries again. If a browser was last used by a different account, that person's local data is never uploaded.

Password reset emails open `/app`. Add your site's `/app` address (for example `https://your-site.example/app`) under **Authentication → URL Configuration → Redirect URLs**, or the link opens the homepage instead.
