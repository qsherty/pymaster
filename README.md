# PyMaster

**From understanding Python to writing it independently.**

PyMaster is a local-first Python learning app for turning introductory knowledge into independent coding practice. Its **30 lessons across 11 levels** include **240 graded exercises, 60 review variants, 135 reference entries**, eight mini-projects, and a choice of three final projects.

[Українською](README.uk.md) · [Learning path](docs/learning-path.md) · [Architecture](docs/architecture.md)

[**Download PyMaster for Windows**](https://github.com/qsherty/pymaster/releases/download/v1.0.1/PyMaster-Windows-x64.zip)

Download the portable Windows x64 ZIP, extract it, and double-click `Start-PyMaster.cmd`. No additional software installation is required. PyMaster opens in your default browser and works offline.

![English PyMaster home with the course path and a clean demonstration profile](docs/screenshots/en/01-home.png)

## Why I built PyMaster

After finishing the Kaggle Python course, I could read existing code and follow the fundamentals. Faced with a blank editor, I still struggled to recall syntax, choose the right functions, and decide how to break a problem down. I designed PyMaster to give myself a structured way to practice making those decisions.

Each lesson takes me from reading and tracing examples to recalling syntax, debugging, and writing code. My goal is to build, debug, and explain a useful Python application of roughly 100 lines on my own. PyMaster is a personal project built with AI assistance, and that programming goal is still the reason for using it.

## Learning in PyMaster

- **Practice with real Python.** Pyodide runs code in a dedicated Web Worker. Run code to inspect its output, or check a submission against the exercise cases. The console displays the original Python exception and traceback with separate learning feedback.
- **Work in a full editor.** CodeMirror provides Python syntax highlighting, rainbow indentation guides, nested bracket colors, enhanced comments, a fullscreen workspace, and saved drafts.
- **Build recall over time.** Progressive hints, worked solutions, a searchable reference, and spaced review help turn familiar syntax into independent decisions.
- **Write a program of your own.** Use the playground to experiment with Python and NumPy, then choose a final project and test it against the project rubric.

The eleven levels cover first steps, functions, logical decisions, collections and indexing, structured data, loops and algorithms, text, dictionaries, libraries, program design, and independent development. [See the lesson sequence and projects.](docs/learning-path.md)

### Language support

The interface and curriculum are available in Ukrainian and English. Use **UA / EN** in the header or settings to switch immediately. Lessons, mastery and review records, code, notes, and console results share the same local profile. New profiles use Ukrainian for Ukrainian browser locales and English for all other locales. Earlier profiles start in Ukrainian until a language is selected. Both languages work offline after setup. Canonical Python examples keep their original literals and output.

### Application preview

| Lesson explanation | Python workspace |
| --- | --- |
| [![English lesson explanation](docs/screenshots/en/02-lesson.png)](docs/screenshots/en/02-lesson.png) | [![Syntax-highlighted Python exercise](docs/screenshots/en/03-exercise.png)](docs/screenshots/en/03-exercise.png) |
| **Automated assessment** | **Original traceback and mentor feedback** |
| [![Passing Python exercise](docs/screenshots/en/04-assessment.png)](docs/screenshots/en/04-assessment.png) | [![Python exception with English explanation](docs/screenshots/en/05-exception.png)](docs/screenshots/en/05-exception.png) |

[See English reference search.](docs/screenshots/en/06-reference.png) All screenshots use demonstration profiles.

## Getting started on Windows

To build from source, install Node.js 22.12 or newer and use a browser with WebAssembly support. In PowerShell:

```powershell
git clone https://github.com/qsherty/pymaster.git
cd pymaster
npm.cmd ci
npm.cmd run prepare:offline
npm.cmd run build
.\Start-PyMaster.cmd
```

The dependency and runtime preparation steps need internet access. The runtime setup copies Pyodide and verifies the downloaded NumPy wheel against the Pyodide lockfile. Once built, the Windows launcher serves the app at [127.0.0.1:4175](http://127.0.0.1:4175/) without an internet connection. Keep the terminal open while learning. Use the same address and browser profile so that your saved progress is available. The settings panel lets you export and restore a JSON backup.

## Technology and architecture

The application uses TypeScript, Vite, CodeMirror 6, Pyodide, Web Workers, browser local storage, and a small Node.js server. Python is the language learners write and run inside the app.

```mermaid
flowchart LR
    Course["Canonical course + English presentation"] --> UI["TypeScript interface"]
    UI <--> Editor["CodeMirror 6"]
    UI <--> Worker["Python Web Worker / Pyodide"]
    Worker --> Evaluator["Python exercise evaluator"]
    UI <--> Progress["Versioned browser storage"]
```

[Read the architecture documentation.](docs/architecture.md)

## Verification

```powershell
npm.cmd run build
npm.cmd test
npm.cmd run validate:course
npm.cmd run validate:localization
npm.cmd run test:browser
node scripts/upgrade-browser-qa.mjs
npm.cmd run test:localization
```

The curriculum validator runs canonical examples and solutions in Python. Localization checks cover translated fields and canonical IDs. Browser checks use disposable profiles to exercise persistence, switching languages, grading, tracebacks, reference search, and offline operation. Browser tests require an installed Chromium browser and can use the `PYMASTER_CHROME` environment variable to select its executable.

## Development and scope

The app is designed for one learner at a time. Progress is browser-local, and the app has no account or cloud sync. The Web Worker runs educational code under time and output limits. Use it for code you trust.

[Kaggle’s Python course](https://www.kaggle.com/learn/python) inspired the project. PyMaster is independent and has no affiliation with Kaggle. See the [third-party notices](docs/third-party-notices.md) for libraries and attribution.
