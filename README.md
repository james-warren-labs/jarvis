# J.A.R.V.I.S. — Voice-First AI Assistant

**J.A.R.V.I.S.** (*Just A Rather Very Intelligent System*) is a full-stack, voice-first personal AI assistant built with **Next.js 16 (App Router)**, **React 19**, **Google Gemini**, **PostgreSQL + Drizzle ORM**, and browser **Web Speech APIs**.

It features a futuristic HUD interface with an animated reactive orb, real-time streamed replies, live web search, weather lookups, image analysis, persistent tasks/notes/memories, browser timers, and multi-language voice input and speech synthesis.

---

## Features

### Voice & HUD Interface
- **Interactive Mic-Reactive Orb** (`src/components/jarvis/Orb.tsx`, `src/lib/audioLevel.ts`): Visualizes `idle`, `listening` (with live Web Audio mic amplitude scaling), `thinking`, and `speaking` states plus Web Audio API sound chimes (`boot`, `start`, `stop`, `alarm`).
- **3 Listening Modes** (`src/lib/recognizer.ts`):
  - **Tap**: Tap the orb, speak one utterance, and receive a reply.
  - **Live**: Continuous back-and-forth conversation (automatically pauses listening while speaking and resumes afterward).
  - **Wake word**: Always listening for `"Hey Jarvis"` / `"Jarvis"`.
- **3 Voice Reply Modes & Dual TTS Engines** (`src/lib/speech.ts`, `src/app/api/tts/route.ts`):
  - **Auto (`When I speak`)**, **Always**, or **Muted (`off`)**.
  - Choose between **Browser (Instant)** Web Speech API or **Gemini Neural TTS** (with automatic browser fallback).
- **Voice Memo Recorder** (`src/components/jarvis/Composer.tsx`, `src/app/api/voice-memo/route.ts`): Record voice memos directly from the composer to transcribe & auto-save to Notes, or send to JARVIS.
- **20 Languages & Voice Customization** (`src/components/jarvis/SettingsPanel.tsx`): Supports 20 languages, configurable voice, speed (`0.6×–1.6×`), pitch (`0.5–1.5`), and custom form of address (default: `sir`).
- **Documents & Files on demand**: Ask for a document and JARVIS writes a real file and drops a type-labelled **Download** card in the chat.

  | Tool | Produces | Generator | Good for |
  | --- | --- | --- | --- |
  | `create_pdf` | `.pdf` | `src/lib/pdf.ts` (dependency-free PDF 1.4 writer, A4, Helvetica/Courier) | résumés, letters, reports, invoices, notes — anything printed or shared as fixed layout |
  | `create_docx` | `.docx` | `src/lib/docx.ts` (`docx`) | editable Word/GDocs letters, assignments, proposals, minutes |
  | `create_spreadsheet` | `.xlsx`, `.csv` | `src/lib/sheet.ts` (`exceljs`) | budgets, marksheets, timetables, trackers, inventories — multi-tab, styled headers, frozen row, autofilter, real numbers |
  | `create_pptx` | `.pptx` | `src/lib/slides.ts` (`pptxgenjs`) | decks: 16:9 cover, section dividers, auto-split bullets, speaker notes, slide numbers |
  | `create_text_file` | `.md` `.txt` `.csv` `.json` `.html` `.svg` `.xml` `.yml` + source code | built-in | code, configs, JSON, HTML pages, Markdown notes |
  | `create_image` | `.png` / `.jpg` / `.webp` | `src/lib/image-gemini.ts` (Gemini), `src/lib/image.ts` (Horde fallback) | pictures, art, posters, logo concepts, wallpapers — rendered on the Stable Horde queue and filled into the chat when ready, with a Download button |

  Every file arrives as base64 over the existing chat stream, so downloads work on phone and desktop with no storage backend. PDFs use the standard fonts and are Latin/WinAnsi only; the Word, Excel, PowerPoint and text writers are fully Unicode (Hindi, emoji, ₹ all fine).
- **Queued Image Renders (`create_image` → `src/app/api/image/[id]`)**: the Stable Horde is a crowd-sourced queue, so a render can take minutes. The tool returns the moment the job is queued and the chat streams an `imageJob` event; the card in the transcript shows the live queue position and elapsed time, polls `/api/image/<jobId>` every 6s, and swaps itself for the finished picture with a Download button. Job ids are stored in the message's `meta.imageJobs`, so a reload or a reopened conversation picks the render back up. If the Horde key is out of kudos the job is re-submitted anonymously rather than failing.
- **Share into JARVIS (`src/app/share/page.tsx`, PWA `share_target`)**: Install the app, then share any link or text from another app straight into JARVIS for summarising, saving or acting on.
- **Installable PWA & Optional Passcode Lock**: Includes a web app manifest, service worker (`public/sw.js`), and optional `JARVIS_PASSCODE` lock screen (`src/proxy.ts`, `src/app/api/auth/route.ts`).

### AI Capabilities & Built-in Tools (`src/lib/tools.ts`)
Powered by the server-side Google Gemini REST client (`src/lib/gemini.ts`) with automatic model fallback and up to 6 tool-calling rounds per turn:
- **Live Web Search (`search_web`)**: Uses Gemini's `googleSearch` grounding tool with an automatic DuckDuckGo/Wikipedia fallback and clickable source chips.
- **Webpage Reader (`read_url`)**: Fetches and summarizes public article/webpage URLs with SSRF protection (`src/lib/webReader.ts`).
- **Daily Briefing (`get_daily_briefing`)**: Compiles local time, weather, pending tasks, active timers, and top headlines in one call (also accessible from the header **Briefing** button).
- **Currency & Unit Converters (`convert_currency`, `convert_unit`)**: Live FX rates via Frankfurter / Open ER-API plus deterministic physical, data, and temperature conversions (`src/lib/convert.ts`).
- **Weather (`get_weather`)**: Fetches current conditions and a 3-day forecast via the free **Open-Meteo** API.
- **World Clock (`get_current_time`)** & **Safe Math Evaluator (`calculate`)**.
- **Task Manager, Notes & Long-Term Memory**: PostgreSQL-backed tasks, notes, and persistent memories.
- **Persistent Timers (`set_timer`)**: Countdown timers persisted in PostgreSQL (`timers` table via `/api/timers`) and mirrored in `localStorage`.
- **Website Launcher (`open_website`)**: Opens URLs in a new tab (with a fallback banner if pop-ups are blocked).
- **Multimodal Attachments & Camera Snapshot**: Attach images, capture live camera photos, or attach PDFs (up to 3 MB) and text/code files (up to 200 KB).
- **Conversation Search & Markdown Export**: Filter conversation history and export chats or notes as `.md` files.

---

## Tech Stack

- **Framework**: Next.js `16.4.6` (App Router, Turbopack), React `19.2.6`, TypeScript `5.9.3`
- **Styling**: Tailwind CSS v4 (`@tailwindcss/postcss`), `lucide-react`
- **Markdown Rendering**: `react-markdown`, `remark-gfm`
- **Database**: PostgreSQL (`pg`) + Drizzle ORM (`drizzle-orm`, `drizzle-kit`)
- **Documents**: dependency-free PDF writer, `docx` (Word), `exceljs` (Excel), `pptxgenjs` (PowerPoint)
- **AI**: Google Gemini REST API (`GEMINI_API_KEY` stays server-side only)
- **Weather**: Open-Meteo Geocoding & Forecast APIs

---

## Project Structure

```text
├── drizzle.config.ts              # Drizzle Kit configuration (loads .env.local / .env)
├── next.config.ts                 # Next.js configuration
├── package.json
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── chat/route.ts                  # Streaming NDJSON Gemini chat & tool loop
│   │   │   ├── conversations/route.ts         # List / clear conversations
│   │   │   ├── conversations/[id]/route.ts    # Get / delete a conversation
│   │   │   ├── health/route.ts                # PostgreSQL health check (SELECT 1)
│   │   │   ├── memories/route.ts              # List / add memories
│   │   │   ├── memories/[id]/route.ts         # Delete memory
│   │   │   ├── notes/route.ts                 # List / add notes
│   │   │   ├── notes/[id]/route.ts            # Delete note
│   │   │   ├── status/route.ts                # Gemini configuration & model status
│   │   │   ├── tasks/route.ts                 # List / add tasks
│   │   │   ├── tasks/[id]/route.ts            # Update / delete task
│   │   │   └── weather/route.ts               # Open-Meteo weather proxy
│   │   ├── globals.css            # HUD theme, orb animations, markdown styles
│   │   ├── layout.tsx             # Root layout & metadata
│   │   └── page.tsx               # Entry page rendering <Jarvis />
│   ├── components/jarvis/
│   │   ├── BootScreen.tsx         # Initial power-on / audio unlock screen
│   │   ├── ChatLog.tsx            # Message bubbles, tool pills, sources, suggestions
│   │   ├── Composer.tsx           # Text input, image attachment, mic & stop buttons
│   │   ├── History.tsx            # Conversation sidebar
│   │   ├── HudWidgets.tsx         # Live clock & weather widget
│   │   ├── Jarvis.tsx             # Main orchestrator component
│   │   ├── Orb.tsx                # Animated SVG reactive orb
│   │   ├── Panels.tsx             # Tasks, Notes, Timers, and Memory tabs
│   │   └── SettingsPanel.tsx      # Voice, language, speech rate/pitch, address settings
│   ├── db/
│   │   ├── index.ts               # Lazy-initialized pg Pool + Drizzle client
│   │   └── schema.ts              # conversations, messages, tasks, notes, memories
│   ├── hooks/
│   │   ├── useList.ts             # Generic JSON list fetcher hook
│   │   ├── useSettings.ts         # localStorage-backed user settings
│   │   └── useTimers.ts           # localStorage-backed countdown timers
│   └── lib/
│       ├── brand.ts               # Public model label shown in the header badge
│       ├── calc.ts                # Safe math expression parser/evaluator
│       ├── docx.ts                # Word (.docx) document writer
│       ├── filenames.ts           # Download filename slugs + file size formatter
│       ├── gemini.ts              # Gemini REST streaming & grounded search client
│       ├── image.ts               # text-to-image entry point + Stable Horde fallback
│       ├── image-gemini.ts        # Gemini image generation (primary provider)
│       ├── pdf.ts                 # Dependency-free PDF 1.4 document writer
│       ├── sheet.ts               # Excel (.xlsx) workbook + CSV writer
│       ├── slides.ts              # PowerPoint (.pptx) deck writer
│       ├── prompt.ts              # Dynamic system prompt builder
│       ├── recognizer.ts          # Web Speech API SpeechRecognition wrapper
│       ├── speech.ts              # SpeechSynthesis queue, chunker & Web Audio chimes
│       ├── tools.ts               # Gemini function declarations & tool executor
│       ├── types.ts               # Shared TypeScript types
│       ├── util.ts                # IDs, countdown/time formatting, image downscaling
│       └── weather.ts             # Open-Meteo geocoding & weather client
└── tsconfig.json
```

---

## Database Schema (`src/db/schema.ts`)

| Table | Purpose |
| --- | --- |
| `conversations` | Chat threads (`id` UUID, `title`, `created_at`, `updated_at`) |
| `messages` | Chat messages linked to `conversations` (`role`, `content`, `meta` JSONB, `created_at`) |
| `tasks` | To-do items (`title`, `done`, `priority`, `due`, `created_at`, `completed_at`) |
| `notes` | Saved notes (`title`, `content`, `created_at`) |
| `memories` | Persistent user facts (`fact`, `created_at`) |

---

## Environment Variables

Create a `.env.local` file for local development (see `.env.example`):

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | **Yes** | PostgreSQL connection string (e.g. `postgresql://user:pass@host:5432/db?sslmode=require`). |
| `GEMINI_API_KEY` | **Yes** | Google Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey) with the Generative Language API enabled. |
| `GEMINI_MODEL` | No | Override the primary Gemini model (defaults to `gemini-2.5-flash`). |
| `GEMINI_IMAGE_MODEL` | No | Pins the Gemini image model tried first (default: first of `gemini-3.1-flash-image`, `gemini-2.5-flash-image`, `gemini-3-pro-image` the key can use). Image models need image quota on the key; without it every render goes to the Horde queue. |
| `HORDE_API_KEY` | No | Stable Horde (stablehorde.net) key for `create_image`. Renders are queued and resolved in the chat when ready; a registered key gets priority (8 kudos per 512x512 render), and when the account is out of kudos the job is re-submitted anonymously. |
| `GEMINI_TTS_MODEL` | No | Override the Gemini TTS model used for Neural TTS mode (defaults to `gemini-2.5-flash-preview-tts`). |
| `GEMINI_API_BASE_URL` | No | Override the Gemini REST endpoint base URL (defaults to `https://generativelanguage.googleapis.com/v1beta/models`). |
| `JARVIS_PASSCODE` | No | Optional passcode to lock the JARVIS UI and `/api/*` behind an HMAC-signed session cookie. |

### Access Lock (sign in)

JARVIS has no user accounts — it is a single-user console protected by one optional shared passcode.

1. Set `JARVIS_PASSCODE` in Vercel (Project → Settings → Environment Variables, Production) or in `.env.local`, then redeploy/restart.
2. On load, `GET /api/auth` reports `{ protected: true, authenticated: false }` and the **Access Lock** screen appears asking for the passcode.
3. A correct passcode (`POST /api/auth`) sets an `httpOnly` HMAC-signed `jarvis_session` cookie for 30 days, and every `/api/*` route (except `/api/health`, `/api/auth` and `/api/status`) requires it.
4. Once unlocked, a **Lock** button appears in the header so you can sign out (`DELETE /api/auth`) and be challenged again.

Leaving `JARVIS_PASSCODE` unset keeps the app open — no lock screen and no **Lock** button.

---

## Local Development

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Configure environment variables**
   ```bash
   cp .env.example .env.local
   ```
   Fill in `GEMINI_API_KEY` and `DATABASE_URL` in `.env.local`.

3. **Push the database schema**
   Make sure PostgreSQL is running and accessible at `DATABASE_URL`, then run:
   ```bash
   npx drizzle-kit push
   ```

4. **Start the development server**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000).

### Available Scripts
- `npm run dev` — Start the Next.js development server
- `npm run build` — Build the production bundle
- `npm run start` — Start the production server
- `npm run lint` — Run ESLint
- `npm run typecheck` — Run TypeScript type checking (`tsc --noEmit`)

---

## Deploying to Vercel

### 1. Provision a Hosted PostgreSQL Database
Vercel serverless functions cannot connect to `localhost` / `127.0.0.1`. Create a managed PostgreSQL database using any provider, such as:
- **Vercel Marketplace Postgres** (Neon, Supabase, Prisma Postgres, etc.)
- Standalone **Neon** (`neon.tech`) or **Supabase** (`supabase.com`)

Copy the pooled/SSL PostgreSQL connection string (usually ending in `?sslmode=require`).

### 2. Push the Schema to Your Production Database
From your local machine (or CI), push the Drizzle schema once against your hosted database:
```bash
DATABASE_URL="postgresql://user:password@your-host/dbname?sslmode=require" npx drizzle-kit push
```

### 3. Deploy on Vercel
1. Go to [vercel.com/new](https://vercel.com/new) and import this GitHub repository (`james-warren-labs/jarvis`).
2. Keep the default **Next.js** framework preset (`npm run build`).
3. In **Environment Variables**, add:
   - `DATABASE_URL` — Your hosted PostgreSQL connection string
   - `GEMINI_API_KEY` — Your Google Gemini API key
   - *(Optional)* `GEMINI_MODEL` — e.g. `gemini-2.5-flash`
4. Click **Deploy**.

### 4. Verify the Deployment
Once deployed, check these endpoints:
- `GET /api/status` — Should return `{"geminiConfigured":true,"model":"gemini-2.5-flash","label":"jarvis-2.0-mini"}` (`model` is the raw engine id; the header badge shows `label`, defined in `src/lib/brand.ts`)
- `GET /api/health` — Should return `{"ok":true}`

### Vercel Notes & Browser Compatibility
- **Streaming Timeout**: `src/app/api/chat/route.ts` sets `export const maxDuration = 120`. Vercel's Fluid Compute supports up to `300s` on Hobby and higher on Pro plans.
- **Voice Input & Geolocation**: `SpeechRecognition` and `navigator.geolocation` require a secure HTTPS origin, which Vercel provides automatically. Voice input relies on the browser's Web Speech API and works best in **Chrome**, **Edge**, and **Safari** (Firefox does not enable `SpeechRecognition` by default; text chat still works everywhere).

---

## License

[MIT](./LICENSE) — Copyright (c) 2026 James Warren
