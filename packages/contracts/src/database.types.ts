
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "application_connections": {
                  Row: {
                    "access_mode": string,"allowed_origins": (string)[],"authorized_at": string,"authorized_by": string,"base_url": string,"blocked_code": string | null,"dependency_origins": (string)[],"id": string,"limits": NonNullable<Json>,"project_id": string,"status": string,"status_detail": string | null,"verified_at": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "access_mode"?: string,"allowed_origins": (string)[],"authorized_at"?: string,"authorized_by"?: string,"base_url": string,"blocked_code"?: string | null,"dependency_origins"?: (string)[],"id"?: string,"limits"?: NonNullable<Json>,"project_id": string,"status"?: string,"status_detail"?: string | null,"verified_at"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "access_mode"?: string,"allowed_origins"?: (string)[],"authorized_at"?: string,"authorized_by"?: string,"base_url"?: string,"blocked_code"?: string | null,"dependency_origins"?: (string)[],"id"?: string,"limits"?: NonNullable<Json>,"project_id"?: string,"status"?: string,"status_detail"?: string | null,"verified_at"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "application_connections_project_id_workspace_id_fkey"
      columns: ["project_id","workspace_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id","workspace_id"]
    }
                  ]
                },"application_findings": {
                  Row: {
                    "claim": string,"confidence": string,"evidence_status": Database["public"]['Enums']["evidence_status"],"id": string,"job_id": string,"limitations": string,"observation_ref": string | null,"observed_at": string,"page_id": string | null,"project_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "claim": string,"confidence": string,"evidence_status": Database["public"]['Enums']["evidence_status"],"id"?: string,"job_id": string,"limitations"?: string,"observation_ref"?: string | null,"observed_at": string,"page_id"?: string | null,"project_id": string,"workspace_id": string
                  }
                  Update: {
                    "claim"?: string,"confidence"?: string,"evidence_status"?: Database["public"]['Enums']["evidence_status"],"id"?: string,"job_id"?: string,"limitations"?: string,"observation_ref"?: string | null,"observed_at"?: string,"page_id"?: string | null,"project_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "application_findings_job_id_workspace_id_fkey"
      columns: ["job_id","workspace_id"]
isOneToOne: false
      referencedRelation: "jobs"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "application_findings_page_id_workspace_id_fkey"
      columns: ["page_id","workspace_id"]
isOneToOne: false
      referencedRelation: "application_pages"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "application_findings_project_id_workspace_id_fkey"
      columns: ["project_id","workspace_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id","workspace_id"]
    }
                  ]
                },"application_pages": {
                  Row: {
                    "connection_id": string,"id": string,"job_id": string,"observation": NonNullable<Json>,"observed_at": string,"project_id": string,"screenshot_artifact_id": string | null,"title": string,"url": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "connection_id": string,"id"?: string,"job_id": string,"observation": NonNullable<Json>,"observed_at": string,"project_id": string,"screenshot_artifact_id"?: string | null,"title"?: string,"url": string,"workspace_id": string
                  }
                  Update: {
                    "connection_id"?: string,"id"?: string,"job_id"?: string,"observation"?: NonNullable<Json>,"observed_at"?: string,"project_id"?: string,"screenshot_artifact_id"?: string | null,"title"?: string,"url"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "application_pages_connection_id_workspace_id_fkey"
      columns: ["connection_id","workspace_id"]
isOneToOne: false
      referencedRelation: "application_connections"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "application_pages_job_id_workspace_id_fkey"
      columns: ["job_id","workspace_id"]
isOneToOne: false
      referencedRelation: "jobs"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "application_pages_project_id_workspace_id_fkey"
      columns: ["project_id","workspace_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "application_pages_screenshot_artifact_id_workspace_id_fkey"
      columns: ["screenshot_artifact_id","workspace_id"]
isOneToOne: false
      referencedRelation: "artifacts"
      referencedColumns: ["id","workspace_id"]
    }
                  ]
                },"artifacts": {
                  Row: {
                    "bucket": string,"bytes": number,"created_at": string,"duration_ms": number | null,"height": number | null,"id": string,"job_id": string | null,"kind": string,"metadata": NonNullable<Json>,"mime_type": string,"path": string,"project_id": string,"scene_key": string | null,"sha256": string,"storyboard_version_id": string | null,"verified_at": string | null,"width": number | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bucket"?: string,"bytes": number,"created_at"?: string,"duration_ms"?: number | null,"height"?: number | null,"id"?: string,"job_id"?: string | null,"kind": string,"metadata"?: NonNullable<Json>,"mime_type": string,"path": string,"project_id": string,"scene_key"?: string | null,"sha256": string,"storyboard_version_id"?: string | null,"verified_at"?: string | null,"width"?: number | null,"workspace_id": string
                  }
                  Update: {
                    "bucket"?: string,"bytes"?: number,"created_at"?: string,"duration_ms"?: number | null,"height"?: number | null,"id"?: string,"job_id"?: string | null,"kind"?: string,"metadata"?: NonNullable<Json>,"mime_type"?: string,"path"?: string,"project_id"?: string,"scene_key"?: string | null,"sha256"?: string,"storyboard_version_id"?: string | null,"verified_at"?: string | null,"width"?: number | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "artifacts_job_id_workspace_id_fkey"
      columns: ["job_id","workspace_id"]
isOneToOne: false
      referencedRelation: "jobs"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "artifacts_project_id_workspace_id_fkey"
      columns: ["project_id","workspace_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "artifacts_storyboard_version_id_workspace_id_fkey"
      columns: ["storyboard_version_id","workspace_id"]
isOneToOne: false
      referencedRelation: "storyboard_versions"
      referencedColumns: ["id","workspace_id"]
    }
                  ]
                },"audit_events": {
                  Row: {
                    "action": string,"actor_id": string | null,"created_at": string,"id": number,"metadata": NonNullable<Json>,"target_id": string,"target_type": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"actor_id"?: string | null,"created_at"?: string,"id"?: never,"metadata"?: NonNullable<Json>,"target_id": string,"target_type": string,"workspace_id": string
                  }
                  Update: {
                    "action"?: string,"actor_id"?: string | null,"created_at"?: string,"id"?: never,"metadata"?: NonNullable<Json>,"target_id"?: string,"target_type"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_events_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"brand_kits": {
                  Row: {
                    "background_color": string,"closing_line": string,"created_at": string,"id": string,"logo_path": string | null,"name": string,"opening_line": string,"primary_color": string,"revision": number,"text_color": string,"updated_at": string,"website": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "background_color"?: string,"closing_line"?: string,"created_at"?: string,"id"?: string,"logo_path"?: string | null,"name": string,"opening_line"?: string,"primary_color"?: string,"revision"?: number,"text_color"?: string,"updated_at"?: string,"website"?: string,"workspace_id": string
                  }
                  Update: {
                    "background_color"?: string,"closing_line"?: string,"created_at"?: string,"id"?: string,"logo_path"?: string | null,"name"?: string,"opening_line"?: string,"primary_color"?: string,"revision"?: number,"text_color"?: string,"updated_at"?: string,"website"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "brand_kits_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"funding_submissions": {
                  Row: {
                    "company_name": string,"consented_at": string,"contact_email": string,"contact_name": string,"created_at": string,"id": string,"note": string,"project_id": string,"render_id": string,"stage": string,"status": string,"submitted_by": string | null,"website": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "company_name": string,"consented_at"?: string,"contact_email": string,"contact_name": string,"created_at"?: string,"id"?: string,"note"?: string,"project_id": string,"render_id": string,"stage": string,"status"?: string,"submitted_by"?: string | null,"website": string,"workspace_id": string
                  }
                  Update: {
                    "company_name"?: string,"consented_at"?: string,"contact_email"?: string,"contact_name"?: string,"created_at"?: string,"id"?: string,"note"?: string,"project_id"?: string,"render_id"?: string,"stage"?: string,"status"?: string,"submitted_by"?: string | null,"website"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "funding_submissions_project_id_workspace_id_fkey"
      columns: ["project_id","workspace_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "funding_submissions_render_id_workspace_id_fkey"
      columns: ["render_id","workspace_id"]
isOneToOne: false
      referencedRelation: "renders"
      referencedColumns: ["id","workspace_id"]
    }
                  ]
                },"job_events": {
                  Row: {
                    "attempt": number,"created_at": string,"data": NonNullable<Json>,"id": number,"job_id": string,"level": string,"message": string,"type": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempt"?: number,"created_at"?: string,"data"?: NonNullable<Json>,"id"?: never,"job_id": string,"level"?: string,"message": string,"type": string,"workspace_id": string
                  }
                  Update: {
                    "attempt"?: number,"created_at"?: string,"data"?: NonNullable<Json>,"id"?: never,"job_id"?: string,"level"?: string,"message"?: string,"type"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "job_events_job_id_workspace_id_fkey"
      columns: ["job_id","workspace_id"]
isOneToOne: false
      referencedRelation: "jobs"
      referencedColumns: ["id","workspace_id"]
    }
                  ]
                },"job_usage": {
                  Row: {
                    "created_at": string,"kind": Database["public"]['Enums']["job_kind"],"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"kind": Database["public"]['Enums']["job_kind"],"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"kind"?: Database["public"]['Enums']["job_kind"],"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "job_usage_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"jobs": {
                  Row: {
                    "attempt": number,"blocked_code": string | null,"cancel_requested_at": string | null,"created_at": string,"created_by": string | null,"error": Json | null,"finished_at": string | null,"heartbeat_at": string | null,"id": string,"idempotency_key": string,"kind": Database["public"]['Enums']["job_kind"],"lease_expires_at": string | null,"lease_owner": string | null,"max_attempts": number,"payload": NonNullable<Json>,"project_id": string,"result": Json | null,"scene_key": string | null,"started_at": string | null,"status": Database["public"]['Enums']["job_status"],"storyboard_version_id": string | null,"timeout_seconds": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempt"?: number,"blocked_code"?: string | null,"cancel_requested_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"error"?: Json | null,"finished_at"?: string | null,"heartbeat_at"?: string | null,"id"?: string,"idempotency_key": string,"kind": Database["public"]['Enums']["job_kind"],"lease_expires_at"?: string | null,"lease_owner"?: string | null,"max_attempts"?: number,"payload"?: NonNullable<Json>,"project_id": string,"result"?: Json | null,"scene_key"?: string | null,"started_at"?: string | null,"status"?: Database["public"]['Enums']["job_status"],"storyboard_version_id"?: string | null,"timeout_seconds"?: number,"workspace_id": string
                  }
                  Update: {
                    "attempt"?: number,"blocked_code"?: string | null,"cancel_requested_at"?: string | null,"created_at"?: string,"created_by"?: string | null,"error"?: Json | null,"finished_at"?: string | null,"heartbeat_at"?: string | null,"id"?: string,"idempotency_key"?: string,"kind"?: Database["public"]['Enums']["job_kind"],"lease_expires_at"?: string | null,"lease_owner"?: string | null,"max_attempts"?: number,"payload"?: NonNullable<Json>,"project_id"?: string,"result"?: Json | null,"scene_key"?: string | null,"started_at"?: string | null,"status"?: Database["public"]['Enums']["job_status"],"storyboard_version_id"?: string | null,"timeout_seconds"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "jobs_project_id_workspace_id_fkey"
      columns: ["project_id","workspace_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "jobs_storyboard_version_id_workspace_id_fkey"
      columns: ["storyboard_version_id","workspace_id"]
isOneToOne: false
      referencedRelation: "storyboard_versions"
      referencedColumns: ["id","workspace_id"]
    }
                  ]
                },"project_briefs": {
                  Row: {
                    "allowed_mutations": NonNullable<Json>,"application_url": string,"aspect_ratio": string,"audience": string,"authorized_origins": (string)[],"call_to_action": string,"cta_kind": string,"cta_url": string,"duration_seconds": number,"features_emphasize": (string)[],"features_exclude": (string)[],"objective": string,"primary_workflow": string,"project_id": string,"pronunciations": NonNullable<Json>,"reference_links": NonNullable<Json>,"source_brief": string,"surprise_me": boolean,"tone": string,"updated_at": string,"vision": string,"voice_id": string,"video_plan": NonNullable<Json>,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "allowed_mutations"?: NonNullable<Json>,"application_url"?: string,"aspect_ratio"?: string,"audience"?: string,"authorized_origins"?: (string)[],"call_to_action"?: string,"cta_kind"?: string,"cta_url"?: string,"duration_seconds"?: number,"features_emphasize"?: (string)[],"features_exclude"?: (string)[],"objective"?: string,"primary_workflow"?: string,"project_id": string,"pronunciations"?: NonNullable<Json>,"reference_links"?: NonNullable<Json>,"source_brief"?: string,"surprise_me"?: boolean,"tone"?: string,"updated_at"?: string,"vision"?: string,"voice_id"?: string,"video_plan"?: NonNullable<Json>,"workspace_id": string
                  }
                  Update: {
                    "allowed_mutations"?: NonNullable<Json>,"application_url"?: string,"aspect_ratio"?: string,"audience"?: string,"authorized_origins"?: (string)[],"call_to_action"?: string,"cta_kind"?: string,"cta_url"?: string,"duration_seconds"?: number,"features_emphasize"?: (string)[],"features_exclude"?: (string)[],"objective"?: string,"primary_workflow"?: string,"project_id"?: string,"pronunciations"?: NonNullable<Json>,"reference_links"?: NonNullable<Json>,"source_brief"?: string,"surprise_me"?: boolean,"tone"?: string,"updated_at"?: string,"vision"?: string,"voice_id"?: string,"video_plan"?: NonNullable<Json>,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_briefs_project_id_workspace_id_fkey"
      columns: ["project_id","workspace_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id","workspace_id"]
    }
                  ]
                },"projects": {
                  Row: {
                    "archived_at": string | null,"brand_kit_id": string | null,"created_at": string,"created_by": string | null,"id": string,"name": string,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"brand_kit_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"id"?: string,"name": string,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "archived_at"?: string | null,"brand_kit_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"id"?: string,"name"?: string,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "projects_brand_kit_id_workspace_id_fkey"
      columns: ["brand_kit_id","workspace_id"]
isOneToOne: false
      referencedRelation: "brand_kits"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "projects_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"renders": {
                  Row: {
                    "created_at": string,"id": string,"inputs_hash": string,"job_id": string,"manifest": NonNullable<Json>,"poster_artifact_id": string | null,"project_id": string,"qa": NonNullable<Json>,"script_artifact_id": string | null,"srt_artifact_id": string | null,"storyboard_artifact_id": string | null,"storyboard_version_id": string,"version": number,"video_artifact_id": string,"vtt_artifact_id": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"inputs_hash": string,"job_id": string,"manifest": NonNullable<Json>,"poster_artifact_id"?: string | null,"project_id": string,"qa": NonNullable<Json>,"script_artifact_id"?: string | null,"srt_artifact_id"?: string | null,"storyboard_artifact_id"?: string | null,"storyboard_version_id": string,"version": number,"video_artifact_id": string,"vtt_artifact_id"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"inputs_hash"?: string,"job_id"?: string,"manifest"?: NonNullable<Json>,"poster_artifact_id"?: string | null,"project_id"?: string,"qa"?: NonNullable<Json>,"script_artifact_id"?: string | null,"srt_artifact_id"?: string | null,"storyboard_artifact_id"?: string | null,"storyboard_version_id"?: string,"version"?: number,"video_artifact_id"?: string,"vtt_artifact_id"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "renders_job_id_workspace_id_fkey"
      columns: ["job_id","workspace_id"]
isOneToOne: false
      referencedRelation: "jobs"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "renders_poster_artifact_id_workspace_id_fkey"
      columns: ["poster_artifact_id","workspace_id"]
isOneToOne: false
      referencedRelation: "artifacts"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "renders_project_id_workspace_id_fkey"
      columns: ["project_id","workspace_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "renders_script_artifact_id_workspace_id_fkey"
      columns: ["script_artifact_id","workspace_id"]
isOneToOne: false
      referencedRelation: "artifacts"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "renders_srt_artifact_id_workspace_id_fkey"
      columns: ["srt_artifact_id","workspace_id"]
isOneToOne: false
      referencedRelation: "artifacts"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "renders_storyboard_artifact_id_workspace_id_fkey"
      columns: ["storyboard_artifact_id","workspace_id"]
isOneToOne: false
      referencedRelation: "artifacts"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "renders_storyboard_version_id_workspace_id_fkey"
      columns: ["storyboard_version_id","workspace_id"]
isOneToOne: false
      referencedRelation: "storyboard_versions"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "renders_video_artifact_id_workspace_id_fkey"
      columns: ["video_artifact_id","workspace_id"]
isOneToOne: false
      referencedRelation: "artifacts"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "renders_vtt_artifact_id_workspace_id_fkey"
      columns: ["vtt_artifact_id","workspace_id"]
isOneToOne: false
      referencedRelation: "artifacts"
      referencedColumns: ["id","workspace_id"]
    }
                  ]
                },"reviewers": {
                  Row: {
                    "created_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"scene_actions": {
                  Row: {
                    "action": NonNullable<Json>,"id": string,"kind": string,"position": number,"scene_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": NonNullable<Json>,"id"?: string,"kind": string,"position": number,"scene_id": string,"workspace_id": string
                  }
                  Update: {
                    "action"?: NonNullable<Json>,"id"?: string,"kind"?: string,"position"?: number,"scene_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scene_actions_scene_id_workspace_id_fkey"
      columns: ["scene_id","workspace_id"]
isOneToOne: false
      referencedRelation: "scenes"
      referencedColumns: ["id","workspace_id"]
    }
                  ]
                },"scene_framing": {
                  Row: {
                    "focus": NonNullable<Json>,"scene_run_id": string,"trim_end_ms": number | null,"trim_start_ms": number,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "focus"?: NonNullable<Json>,"scene_run_id": string,"trim_end_ms"?: number | null,"trim_start_ms"?: number,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "focus"?: NonNullable<Json>,"scene_run_id"?: string,"trim_end_ms"?: number | null,"trim_start_ms"?: number,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scene_framing_scene_run_id_workspace_id_fkey"
      columns: ["scene_run_id","workspace_id"]
isOneToOne: false
      referencedRelation: "scene_runs"
      referencedColumns: ["id","workspace_id"]
    }
                  ]
                },"scene_runs": {
                  Row: {
                    "capture_hash": string,"failure": Json | null,"failure_artifact_id": string | null,"finished_at": string,"id": string,"job_id": string,"mode": string,"outcome": string,"project_id": string,"scene_key": string,"started_at": string,"storyboard_version_id": string,"timeline": NonNullable<Json>,"video_artifact_id": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "capture_hash": string,"failure"?: Json | null,"failure_artifact_id"?: string | null,"finished_at"?: string,"id"?: string,"job_id": string,"mode": string,"outcome": string,"project_id": string,"scene_key": string,"started_at": string,"storyboard_version_id": string,"timeline"?: NonNullable<Json>,"video_artifact_id"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "capture_hash"?: string,"failure"?: Json | null,"failure_artifact_id"?: string | null,"finished_at"?: string,"id"?: string,"job_id"?: string,"mode"?: string,"outcome"?: string,"project_id"?: string,"scene_key"?: string,"started_at"?: string,"storyboard_version_id"?: string,"timeline"?: NonNullable<Json>,"video_artifact_id"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scene_runs_failure_artifact_id_workspace_id_fkey"
      columns: ["failure_artifact_id","workspace_id"]
isOneToOne: false
      referencedRelation: "artifacts"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "scene_runs_job_id_workspace_id_fkey"
      columns: ["job_id","workspace_id"]
isOneToOne: false
      referencedRelation: "jobs"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "scene_runs_project_id_workspace_id_fkey"
      columns: ["project_id","workspace_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "scene_runs_storyboard_version_id_workspace_id_fkey"
      columns: ["storyboard_version_id","workspace_id"]
isOneToOne: false
      referencedRelation: "storyboard_versions"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "scene_runs_video_artifact_id_workspace_id_fkey"
      columns: ["video_artifact_id","workspace_id"]
isOneToOne: false
      referencedRelation: "artifacts"
      referencedColumns: ["id","workspace_id"]
    }
                  ]
                },"scenes": {
                  Row: {
                    "capture_hash": string,"estimated_seconds": number,"id": string,"narration": string,"narration_hash": string,"position": number,"scene_key": string,"spec": NonNullable<Json>,"storyboard_version_id": string,"title": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "capture_hash": string,"estimated_seconds": number,"id"?: string,"narration"?: string,"narration_hash": string,"position": number,"scene_key": string,"spec": NonNullable<Json>,"storyboard_version_id": string,"title": string,"workspace_id": string
                  }
                  Update: {
                    "capture_hash"?: string,"estimated_seconds"?: number,"id"?: string,"narration"?: string,"narration_hash"?: string,"position"?: number,"scene_key"?: string,"spec"?: NonNullable<Json>,"storyboard_version_id"?: string,"title"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "scenes_storyboard_version_id_workspace_id_fkey"
      columns: ["storyboard_version_id","workspace_id"]
isOneToOne: false
      referencedRelation: "storyboard_versions"
      referencedColumns: ["id","workspace_id"]
    }
                  ]
                },"storyboard_versions": {
                  Row: {
                    "approved_at": string | null,"approved_by": string | null,"concept_id": string | null,"content_hash": string,"created_at": string,"created_by": string | null,"id": string,"origin": string,"parent_version_id": string | null,"project_id": string,"status": Database["public"]['Enums']["storyboard_status"],"title": string,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_at"?: string | null,"approved_by"?: string | null,"concept_id"?: string | null,"content_hash": string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"origin"?: string,"parent_version_id"?: string | null,"project_id": string,"status"?: Database["public"]['Enums']["storyboard_status"],"title": string,"version": number,"workspace_id": string
                  }
                  Update: {
                    "approved_at"?: string | null,"approved_by"?: string | null,"concept_id"?: string | null,"content_hash"?: string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"origin"?: string,"parent_version_id"?: string | null,"project_id"?: string,"status"?: Database["public"]['Enums']["storyboard_status"],"title"?: string,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "storyboard_versions_concept_id_workspace_id_fkey"
      columns: ["concept_id","workspace_id"]
isOneToOne: false
      referencedRelation: "video_concepts"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "storyboard_versions_parent_version_id_fkey"
      columns: ["parent_version_id"]
isOneToOne: false
      referencedRelation: "storyboard_versions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "storyboard_versions_project_id_workspace_id_fkey"
      columns: ["project_id","workspace_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id","workspace_id"]
    }
                  ]
                },"video_concepts": {
                  Row: {
                    "concept": NonNullable<Json>,"created_at": string,"id": string,"job_id": string,"model": string,"project_id": string,"provider": string,"selected_at": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "concept": NonNullable<Json>,"created_at"?: string,"id"?: string,"job_id": string,"model": string,"project_id": string,"provider": string,"selected_at"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "concept"?: NonNullable<Json>,"created_at"?: string,"id"?: string,"job_id"?: string,"model"?: string,"project_id"?: string,"provider"?: string,"selected_at"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "video_concepts_job_id_workspace_id_fkey"
      columns: ["job_id","workspace_id"]
isOneToOne: false
      referencedRelation: "jobs"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "video_concepts_project_id_workspace_id_fkey"
      columns: ["project_id","workspace_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id","workspace_id"]
    }
                  ]
                },"voiceover_segments": {
                  Row: {
                    "alignment": Json | null,"alignment_source": string | null,"artifact_id": string,"characters": number,"created_at": string,"duration_ms": number,"estimated_cost_usd": number | null,"id": string,"input_text": string,"job_id": string,"narration_hash": string,"project_id": string,"provider": string,"provider_config": NonNullable<Json>,"scene_key": string,"storyboard_version_id": string,"voice_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "alignment"?: Json | null,"alignment_source"?: string | null,"artifact_id": string,"characters": number,"created_at"?: string,"duration_ms": number,"estimated_cost_usd"?: number | null,"id"?: string,"input_text": string,"job_id": string,"narration_hash": string,"project_id": string,"provider": string,"provider_config": NonNullable<Json>,"scene_key": string,"storyboard_version_id": string,"voice_id": string,"workspace_id": string
                  }
                  Update: {
                    "alignment"?: Json | null,"alignment_source"?: string | null,"artifact_id"?: string,"characters"?: number,"created_at"?: string,"duration_ms"?: number,"estimated_cost_usd"?: number | null,"id"?: string,"input_text"?: string,"job_id"?: string,"narration_hash"?: string,"project_id"?: string,"provider"?: string,"provider_config"?: NonNullable<Json>,"scene_key"?: string,"storyboard_version_id"?: string,"voice_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "voiceover_segments_artifact_id_workspace_id_fkey"
      columns: ["artifact_id","workspace_id"]
isOneToOne: false
      referencedRelation: "artifacts"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "voiceover_segments_job_id_workspace_id_fkey"
      columns: ["job_id","workspace_id"]
isOneToOne: false
      referencedRelation: "jobs"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "voiceover_segments_project_id_workspace_id_fkey"
      columns: ["project_id","workspace_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "voiceover_segments_storyboard_version_id_workspace_id_fkey"
      columns: ["storyboard_version_id","workspace_id"]
isOneToOne: false
      referencedRelation: "storyboard_versions"
      referencedColumns: ["id","workspace_id"]
    }
                  ]
                },"workers": {
                  Row: {
                    "id": string,"kinds": (Database["public"]['Enums']["job_kind"])[],"last_seen_at": string,"unavailable": NonNullable<Json>
                  }
                  ComputedFields: never
                  Insert: {
                    "id": string,"kinds": (Database["public"]['Enums']["job_kind"])[],"last_seen_at"?: string,"unavailable"?: NonNullable<Json>
                  }
                  Update: {
                    "id"?: string,"kinds"?: (Database["public"]['Enums']["job_kind"])[],"last_seen_at"?: string,"unavailable"?: NonNullable<Json>
                  }
                  Relationships: [
                    
                  ]
                },"workflows": {
                  Row: {
                    "created_at": string,"evidence_status": Database["public"]['Enums']["evidence_status"],"finding_ids": (string)[],"id": string,"job_id": string,"name": string,"prerequisites": (string)[],"project_id": string,"steps": NonNullable<Json>,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"evidence_status"?: Database["public"]['Enums']["evidence_status"],"finding_ids"?: (string)[],"id"?: string,"job_id": string,"name": string,"prerequisites"?: (string)[],"project_id": string,"steps"?: NonNullable<Json>,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"evidence_status"?: Database["public"]['Enums']["evidence_status"],"finding_ids"?: (string)[],"id"?: string,"job_id"?: string,"name"?: string,"prerequisites"?: (string)[],"project_id"?: string,"steps"?: NonNullable<Json>,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workflows_job_id_workspace_id_fkey"
      columns: ["job_id","workspace_id"]
isOneToOne: false
      referencedRelation: "jobs"
      referencedColumns: ["id","workspace_id"]
    },{
      foreignKeyName: "workflows_project_id_workspace_id_fkey"
      columns: ["project_id","workspace_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id","workspace_id"]
    }
                  ]
                },"workspace_members": {
                  Row: {
                    "created_at": string,"role": Database["public"]['Enums']["workspace_role"],"user_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"role"?: Database["public"]['Enums']["workspace_role"],"user_id": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"role"?: Database["public"]['Enums']["workspace_role"],"user_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workspace_members_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"workspaces": {
                  Row: {
                    "created_at": string,"created_by": string,"id": string,"name": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"id"?: string,"name": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"id"?: string,"name"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "am_reviewer":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"am_team":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"approve_storyboard_version":
{ Args: { "p_version_id": string }; Returns: undefined
                           },
"cancel_job":
{ Args: { "p_job_id": string }; Returns: undefined
                           },
"claim_job":
{ Args: { "p_kinds": (Database["public"]['Enums']["job_kind"])[],"p_lease_seconds"?: number,"p_worker": string }; Returns: {
              "attempt": number,
"blocked_code": string | null,
"cancel_requested_at": string | null,
"created_at": string,
"created_by": string | null,
"error": Json | null,
"finished_at": string | null,
"heartbeat_at": string | null,
"id": string,
"idempotency_key": string,
"kind": Database["public"]['Enums']["job_kind"],
"lease_expires_at": string | null,
"lease_owner": string | null,
"max_attempts": number,
"payload": NonNullable<Json>,
"project_id": string,
"result": Json | null,
"scene_key": string | null,
"started_at": string | null,
"status": Database["public"]['Enums']["job_status"],
"storyboard_version_id": string | null,
"timeout_seconds": number,
"workspace_id": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "jobs"
        isOneToOne: false
        isSetofReturn: true
      } },
"demo_login_info":
{ Args: { "p_project_id": string }; Returns: {
              "login_url": string,"updated_at": string,"username": string
            }[]
                           },
"enqueue_job":
{ Args: { "p_idempotency_key": string,"p_kind": Database["public"]['Enums']["job_kind"],"p_payload"?: Json,"p_project_id": string,"p_scene_key"?: string,"p_storyboard_version_id"?: string }; Returns: string
                           },
"ensure_workspace":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"finish_job":
{ Args: { "p_attempt": number,"p_blocked_code"?: string,"p_error"?: Json,"p_job_id": string,"p_result"?: Json,"p_retryable"?: boolean,"p_status": Database["public"]['Enums']["job_status"],"p_worker": string }; Returns: Database["public"]['Enums']["job_status"]
                           },
"heartbeat_job":
{ Args: { "p_attempt": number,"p_job_id": string,"p_lease_seconds"?: number,"p_worker": string }; Returns: string
                           },
"invite_account":
{ Args: { "p_email": string }; Returns: undefined
                           },
"read_demo_login":
{ Args: { "p_project_id": string }; Returns: {
              "login_url": string,"password": string,"username": string
            }[]
                           },
"remove_demo_login":
{ Args: { "p_project_id": string }; Returns: undefined
                           },
"review_funding":
{ Args: { "p_status": string,"p_submission_id": string }; Returns: undefined
                           },
"save_storyboard_version":
{ Args: { "p_parent_id": string,"p_project_id": string,"p_storyboard": Json }; Returns: string
                           },
"select_concept":
{ Args: { "p_concept_id": string }; Returns: undefined
                           },
"set_demo_login":
{ Args: { "p_login_url": string,"p_password": string,"p_project_id": string,"p_username": string }; Returns: undefined
                           },
"stale_files":
{ Args: { "p_limit"?: number }; Returns: {
              "bucket": string,"path": string
            }[]
                           },
"submit_for_funding":
{ Args: { "p_company": string,"p_consent": boolean,"p_contact_email": string,"p_contact_name": string,"p_note": string,"p_render_id": string,"p_stage": string,"p_website": string }; Returns: string
                           },
"withdraw_funding":
{ Args: { "p_submission_id": string }; Returns: undefined
                           },
"worker_hello":
{ Args: { "p_kinds": (Database["public"]['Enums']["job_kind"])[],"p_unavailable": Json,"p_worker": string }; Returns: undefined
                           },
"worker_save_storyboard":
{ Args: { "p_job_id": string,"p_parent_id": string,"p_storyboard": Json,"p_worker": string }; Returns: string
                           },
"worker_status":
{ Args: Record<PropertyKey, never>; Returns: {
              "kind": Database["public"]['Enums']["job_kind"],"online": number,"unavailable_reason": string
            }[]
                           }
          }
          Enums: {
            "evidence_status": "observed"|"tested"|"inferred"|"unverified","job_kind": "explore"|"plan_concepts"|"draft_storyboard"|"regenerate_scene"|"rehearse_scene"|"capture_scene"|"process_recording"|"synthesize_voice"|"preview_voice"|"render_video","job_status": "queued"|"running"|"awaiting_approval"|"blocked"|"failed"|"canceled"|"completed","storyboard_status": "draft"|"approved"|"superseded","workspace_role": "owner"|"editor"|"viewer"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "evidence_status": ["observed", "tested", "inferred", "unverified"],"job_kind": ["explore", "plan_concepts", "draft_storyboard", "regenerate_scene", "rehearse_scene", "capture_scene", "process_recording", "synthesize_voice", "preview_voice", "render_video"],"job_status": ["queued", "running", "awaiting_approval", "blocked", "failed", "canceled", "completed"],"storyboard_status": ["draft", "approved", "superseded"],"workspace_role": ["owner", "editor", "viewer"]
          }
        }
} as const
