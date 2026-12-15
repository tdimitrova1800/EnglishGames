// Which database a page talks to.
// - The live site (LIVE_HOSTS) uses the live database with the real students.
// - Everything else (Cloudflare previews of a Pull Request, your computer) uses the test database.
// - Automated tests set window.EG_DB = 'demo' and run with no database at all.
// These keys are public by design: the database rules decide what each user may do.

export const LIVE_HOSTS = ['englishgames-5ua.pages.dev'];

const DATABASES = {
  live: { name: 'live', url: 'https://vuifewjjvpkkatedplwp.supabase.co', key: 'sb_publishable_9D1obzqYnVDKeM_1cW8pzA_mBTR8Ind' },
  test: { name: 'test', url: 'https://snwlmmreuqreoqjwshyo.supabase.co', key: 'sb_publishable_Cdkqlu8lb6oxEwBXIRmuZg_4Xiyg0Qn' },
};

export function dbConfig() {
  if (window.EG_DB === 'demo') return { name: 'demo' };
  if (window.EG_DB && typeof window.EG_DB === 'object') return window.EG_DB;
  return LIVE_HOSTS.includes(location.hostname) ? DATABASES.live : DATABASES.test;
}

export const APP_VERSION = '1.3.0';
