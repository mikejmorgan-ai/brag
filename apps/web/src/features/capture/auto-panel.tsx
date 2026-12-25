"use client";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { ActionForm } from "@/components/action-form";
import { StartJobButton } from "@/components/start-job-button";
import { Button, describedBy, Field, Notice } from "@/components/ui";
import { removeDemoLogin, saveDemoLogin, saveSteps } from "./auto-actions.ts";
import type { AutoView, SceneView } from "./data.ts";
import { RECIPE_HELP } from "./recipe.ts";

export function AutoPanel({ scene, auto, projectId, versionId }: { scene: SceneView; auto: AutoView; projectId: string; versionId: string }) {
  const router = useRouter();
  const [removing, remove] = useTransition();
  const run = { projectId, storyboardVersionId: versionId, sceneKey: scene.sceneKey, disabled: scene.state === "processing" };
  const hint = `One step per line, for example: ${RECIPE_HELP.join(" · ")}`;
  return (
    <section aria-labelledby="auto-title" className="panel p-6">
      <h2 id="auto-title" className="text-xl font-semibold">Let Brag record this scene</h2>
      <p className="mt-1 text-muted">Brag opens your app, does exactly the steps below and records them. Use a demo account with made-up data.</p>
      <details className="mt-4" open={!!auto.login}>
        <summary className="cursor-pointer font-semibold">{auto.login ? `Signs in as ${auto.login.username}` : "Does your app need a sign-in?"}</summary>
        <ActionForm key={auto.login?.updatedAt ?? "new"} action={saveDemoLogin.bind(null, projectId)} submit={auto.login ? "Replace sign-in" : "Save sign-in"} className="mt-3 grid gap-4">
          {(e) => <>
            <Field id="loginUrl" label="Sign-in page" error={e.loginUrl}><input id="loginUrl" name="loginUrl" type="url" className="field" defaultValue={auto.login?.loginUrl ?? ""} aria-invalid={!!e.loginUrl} aria-describedby={describedBy("loginUrl", undefined, e.loginUrl)} /></Field>
            <Field id="username" label="Demo email or username" error={e.username}><input id="username" name="username" autoComplete="off" className="field" defaultValue={auto.login?.username ?? ""} aria-invalid={!!e.username} aria-describedby={describedBy("username", undefined, e.username)} /></Field>
            <Field id="password" label="Demo password" hint="Stored encrypted. It's never shown again, and it's never in the video." error={e.password}><input id="password" name="password" type="password" autoComplete="new-password" className="field" aria-invalid={!!e.password} aria-describedby={describedBy("password", true, e.password)} /></Field>
          </>}
        </ActionForm>
        {auto.login && <Button variant="secondary" className="mt-3" disabled={removing} onClick={() => remove(async () => { await removeDemoLogin(projectId); router.refresh(); })}>Remove sign-in</Button>}
      </details>
      <ActionForm key={`${versionId}-${scene.sceneKey}`} action={saveSteps.bind(null, { projectId, versionId, sceneKey: scene.sceneKey })} submit="Approve these steps" className="mt-5 grid gap-4">
        {(e) => <>
          <Field id="steps" label="Steps Brag performs" hint={hint} error={e.steps}><textarea id="steps" name="steps" rows={6} className="field font-mono text-sm" defaultValue={scene.recipe} aria-invalid={!!e.steps} aria-describedby={describedBy("steps", true, e.steps)} /></Field>
          <Field id="changes" label="Buttons that may change data" hint="One exact button name per line. Brag refuses to press any other button that saves, sends or deletes."><textarea id="changes" name="changes" rows={2} className="field" defaultValue={scene.changes.join("\n")} aria-describedby={describedBy("changes", true)} /></Field>
        </>}
      </ActionForm>
      {scene.automated && <div className="mt-5 flex flex-wrap items-start gap-3">
        <StartJobButton {...run} label="Test the steps" variant="secondary" kind="rehearse_scene" />
        <StartJobButton {...run} label="Record with Brag" kind="capture_scene" />
      </div>}
      {scene.tested && <div className="mt-4"><Notice tone="success" title="The test run passed">The steps worked. Nothing was recorded.</Notice></div>}
    </section>
  );
}
