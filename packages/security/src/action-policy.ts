import type { AllowedMutation, SceneAction } from "@brag/contracts";

export interface ActionPolicy {
  mode: "explore" | "scene";
  allowedOrigins: readonly string[];
  allowedMutations: readonly AllowedMutation[];
}
/** What the browser reports about the matched element. Planning calls omit it. */
export interface ElementFacts {
  accessibleName: string;
  isSubmit: boolean;
  isPassword: boolean;
  isFileInput: boolean;
}
export type ActionDecision =
  | { allowed: true; mutation: boolean }
  | { allowed: false; reason: "origin" | "mutation_not_authorized" | "credentials" | "file" | "explore_read_only"; message: string };

const MUTATING = /\b(add|apply|approve|archive|assign|book|buy|cancel|charge|checkout|clear|complete|confirm|connect|create|deactivate|delete|deploy|disable|disconnect|donate|duplicate|enable|export|import|install|invite|launch|log ?out|merge|move|new|order|pay|place|post|publish|purchase|refund|register|reject|remove|rename|reply|reset|resolve|restore|revoke|run|save|schedule|send|share|sign ?(in|out|up)|start|stop|submit|subscribe|sync|transfer|unsubscribe|update|upgrade|upload|withdraw)\b/i;

/** Deliberately over-inclusive: a false positive asks the user, a false negative changes their data. */
export const looksMutating = (name: string): boolean => MUTATING.test(name) || name.trim() === "";

const nameOf = (a: SceneAction): string => {
  if (!("target" in a) || !a.target) return "";
  switch (a.target.by) { case "role": return a.target.name; case "testId": return a.target.id.replace(/[-_]+/g, " "); default: return a.target.text; }
};

/**
 * The single authorization rule, used at planning, approval and execution time. Its inputs are the
 * user's own settings and typed actions. Page text is never an input, so nothing a page says can widen it.
 */
export function authorizeAction(action: SceneAction, policy: ActionPolicy, currentOrigin: string, facts?: ElementFacts): ActionDecision {
  if (!policy.allowedOrigins.includes(currentOrigin))
    return { allowed: false, reason: "origin", message: `${currentOrigin} isn't an authorized origin.` };
  if (facts?.isPassword) return { allowed: false, reason: "credentials", message: "Brag never types into password fields." };
  if (facts?.isFileInput) return { allowed: false, reason: "file", message: "File uploads aren't supported." };

  switch (action.kind) {
    case "navigate": {
      const target = new URL(action.url).origin;
      return policy.allowedOrigins.includes(target) ? { allowed: true, mutation: false }
        : { allowed: false, reason: "origin", message: `${target} isn't an authorized origin.` };
    }
    case "fill": case "select":
      // Entering text is local until something submits it; exploration doesn't need it.
      return policy.mode === "explore"
        ? { allowed: false, reason: "explore_read_only", message: "Exploration is read-only." }
        : { allowed: true, mutation: false };
    case "click": {
      const names = [nameOf(action), ...(facts ? [facts.accessibleName] : [])];
      if (!facts?.isSubmit && !names.some(looksMutating)) return { allowed: true, mutation: false };
      if (policy.mode === "explore")
        return { allowed: false, reason: "explore_read_only", message: `"${names.at(-1)}" may change data, so exploration skipped it.` };
      const actual = facts?.accessibleName ?? nameOf(action);
      const ok = policy.allowedMutations.some((m) => m.origin === currentOrigin && m.label.toLowerCase() === actual.trim().toLowerCase());
      return ok ? { allowed: true, mutation: true }
        : { allowed: false, reason: "mutation_not_authorized", message: `"${actual}" may change data in your app. Authorize it in the project brief to use it.` };
    }
    default:
      return { allowed: true, mutation: false };
  }
}
