# Architecture

PyMaster is a TypeScript application with a local Node.js launcher. Vite builds the application, CodeMirror hosts the editor, and Pyodide executes learner Python in a dedicated Web Worker. The launcher binds to loopback on port 4175 by default.

| Area | Source | Responsibility |
| --- | --- | --- |
| Interface and workspaces | [src/ui](../src/ui) | Course navigation, lesson panels, Python reference, CodeMirror, console, settings and project workspace |
| Curriculum and languages | [src/course.ts](../src/course.ts), [src/i18n.ts](../src/i18n.ts), [content](../content) | Canonical course records and shared IDs, English presentation overlays, language preference |
| Python | [src/runtime](../src/runtime) | Execute learner code, enforce run limits, evaluate exercises and return output or a traceback |
| Learner state | [src/progress.ts](../src/progress.ts), [src/ui/workspace.ts](../src/ui/workspace.ts) | Exercise evidence, mastery, spaced review, drafts, notes, console and resume positions |
| Setup and launch | [scripts](../scripts), [Start-PyMaster.cmd](../Start-PyMaster.cmd) | Prepare local runtime assets, serve a build and run verification |

## Content and assessment

The two languages share the same canonical executable examples, starter code, solutions, tests, expected outputs, lesson and skill IDs, and assessment rules. English overlays supply presentation fields such as mentor notes, hints, reference descriptions and worked-solution explanations. Fixed answer and choice checks use canonical values or option indices. Worked solutions are loaded when opened.

The UI distinguishes Python execution from exercise assessment. A normal run sends code and optional standard input to the worker and returns output, an exception or a timeout. An exercise check uses the canonical grading definition. The application highlights the learner line from the traceback when it can identify it and presents educational feedback in the selected language.

## Persistence and runtime

Progress and workspace state use versioned local storage. The language preference uses its own key so that changing the language keeps the learner state intact. The port, host and browser profile define which storage is available. JSON backups can carry course progress between profiles.

The first setup copies Pyodide assets and obtains the NumPy wheel identified by its lockfile. The worker loads the runtime and supported libraries from the loopback server. No service account, cloud sync, or runtime translation service is involved. The worker has bounded execution time and output for personal practice. Browser isolation and the teaching harness should not be treated as a sandbox for running untrusted code.

[Course schema](../spec/SCHEMA.md) · [Learning path](learning-path.md) · [Verification commands](../README.md#verification)
