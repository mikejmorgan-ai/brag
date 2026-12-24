# Media worker

Generates narration, checks how it fits each recording, and renders the finished 1920 × 1080 video. It polls the queue and exposes no port.

## How a video is made

1. **Inputs.** The approved script, the newest recording that matches each scene, its trim and focus areas, and narration that matches the current words and voice. Anything missing blocks the job and names the scenes. Files are loaded by ID, limited to the job's own project, and checked against their checksum.
2. **Timing** (`src/render/timing.ts`). Trim, then up to 1.2x speed, then a still hold on the result (up to 3.5 s) and the opening screen (up to 1.5 s). If the words and footage still don't fit, the job blocks and says by how much and what to do. Footage is never slowed down. When it outlasts the words, they start up to 1.2 s later so viewers see before they're told.
3. **Picture** (`src/render/canvas.ts`). Canvas frames piped to FFmpeg. Zooms come only from focus areas the founder set. Captions sit in a band under the recording, so they can't cover it.
4. **Check** (`src/render/qa.ts`). The finished file is decoded from start to end and tested. A failed check fails the job.

Everything in steps 2 and 3 sits behind the `Renderer` interface in `src/render/renderer.ts`.

## Environment

| Name | Needed | Purpose |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | Yes | Queue, database and private storage |
| `ELEVENLABS_API_KEY` | For narration | Without it, voice jobs finish as blocked. Silent videos still work |
| `BRAG_TTS_MODEL` | With the key | The voice model. There is no default |
| `BRAG_TTS_USD_PER_1000_CHARACTERS` | No | Your plan's price. Without it, cost is shown as not known |
| `NODE_ENV` | `production` when deployed | Refuses the fixture voice |

## Resources

Two CPU cores, 2 GB of memory and 2 GB of temporary disk per worker. On two shared cores, 36 to 41 seconds of video took about 1.5 times its length, including checks and uploads. It runs one job at a time. Temporary files are deleted when a job ends, fails or is canceled.

| Limit | Value |
|---|---|
| Scenes together | 180 seconds |
| One recording | 10 minutes, 500 MB |
| Finished file | 480 MB |
| One render | 30 minutes |

## Docker

```bash
docker build -f workers/media/Dockerfile -t brag-media .
docker run --rm --env-file <your file> --read-only --tmpfs /tmp:size=2g --cap-drop ALL brag-media
```

Runs as the unprivileged `node` user.

## Licenses

- **FFmpeg**: Debian's build is GPL because it includes x264. It runs as a separate program. If you distribute the image, the GPL's source terms apply to it. H.264 may need a patent license for commercial use.
- **Hanken Grotesk**, the video font: SIL Open Font License 1.1, in `assets/fonts/OFL.txt`. Chosen because its open letter shapes stay clear in captions and small labels, and because it doesn't look like Brag's own interface in a customer's video. Latin and extended Latin are bundled; the image adds Noto for other scripts, except Chinese, Japanese and Korean.
- **Skia** through `@napi-rs/canvas`: BSD and MIT.

## Development

`test/make-samples.ts` renders a silent video and one with the fixture voice through the local queue. The fixture voice is FFmpeg's robotic `flite`, exists only in `test/`, and is stamped on every frame.
