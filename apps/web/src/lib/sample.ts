import "server-only";
import { readVideoPlan, brandKit, projectBrief, DURATION_LIMITS } from "@brag/contracts";
import type { ProjectView } from "./projects";

/**
 * SAMPLE CONTENT for reviewing the interface without a database. Only planning inputs are here.
 * There are deliberately no sample assessments, recordings, voiceovers or renders: showing those
 * would imply services that aren't running.
 */
export const sampleBrand = { id: "00000000-0000-4000-8000-0000000000b1", logo_path: null, revision: 1,
  ...brandKit.parse({ name: "Harbor (sample)", primaryColor: "#5FD0A0", backgroundColor: "#10201E", textColor: "#F3F7F5", openingLine: "Meet Harbor", closingLine: "Try Harbor today" }) };
export const sampleProjects: ProjectView[] = [{
  id: "00000000-0000-4000-8000-000000000001", name: "Harbor contacts tour (sample)", brandKitId: sampleBrand.id, updatedAt: "2026-12-01T09:00:00Z", archived: false,
  videoPlan: readVideoPlan({}), brief: projectBrief.parse({
    applicationUrl: "https://harbor.demo-app.dev", audience: "Owners of small service firms", objective: "Show how quickly a new contact becomes a tracked deal",
    primaryWorkflow: "Open contacts, add one, see it in the pipeline", featuresEmphasize: ["Contact list", "Pipeline summary"], featuresExclude: ["Billing"],
    durationSeconds: DURATION_LIMITS.default, aspectRatio: "16:9", tone: "clear", voiceId: "", callToAction: "Start free",
    authorizedOrigins: ["https://harbor.demo-app.dev"], allowedMutations: [], pronunciations: [],
  }),
}];
