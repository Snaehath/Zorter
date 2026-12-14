<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="96" alt="Zorter logo" />

# Zorter

**Local AI file intelligence — understand, organize and discover your files.**

Zorter reads your images and documents with AI models running on your own machine,
sorts everything else (apps, archives, media) by type, then renames files, puts them
into folders and makes them searchable by meaning. Nothing is uploaded anywhere.

</div>

![Zorter home screen](docs/screenshots/home.png)

## Features

- **Scan** a folder recursively: image / document / other counts, new vs. already indexed files, and exact duplicates (BLAKE3).
- **Analyze** every kind of file, each the way that fits it:

  | Kind | How | Result |
  | --- | --- | --- |
  | Images (PNG, JPG, WebP, BMP, GIF) | Local vision model | Description, category, style, lighting, colors, tags, clean name |
  | Documents (PDF, Word, PowerPoint, Excel, OpenDocument, RTF, text, Markdown, CSV, JSON, HTML, source code) | Text is extracted, then summarized by a local text model | Summary, category (Finance / Invoices, Work / Reports, …), document type, keywords, descriptive name |
  | Everything else (installers, archives, video, audio, fonts, …) | Sorted by file type instantly, no AI | Folders like `Installers/Windows`, `Archives`, `Videos`; original name kept |

  Pick which kinds to include before each run. Zorter shows how many files are already done and offers to analyze only the remaining ones (with a time estimate) or re-analyze everything. While the model works on one file, the next ones are already being decoded or read in the background. Stop at any time; finished results are kept.
- **Organize** your way with a reviewable plan: choose the folder structure (or no new folders at all), the naming style (or keep the original names), and what happens to files that weren't analyzed. Then apply all, review file-by-file, exclude uncertain files, or export the plan as JSON. Moves never overwrite anything, a failure part-way rolls the whole batch back, and every organization can be undone.
- **Search** by meaning ("dark cyberpunk city wallpapers") using local embeddings, with keyword fallback when the search index isn't available.
- **Storage** shows where the space on a drive or folder has gone, and what can safely go:
  - **Insights** recognize space that is rebuilt or downloaded again on demand (package manager caches, `node_modules`, Rust `target` folders, Python virtual environments, web build caches, temp files, crash dumps) and space that needs a decision (old installers and archives in Downloads, large files untouched for a year). Each insight is rated *Safe to remove*, *Review first* or *Explained*. System space such as `Windows.old`, the page file, local AI models, VM disks and browser caches is explained, with how to reclaim it, but never touched.
  - **Folders**: a size map and a list of the biggest folders you can click into, with what can be freed in each.
  - **Breakdown** of the space by file type and by how long ago files changed.
  - **Duplicates**: byte-identical copies of your own files (hard links don't count).

  Scanning is read-only and takes seconds to a couple of minutes for a whole drive. Cleaning only ever moves items to the Recycle Bin, with Undo. Windows, program folders, your profile folders and system files are refused outright.
- **Settings**: status of the models, index, storage and operation history. Switch models here: the vision model (MiniCPM-V 4.6 by default, Ministral 3 as backup) and the document model (Ministral 3 by default, Qwen 3.5 or Granite 4.2 as alternatives).

| AI analysis | Organization plan | Semantic search |
| --- | --- | --- |
| ![Analyze](docs/screenshots/analyze.png) | ![Organize](docs/screenshots/organize.png) | ![Search](docs/screenshots/search.png) |

## Requirements

- Windows 10 or 11 (64-bit). WebView2 is preinstalled on Windows 11; the installer fetches it on Windows 10 if needed.
- [Ollama](https://ollama.com) running locally, with these models:

  ```bash
  ollama pull minicpm-v4.6            # images (default vision model)
  ollama pull ministral-3:3b          # documents (default), and backup vision model
  ollama pull embeddinggemma-2:270m   # embeddings: powers semantic search
  ```

  You only need the models for the kinds of files you analyze. A GPU with 4 GB of VRAM is enough:
  images are downscaled to 768 px, only the first ~6,000 characters of a document are read, and
  each run processes one kind at a time so the GPU never swaps models back and forth.

## Install

Download an installer from the [Releases](../../releases) page (or [build one](#build-the-installers)):

| File | Use it when |
| --- | --- |
| `Zorter_<version>_x64-setup.exe` | Recommended. Installs for your account only, no admin prompt. |
| `Zorter_<version>_x64_en-US.msi` | Installing machine-wide or deploying with Group Policy / Intune. |

Open **Zorter** from the Start menu. The usual flow is **Scan → Analyze → Organize**. To free up disk space, open **Storage** and pick a drive.

## Organize options

Open **Customize** on the Organize screen. The preview updates as you change options, and your choices are remembered.

| Option | Choices |
| --- | --- |
| **Folders** | *Category / Subcategory* (`Nature/Forest/`), *Category only* (`Nature/`), *Category / Style* (`Nature/Minimalist/`), *Keep current folders* (rename only, no new folders), *One folder* (everything into the chosen folder) |
| **File names** | `snake_case`, `kebab-case`, `Title_Case`, *Detailed*, *AI suggested*, or *Keep original names* (sort only) |
| **Files not analyzed yet** | Move to `Needs-Review/` for manual sorting, or leave them where they are |

Some useful combinations:

- **Rename only:** *Keep current folders* with any naming style.
- **Sort only:** any folder layout with *Keep original names*.
- **Hands off unanalyzed files:** *Leave where they are*. Only files with an AI description change.

## How it works

```text
┌──────────────────────────── Zorter (one Tauri app) ────────────────────────────┐
│                                                                                │
│   React UI (WebView2)          Tauri IPC            Rust core                  │
│   Home · Scan · Analyze   ──── commands ────►   scan / analyze / organize      │
│   Organize · Search       ◄──── events ─────    search / undo / storage        │
│   Storage · Settings                                  │                        │
│                                                       ├─► Filesystem: walk,    │
│                                                       │   BLAKE3, thumbnails,  │
│                                                       │   journaled moves      │
│                                                       ├─► Ollama HTTP API      │
│                                                       │   (vision + embeddings)│
│                                                       └─► JSON storage         │
└────────────────────────────────────────────────────────────────────────────────┘
```

- **Tauri** is the desktop shell: native window, the Rust backend, and the installers. The UI runs in the system WebView2, so the app is a few MB instead of bundling a browser.
- **React** renders the UI inside that window and talks to Rust through typed commands (`src/lib/api.ts` ↔ `src-tauri/src/commands/`). Long jobs stream progress back as events.
- **Ollama** does the AI work over its local HTTP API (`http://127.0.0.1:11434`).

### Data on disk

Everything lives in `%APPDATA%\zorter`:

| Path | Contents |
| --- | --- |
| `config/settings.json` | Models, naming convention, folder layout, Ollama endpoint |
| `index/files.json` | Indexed files with BLAKE3 hashes |
| `index/analysis.json` | AI descriptions and attributes |
| `index/embeddings/*.json` | Search vectors (500 per shard) |
| `history/operations.jsonl` | Append-only journal of every move, used by Undo |
| `cache/thumbnails/` | Small JPEG previews |

Settings has no screen; edit `settings.json` while Zorter is closed to change models or the endpoint.

## Development

Prerequisites: [Rust](https://rustup.rs) 1.90+, Node.js 20.19+ (or 22.12+), and the
[Tauri prerequisites for Windows](https://v2.tauri.app/start/prerequisites/) (MSVC build tools, WebView2).

```bash
npm install
npx tauri dev                                    # run with hot reload
cargo test --manifest-path src-tauri/Cargo.toml  # Rust tests
npx tsc -b && npm run lint                       # type-check and lint the UI
```

### UI components and charts

The UI uses [shadcn/ui](https://ui.shadcn.com) (Radix primitives, `radix-nova` style) and
[Recharts](https://recharts.org) through shadcn's chart wrapper. Add a component with:

```bash
npx shadcn@latest add <component>
```

Then check the new file in `src/components/ui/`:

- Imports must use `@/lib/utils`. The CLI sometimes writes `"cn"` instead, and installs an unrelated `cn` package.
- Don't keep `next-themes`: the app is always dark (`class="dark"` on `<html>`).
- shadcn's `accent` colour (a hover background) isn't mapped; in Zorter `accent` is the brand cyan, so use `raised` for hover backgrounds.

Theme tokens are bridged to the shadcn names in `src/index.css`. The custom variants the
components need (`data-open:`, `data-active:` …) live in `src/shadcn.css`.

### Build the installers

```bash
npx tauri build
```

Output in `src-tauri/target/release/bundle/`:

- `nsis/Zorter_<version>_x64-setup.exe`
- `msi/Zorter_<version>_x64_en-US.msi`

The Tauri CLI downloads NSIS and WiX automatically on first build.

### Releasing a new version

1. Bump `version` in `package.json` and `src-tauri/Cargo.toml` (`tauri.conf.json` reads it from `package.json`).
2. Run `npx tauri build`, tag the commit (`git tag v<version>`) and attach both installers to a GitHub release.

Zorter follows [Semantic Versioning](https://semver.org/). It stays at `0.x` until the on-disk index format is stable and it has been used on real libraries; `1.0.0` marks that commitment.

To change the app icon, edit `src-tauri/icons/app-icon.svg` and run `npx tauri icon src-tauri/icons/app-icon.svg`.

### Project layout

```text
src/                     React UI
  screens/               Home, Scan, Analyze, Organize, Search, Storage, Settings
  components/            Shared UI: kit.tsx (panels, buttons, Tip, EmptyState), FlowSteps, FolderMap, SpaceCharts
  components/ui/         shadcn/ui components (generated, then owned and edited here)
  lib/                   API bindings, types, app state, formatting
src-tauri/
  src/commands/          Tauri commands, one module per screen
  src/ai/                Ollama client, vision analysis, embeddings, prompts
  src/filesystem/        Scanning, hashing, thumbnails, journaled file operations
  src/organization/      Naming rules, folder planning, duplicates
  src/search/            Vector ranking and keyword fallback
  src/space/             Storage scan, cleanup insights, protected paths, duplicates
  src/storage/           JSON repository with atomic writes and recovery
  tauri.conf.json        Window, security policy and installer settings
```
