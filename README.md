# Technovator 360 Viewer

Upload 360° photos, view them in [Pannellum](https://pannellum.org/), and pin information
hotspots to spots in each photo. You need an account to use it, and every tour is private
to the account that made it: there is no public gallery.

It is a static site (plain HTML and JavaScript, no build step) backed by
[Supabase](https://supabase.com/) for sign-in, the database and photo storage. It uses the
**same Supabase project as the Technovator AR/VR Model Viewer**, so one account signs in to both.

| Page | What it does |
| --- | --- |
| `login.html` | Sign in, create an account, reset a forgotten password. |
| `index.html` | **My tours**: the signed-in user's own tours. |
| `editor.html?tour=…` | Create, rename and delete tours, upload 360° photos as scenes, and place info hotspots by clicking the photo. |
| `viewer.html?tour=…` | Shows a tour: scenes, info hotspots, scene links, and a map when scenes have locations. |
| `gallery.html` | Old address; forwards to My tours. |

Shared code lives in `app.js` (sign-in check, data access, demo data). Supabase settings are
in `config.js`.

## One-time Supabase setup

Do these in the model viewer's Supabase project (dashboard → that project).

1. **Create the tables and storage rules.** Open **SQL Editor → New query**, paste all of
   [`supabase/migrations/20261207000000_private_tours.sql`](supabase/migrations/20261207000000_private_tours.sql),
   and click **Run**. It creates the `tours`, `scenes`, `scene_links` and `hotspots` tables,
   a private `tour-photos` storage bucket, and the security rules. It doesn't touch the model
   viewer's `models` bucket or anything else that is already there. Run it once; running it
   again fails because the tables already exist.
2. **Allow the sign-in emails to come back to this site.** Open **Authentication → URL
   Configuration** and under **Redirect URLs** add:
   - `https://technovator-360-viewer.vercel.app/**`
   - `http://localhost:8000/**` (only if you test locally)

   Leave **Site URL** as it is (the model viewer). Without this step, the confirm-account and
   reset-password links in emails open the model viewer instead of this site.

`config.js` already holds the project URL and its publishable (anon) key. Those are meant to be
public; the security rules decide what each user can see. Never put the `service_role` key in
this repository.

## How privacy is enforced

- Every row has an `owner_id` that defaults to the signed-in user. Row-level security lets a
  user read, add, change and delete only rows where `owner_id` is their own id. Signed-out
  visitors can't read the tables at all.
- Scenes, hotspots and links reference their tour together with its owner, so nothing can be
  attached to someone else's tour.
- Photos are stored as `<user id>/<tour id>/<file>` in the **private** `tour-photos` bucket.
  Storage rules only let a user touch files in their own folder, and the pages show photos
  through signed URLs that expire after 4 hours.
- Deleting a tour or scene deletes its rows and its photos. Deleting a Supabase user removes
  their tours, scenes and hotspots; their photo files stay in storage until removed in the
  dashboard.

## The example tour

The first time an account opens My tours, it gets one example tour, **UMass Boston (example)**,
with one scene per campus building (list in `EXAMPLE_BUILDINGS` in `app.js`). Each scene has a
drawn placeholder photo; select a scene in the editor and click **Replace photo** to upload a
real one. The account's metadata records `tour360_example_added`, so deleting the example
doesn't bring it back. `?demo` shows the same tour.

## Photos

Use equirectangular JPG or PNG photos, twice as wide as they are tall (the normal export from
360° cameras), up to 50 MB. Photos wider than 8192 px may not open on phones and older
laptops. The editor also saves a small preview of each photo for the My tours page.

## Trying it without Supabase

Add `?demo` to any page (for example `index.html?demo`) to use the example tour without
signing in. Demo changes, including uploaded photos, are kept only until the page is reloaded.
To run it locally, start `python3 -m http.server 8000` in this folder and open
`http://localhost:8000/`.
