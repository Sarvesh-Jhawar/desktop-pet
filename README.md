# Desktop Pet

Desktop Pet is an Angular desktop companion application with an Electron shell. It provides an interactive virtual pet, reminders, timers, tasks, speech, and productivity habits.

## Features

- Animated desktop pet experience
- Dashboard for overview and status
- Task and reminder management
- Focus timer and productivity tracking
- Random motivational quotes and inspirational mini-stories
- Today's Google News headlines by topic in the dashboard, with article links and the five latest read aloud from the quick menu
- On This Day history bites on the dashboard, sourced from Wikipedia and optionally read aloud by Milly
- Pet behavior responses
- Clipboard action pill for formatting JSON, decoding and unescaping text, converting colors and units, evaluating arithmetic, and reading long text aloud
- Speech synthesis with sentence navigation and an expandable dialogue bubble
- Frameless transparent pet window, always-on-top behavior, system tray, notifications, and autostart using Electron

## Tech Stack

- Angular 21
- TypeScript
- RxJS
- Electron
- Python speech engine for local text-to-speech
- Vitest for frontend testing

## Prerequisites

Before you start, make sure you have the following installed:

- Node.js 20+ and npm
- Python 3.12 (recommended for the speech engine)
- Windows is recommended for the desktop shell and local speech engine

## Quick Start

1. Install project dependencies:

```bash
npm install
```

2. Start Electron (it starts the Angular development server automatically):

```bash
npm run electron
```

To run only the browser preview:

```bash
npm run start
```

## Production Build

Build the Angular frontend:

```bash
npm run build
```

The Electron main process loads `dist/desktop-pet/browser/index.html` when packaged. A distribution installer/build configuration still needs to be added before release packaging.

## Project Structure

```text
desktop-pet/
├── src/                     # Angular frontend app
│   ├── app/                 # App components, routes, and services
│   ├── assets/              # Images, sounds, and app data
│   ├── styles.css           # Global styles
│   └── index.html           # App entry HTML
├── electron/                # Electron main process and secure preload bridge
├── speech-engine/           # Local Python speech engine
│   ├── engine.py            # TTS processing logic
│   ├── requirements.txt     # Python dependencies
│   └── tests/               # Speech engine tests
├── public/                  # Static public assets
├── angular.json             # Angular workspace config
├── package.json             # NPM scripts and dependencies
├── tsconfig.json            # TypeScript config
├── README.md                # Project documentation
└── Desktop_Pet_Phase_1_Documentation_2026-09-20.docx
```

## Speech Engine

The project includes a local speech engine under `speech-engine/` for voice output. If the audio backend is missing, install the Python requirements:

```bash
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r speech-engine\requirements.txt
```

For Windows packaging, the project also includes a build script:

```powershell
./speech-engine/build.ps1
```

This builds the bundled speech runtime used by the desktop app.

## Development Scripts

```bash
npm run start
npm run build
npm run watch
npm test
```

## Notes

- Electron is the active desktop shell. The legacy `src-tauri/` directory remains in the repository for reference but is no longer used by the desktop start scripts.
- The Electron shell uses a restricted preload bridge for IPC; Node.js integration is disabled in Angular renderer windows.
- `npm run electron` launches the pet and starts an Angular dev server on port 4200 if one is not already available.
- News topics and today's headlines are stored locally. News searches (up to the first eight topics) are sent to Google News; browser preview may be blocked by CORS, while Electron fetches the feed through its main process.
- Copy an arithmetic expression using `+`, `-`, `*`, `/`, and parentheses, or a temperature, distance, weight, or height to preview a result. Supported conversions include °F/°C, miles/km, pounds/kg, feet or inches/cm, and combined heights such as `6 ft 2 in`. Select **Copy Result** to copy the answer. Clipboard actions are suppressed during Do Not Disturb.
- Copy text longer than 120 words to see an estimated reading time (150 words per minute). **Read Aloud** uses the selected Piper voice, or Alba if another speech engine is selected, without changing your voice setting. Voice must be unmuted.
- In Electron, copy or snip an image containing a QR code to decode it locally and copy its link, UPI ID, Wi-Fi password, or text. The pill does not display Wi-Fi passwords or OTP secrets. Images over 5 MiB encoded or 16 MiB decoded are skipped; crop larger screenshots before copying. QR detection is suppressed during Do Not Disturb.
- On Windows, copy an image (right-click **Copy image** or `Win + Shift + S`). If it has no QR code, the pill offers **Extract Text**. You can also press `Ctrl + Shift + O` (or open the radial wheel > Clipboard Stash > **Grab Image Text**) to extract its text offline with Windows OCR. The text is copied to the clipboard and a pill offers **Read Aloud**. Requires an installed Windows OCR language pack (Settings > Time & language > Language & region).

## License

This project does not currently include a license file in the repository root. If you plan to distribute or publish the app, add a license before release.
