# Hinweise zu Drittanbieter-Werken

## Abyss (Design-Vorlage)

Das Design von StreamTV V3 („Abyss“, `app/src/main/assets/style.css`) ist optisch an das
Jellyfin-Theme **Abyss** von Om Gupta angelehnt: https://github.com/AumGupta/abyss-jellyfin
Es wurde für StreamTV neu umgesetzt; es gibt keine Abhängigkeit von Jellyfin.

```
MIT License

Copyright (c) 2026 Om Gupta

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Inter (Schrift)

Siehe `app/src/main/assets/fonts/LICENSE-Inter.txt` (SIL Open Font License 1.1).

## FFmpeg (Windows-App)

Die Windows-App (`desktop/`) enthält eine unveränderte FFmpeg-Programmdatei aus dem npm-Paket
[ffmpeg-static](https://github.com/eugeneware/ffmpeg-static) (GPL-3.0-or-later). FFmpeg wird als
eigenes Programm gestartet, um Serien und Filme abspielbar zu machen. Quelltext und Lizenz: https://ffmpeg.org
