# J.A.R.V.I.S. — Voice-First AI Assistant

**J.A.R.V.I.S.** (*Just A Rather Very Intelligent System*) is a full-stack, voice-first personal AI assistant built with **Next.js 16 (App Router)**, **React 19**, **Google Gemini**, **PostgreSQL + Drizzle ORM**, and browser **Web Speech APIs**.

It features a futuristic HUD interface with an animated reactive orb, real-time streamed replies, live web search, weather lookups, image analysis, persistent tasks/notes/memories, browser timers, and multi-language voice input and speech synthesis.

---

## Features

### Voice & HUD Interface
- **Interactive Reactive Orb** (`src/components/jarvis/Orb.tsx`): Visualizes `idle`, `listening`, `thinking`, and `speaking` states with animated rings, frequency bars, and Web Audio API sound chimes (`boot`, `start`, `stop`, `alarm`).
- **3 Listening Modes** (`src/lib/recognizer.ts`):
  - **Tap**: Tap the orb, speak one utterance, and receive a reply.
  - **Live**: Continuous back-and-forth conversation (automatically pauses listening while speaking and resumes afterward).
  - **Wake word**: Always listening for `"Hey Jarvis"` / `"Jarvis"`.
- **3 Voice Reply Modes** (`src/lib/speech.ts`):
  - **Auto (`When I speak`)**: Speaks replies only when you used voice input.
  - **Always**: Reads every reply aloud.
  - **Muted (`off`)**: Text-only responses.
- **Streaming Speech Synthesis**: A sentence chunker (`SpeechChunker`) cleans markdown, skips code blocks, and reads streamed sentences as they arrive.
- **20 Languages & Voice Customization** (`src/components/jarvis/SettingsPanel.tsx`): Supports English (US/UK/India), Hindi, Bengali, Tamil, Telugu, Marathi, Gujarati, Urdu, Spanish, French, German, Italian, Portuguese, Russian, Arabic, Japanese, Korean, and Chinese, plus configurable voice, speed (`0.6×–1.6×`), pitch (`0.5–1.5`), and custom form of address (default: `sir`).

### AI Capabilities & Built-in Tools (`src/lib/tools.ts`)
Powered by the server-side Google Gemini REST client (`src/lib/gemini.ts`) with automatic model fallback (`gemini-2.5-flash` → `gemini-flash-latest` → `gemini-2.0-flash` → `gemini-2.5-flash-lite`) and up to 6 tool-calling rounds per turn:
- **Live Web Search (`search_web`)**: Uses Gemini's `googleSearch` grounding tool and displays clickable source chips.
- **Weather (`get_weather`)**: Fetches current conditions and a 3-day forecast via the free **Open-Meteo** API (no API key required).
- **World Clock (`get_current_time`)**: Resolves date and time in any IANA timezone.
- **Safe Math Evaluator (`calculate`)**: Recursive-descent expression parser (`src/lib/calc.ts`, no `eval`) supporting `+`, `-`, `*`, `/`, `%`, `^`, parentheses, `pi`, `e`, `tau`, `sqrt`, `cbrt`, `abs`, `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `log`, `log10`, `log2`, `ln`, `exp`, `round`, `floor`, `ceil`, `min`, `max`, `pow`.
- **Task Manager (`add_task`, `list_tasks`, `complete_task`, `delete_task`)**: PostgreSQL-backed to-do list with `low`/`medium`/`high` priority and optional due date.
- **Notes (`add_note`, `list_notes`, `delete_note`)**: PostgreSQL-backed quick notes with title search.
- **Long-Term Memory (`save_memory`, `forget_memory`)**: Persistent user facts and preferences stored in PostgreSQL and automatically injected into every conversation's system prompt (`src/lib/prompt.ts`).
- **Browser Timers (`set_timer`)**: Countdown timers persisted in `localStorage` (`src/hooks/useTimers.ts`) with progress bars, alarm chime, spoken announcement, and browser notifications.
- **Website Launcher (`open_website`)**: Opens URLs in a new tab (with a fallback banner if pop-ups are blocked).
- **Image Analysis**: Attach images from the composer; they are downscaled client-side (`prepareImage` in `src/lib/util.ts`, max edge `1280px` JPEG) and sent inline to Gemini.

### Workspace Panels & History
- **Conversation History**: Persistent threads and message metadata (`tools`, `sources`, `viaVoice`) stored in PostgreSQL.
- **HUD Widgets** (`src/components/jarvis/HudWidgets.tsx`): Live clock/date and a weather card using city search or browser Geolocation (`localStorage` cached).

---

## Tech Stack

- **Framework**: Next.js `16.4.6` (App Router, Turbopack), React `19.2.6`, TypeScript `5.9.3`
- **Styling**: Tailwind CSS v4 (`@tailwindcss/postcss`), `lucide-react`
- **Markdown Rendering**: `react-markdown`, `remark-gfm`
- **Database**: PostgreSQL (`pg`) + Drizzle ORM (`drizzle-orm`, `drizzle-kit`)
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
│       ├── calc.ts                # Safe math expression parser/evaluator
│       ├── gemini.ts              # Gemini REST streaming & grounded search client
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
| `GEMINI_API_BASE_URL` | No | Override the Gemini REST endpoint base URL (defaults to `https://generativelanguage.googleapis.com/v1beta/models`). |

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
- `GET /api/status` — Should return `{"geminiConfigured":true,"model":"gemini-2.5-flash"}`
- `GET /api/health` — Should return `{"ok":true}`

### Vercel Notes & Browser Compatibility
- **Streaming Timeout**: `src/app/api/chat/route.ts` sets `export const maxDuration = 120`. Vercel's Fluid Compute supports up to `300s` on Hobby and higher on Pro plans.
- **Voice Input & Geolocation**: `SpeechRecognition` and `navigator.geolocation` require a secure HTTPS origin, which Vercel provides automatically. Voice input relies on the browser's Web Speech API and works best in **Chrome**, **Edge**, and **Safari** (Firefox does not enable `SpeechRecognition` by default; text chat still works everywhere).

---

## License

[MIT](./LICENSE) — Copyright (c) 2026 James Warren
