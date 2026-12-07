// Supabase connection settings for every page.
// Copy them from your Supabase project: Project Settings → API (or "API Keys").
//   supabaseUrl      the "Project URL", e.g. https://abcdefghijklmnop.supabase.co
//   supabaseAnonKey  the "anon public" key (or the newer "publishable" key, sb_publishable_…)
// Both are meant to be public: what each visitor can read or change is enforced by the
// row-level security rules in supabase/migrations. Never put the service_role key here.
//
// This is the same Supabase project as the Technovator AR/VR Model Viewer, so one account
// signs in to both sites.
window.TOUR_CONFIG = {
  supabaseUrl: 'https://cdlnlhdeslmdzwbkskqc.supabase.co',
  supabaseAnonKey: 'sb_publishable_i5h1CPV7RNrK13PSV9ADxw_wZtD1l8z',
  photoBucket: 'tour-photos'
};
