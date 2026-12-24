"use client";
import { useState } from "react";
import { ActionForm } from "@/components/action-form";
import { Button, describedBy, Field } from "@/components/ui";
import { saveNarration } from "./actions";

export function NarrationEditor({ projectId, versionId, sceneKey, narration, number }: { projectId: string; versionId: string; sceneKey: string; narration: string; number: number }) {
  const [text, setText] = useState(narration), id = `narration-${number}`, changed = text.trim() !== narration.trim();
  const [editing, setEditing] = useState(false);
  if (!editing) return (
    <div><h3 className="font-semibold">Script</h3><p className="mb-3 mt-1 max-w-3xl whitespace-pre-wrap">{narration || <span className="text-muted">No words in this scene.</span>}</p><Button variant="secondary" onClick={() => setEditing(true)}>Edit script</Button></div>
  );
  return (
    <ActionForm action={saveNarration.bind(null, projectId, versionId, sceneKey)} submit="Save script" className="max-w-3xl [&>div]:mt-3">
      {(e) => <Field id={id} label="Script" error={e.narration} hint={<span className={changed ? "text-warn" : ""}>Saving withdraws your script's approval. You'll approve it again, then regenerate this scene's voice. Recordings are kept.</span>}>
        <textarea autoFocus id={id} name="narration" rows={3} maxLength={1500} value={text} onChange={(ev) => setText(ev.target.value)} className="field" aria-invalid={!!e.narration} aria-describedby={describedBy(id, true, e.narration)} /></Field>}
    </ActionForm>
  );
}
