import { DurableObject } from "cloudflare:workers";

/** Secrets and settings handed to the container. Set as Worker secrets by .github/workflows/deploy-workers.yml. */
const PASSED = ["SUPABASE_URL", "SUPABASE_SECRET_KEY", "BRAG_LLM_PROVIDER", "BRAG_LLM_MODEL", "ANTHROPIC_API_KEY", "ELEVENLABS_API_KEY", "BRAG_TTS_MODEL"];

export class BragWorkers extends DurableObject {
  async keepRunning() {
    const container = this.ctx.container;
    const image = container.images.base;
    const env = Object.fromEntries(PASSED.filter((k) => this.env[k]).map((k) => [k, this.env[k]]));
    // A running container keeps its old image and settings, so replace it after a deploy that changed either.
    const bytes = new TextEncoder().encode(JSON.stringify([image, env]));
    const version = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (container.running && (await this.ctx.storage.get("version")) !== version) await container.destroy();
    if (!container.running) {
      container.start({ image, instance: "standard-2", enableInternet: true, env });
      await this.ctx.storage.put("version", version);
    }
    await container.setInactivityTimeout(10 * 60_000);
  }
}

export default {
  fetch: () => new Response("Not found", { status: 404 }),
  async scheduled(_event, env) { await env.WORKERS.getByName("main").keepRunning(); },
};
