/** Public values only. Elevated credentials exist in workers, never in this app. */
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const supabaseConfig = url && key ? { url, key } : null;
export const googleAuthEnabled = process.env.NEXT_PUBLIC_GOOGLE_AUTH === "1";
/** Never in production, and never when a real database is connected. */
export const sampleMode = process.env.BRAG_SAMPLE_MODE === "1" && process.env.NODE_ENV !== "production" && !supabaseConfig;
