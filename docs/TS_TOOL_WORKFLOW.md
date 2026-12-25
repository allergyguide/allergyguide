# TypeScript Architecture

For complex tools (like the OIT Calculator) and interactive components, we use **TypeScript** and **esbuild**. This allows us to develop robust applications that are bundled, versioned, and injected into the static site.

## Directory Structure

```text
.
├── _ts/                       # Source TypeScript
│   ├── tools_versioning.json  # Configuration: Maps tool names to versions
│   ├── simple_script.ts       # Standalone script example
│   └── oit_calculator/        # Complex Project 
│       ├── main.ts            # Entry point 
│       └── logic.ts           # Internal logic
│
├── static/
│   └── js/                    # Output (built files)
│       ├── simple_script.1.0.0-a1b2c3d.js
│       ├── oit_calculator.0.8.0-a1213b2c.js
│       ├── tools_versioning.json # Generated map for Zola/Components
│       └── chunks/            # Shared code (e.g. libraries)
│
└── ...
```

## How to Add a New Tool

### 1. Create Source Code

**Option A: Simple Script**
Create a single file: `_ts/my_script.ts`.

**Option B: Complex Tool**
Create a folder `_ts/my_tool/` and ensure it has a `main.ts` file as the entry point.

### 2. Register the Tool

Open `_ts/tools_versioning.json` and add your tool with a version number. The key must match your filename or folder name.

```json
{
  "oit_calculator": "0.8.0",
  "my_script": "1.0.0",
  "my_new_tool": "0.1.0"
}
```

### 3. Integrate with Zola

In your component or HTML template, dynamically load the hashed filename:

```html
{%/* set tools = load_data(path="/js/tools_versioning.json") */%}
{%/* set tool_info = tools.oit_calculator */%}

... html stuff ...

<script type="module" src="/js/{{/* tool_info.file */}}"></script>
```

### 4. Build and test locally

Run `npm run serve`. This will:

1. Detect the new entry in `_ts/tools_versioning.json`.
2. Compile the TS to `static/js/my_new_tool.{version}-{hash}.js`.
3. Update `static/js/tools_versioning.json` with the final hashed filename.
4. Start the Zola server using `netlify dev`.

Note:

- **Locally:** You may accumulate multiple versions of the JS files in `static/js/` as you work; don't commit the generated files in `static/js/`
- **Netlify:** The site is built from a fresh clone, so `static/js/` starts 'empty' and is populated only with the artifacts for the current commit.

### 5. If the tool needs login

Use the same key used in tools_versioning.json everywhere, e.g. `my_new_tool`.

In this repo:

- [ ] **Backend:** add an edge function in `netlify/edge-functions/` that checks the session and `tools.my_new_tool` in the user's config, and declare its route in `netlify.toml`. See "Building New Auth-Gated Tools" in [AUTH.md](AUTH.md).
- [ ] **Private files, if any:** fetch them in `scripts/build-fetch-secure-assets.mts`. See "Generating secure content for tools" in [DEVELOPMENT.md](DEVELOPMENT.md).
- [ ] **Account page:** add the tool to `TOOLS` in `_ts/account/main.ts` and bump `account` in `tools_versioning.json`. Without this the tool still works, but isn't listed under "Your tools".
- [ ] **New users:** add it to `defaultConfig` in `_internal-tools/users.ts` if everyone invited from now on should get it.

In the private repo:

- [ ] **Lint:** add the tool and its config fields to `KNOWN_TOOLS` in `_tools/config-lint/index.mts`, plus its folder to `SYNCED_FOLDERS` (or single files to `SYNCED_FILES`) if it has private files.
- [ ] **Existing users:** add `my_new_tool` under `tools` in the config of each user who should have it

Gated pages (`/members/<page>/`) need none of this. See "Gated pages" in [DEVELOPMENT.md](DEVELOPMENT.md).

## Technical Details

- **Bundler:** `esbuild`
- **Hashing:** Output filenames include a commit hash (e.g., `tool.1.0.0-a1b2c3d.js`) for cache busting.
- **Code Splitting:** Shared libraries (like `decimal.js`) are automatically extracted into `static/js/chunks/` to prevent code duplication between tools.
- **Linting & Formatting:** This project uses [Biome](https://biomejs.dev/) for fast linting and formatting.
  - Run `npm run lint` to check for issues.
  - Run `npm run lint:fix` to automatically apply fixes.
- **Testing:** Run `npm test` to execute Vitest unit tests located inside `_ts/`.
