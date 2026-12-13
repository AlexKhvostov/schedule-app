// Dedicated local Demo: never inherit Working credentials from .env.local.
process.env.NEXT_PUBLIC_SUPABASE_URL = "";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "";
process.env.NEXT_PUBLIC_CALENDAR_PLANS = "on";
process.env.NEXT_DIST_DIR = ".next-templates-local";
process.argv = [process.argv[0], "next", "dev", "--hostname", "127.0.0.1", "--port", "3133"];
await import("next/dist/bin/next");
