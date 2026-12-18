# Watchlog

A personal tracker for films, TV shows and anime. Each person signs in and keeps a private list: watched, episode progress per season, ratings, flags, screen-time stats and upcoming releases.

- Hosted on GitHub Pages (static files, no build step).
- Titles, posters, episode counts and release dates come live from TMDB.
- Lists are stored in Supabase, one private set of rows per signed-in user.

## One-time setup

1. **Supabase**: create a project, open SQL Editor, paste the contents of `supabase.sql` and run it. Under Authentication > Sign In / Providers > Email, turn off "Confirm email" so sign-up is instant.
2. **TMDB**: create a free account at themoviedb.org, then Settings > API, and request an API key.
3. **config.js**: paste the Supabase project URL, the Supabase publishable (anon) key and the TMDB API key, then commit.
4. **OMDb (optional)**: a free key from omdbapi.com, pasted as `OMDB_API_KEY` in `config.js`, makes poster ratings show real IMDb scores. Without it they show TMDB's score.
5. **GitHub Pages**: Settings > Pages > Deploy from a branch > `main` / root.

The Supabase publishable key is designed to be public; row-level security keeps each list private. The TMDB key is visible to anyone who reads this repository, which is acceptable for a free read-only key, but never put a Supabase secret key here.

This product uses the TMDB API but is not endorsed or certified by TMDB.
