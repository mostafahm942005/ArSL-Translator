# ArSL Translator

**Arabic fingerspelling for Deaf and hearing people.** A Deaf visitor can fingerspell a name to a camera. A hearing clerk can read the Arabic text, then type or dictate the name to show the spelling back with an animated hand. The prototype covers individual alphabet signs and two letter groups. It does not translate continuous signed conversations.

![The animated hand spells the Arabic name Sara in the text and voice view](docs/application.png)

## Quick start on Windows

1. Install **64-bit Python 3.11** and enable PATH. Use an up-to-date Chrome or Edge browser.
2. Download the [AASL RGB alphabet dataset](https://www.kaggle.com/datasets/muhammadalbrham/rgb-arabic-alphabets-sign-language-dataset) separately. Keep the ZIP intact or locate its extracted `images_after` folder.
3. Extract the source ZIP to a writable folder. Double-click **START_HERE.cmd**. The launcher checks `%USERPROFILE%\Downloads\archive (1).zip` or prompts for your actual dataset path. First setup needs internet to install libraries and fetch the models. Training runs locally and caches extracted hand features.
4. Keep the console open. The app opens at <http://127.0.0.1:8765> on that computer. Type **سارة** and press Enter. Try the playback controls before enabling the camera or microphone.
5. Stop with Ctrl+C. Next time, use the same launcher to reuse the trained model.

For individual stages, run `01_SETUP.cmd`, `02_TRAIN.cmd` or `03_START.cmd`. If the port is busy, use `.\.venv\Scripts\python.exe server.py --port 8766` in PowerShell. If the models are missing, run setup again with an internet connection.

## Three ways to use the app

- **Camera to text.** Hold one sign steady for 500 ms. The camera adds a letter only when its score reaches 0.85. To repeat a letter, remove the hand for at least 300 ms before signing again. Delete removes the last displayed character.
- **Text to hand.** Type Arabic and press Enter. Replay at 0.5x, 1x or 1.5x speed. The hand follows the spelling while the original text stays visible.
- **Voice to hand.** Dictate a short phrase. After a brief pause, an accepted transcript starts playback if the letters are supported. Edit uncertain text and press Enter to play the correction.

Playback folds Alef variants and skips vowel marks. The letter group لا uses one sign when it stands alone. The article ال is grouped only where configured in `settings.json`. Unsupported letters require review. In the review tab, compare candidate poses and save a selection. The blind review mode hides letter labels.

## How it works

| Component | Files | Implementation |
| --- | --- | --- |
| Vision | `train.py`, `vision.py`, `labels.py` | MediaPipe estimates 21 landmarks. A weighted 7-nearest-neighbor classifier compares 123 features per hand. |
| Speech | `web/mic.js`, `web/worklet.js`, `server.py` | AudioWorklet captures audio. The local faster-whisper base model uses voice activity detection and transcript checks. |
| Spelling | `web/core.js`, `settings.json` | Unicode segmentation and explicit rules for letters and groups. |
| Interface and animation | `web/index.html`, `web/app.js`, `web/app.css`, `web/hand.js` | JavaScript projects the articulated 3D hand onto Canvas 2D. Python serves the interface and local JSON endpoints. |

The application processes live frames and audio on the same computer. The local server listens only on loopback. Training features, model files and saved pose choices stay on the device. The app can run offline after setup and training.

## Evaluation

In our AASL run, MediaPipe produced usable landmarks on 7,375 of 7,856 photos. We grouped near-duplicates before splitting the data into 5,896 reference photos and 1,479 held-out images. Participant identities were unavailable, so the same signer could appear in both sets.

| Result at a 0.85 cutoff | Test photos |
| --- | ---: |
| Correct | 1,237 |
| Withheld | 228 |
| Incorrect | 14 |

The classifier identified **83.64%** of all test photos correctly. It returned a letter for **84.58%** of the photos, and **98.88%** of those returned letters were correct. These numbers describe still images after successful hand detection. We have not measured live name accuracy or speech error rates. Noise and longer utterances caused transcription errors in informal trials.

[Per-class results](results/per_class.csv) · [Cutoff comparison](results/thresholds.csv)

Retraining creates a new `report.json` in the folder selected by `artifacts/current.txt`. If you have verified participant IDs, use `.\.venv\Scripts\python.exe train.py "dataset_path" --participants people.csv` with `path,participant` columns for a participant-aware split.

## Developer checks

Run these commands from the project root after setup. Node.js is needed only for the JavaScript test.

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
node tests/core.test.js
```

To plan a user study, create a fresh worksheet, record anonymized first attempts and score it.

```powershell
.\.venv\Scripts\python.exe evaluate.py create trials.csv
.\.venv\Scripts\python.exe evaluate.py score trials.csv
```

Keep the original rows and columns. Record observed outputs before edits. Use `done` for completed trials including rejected attempts, `edited` for corrected ones and blank status for pending trials. Keep participant worksheets private.

## Team

| Contributor | Responsibility |
| --- | --- |
| Ahmed Mohamed Bahgat Hassan | Web interface and hand animation |
| Moaz Abdalrahman Mohamed Abdalrahman | Speech recognition |
| Rawan Elshazly Mohamed Shahhat | Arabic text processing |
| Mostafa Hamada Mostafa Hassan | Computer vision and evaluation |

Digital Egypt Pioneers Initiative · Microsoft Machine Learning Engineer · December 2026

## Data and model credits

- [AASL paper by Al-Barham et al.](https://arxiv.org/abs/2301.11932) and [photo dataset](https://www.kaggle.com/datasets/muhammadalbrham/rgb-arabic-alphabets-sign-language-dataset)
- [MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker)
- [faster-whisper](https://github.com/SYSTRAN/faster-whisper) and [multilingual base weights](https://huggingface.co/Systran/faster-whisper-base)

The source package excludes the raw photos, third-party model weights, training caches and local trial worksheets. Check the original providers’ terms before redistributing any external assets.
