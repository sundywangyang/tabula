import { language, uiText } from '@tabula/core/locale';
import type { SplashStatus } from '@tabula/bridge';
import type { WindowAppearance } from '../providers/window/appearance';

export const splashSize = { width: 464, height: 252 };

function escapeText(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

// The artwork is part of the document so the first paint needs no network,
// image decoder for the backdrop, web font, or running animation.
function coast(dark: boolean) {
  return /* svg */ `<svg class="coast" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 464 176"
      preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id="sky" x2="0" y2="1">
        <stop stop-color="${dark ? '#111d46' : '#a7dbff'}"/>
        <stop offset=".73" stop-color="${dark ? '#5167b2' : '#e2f6ff'}"/>
        <stop offset="1" stop-color="${dark ? '#a18ac7' : '#fff2da'}"/>
      </linearGradient>
      <radialGradient id="haze">
        <stop stop-color="${dark ? '#ffa9bf' : '#ffdcad'}" stop-opacity=".95"/>
        <stop offset="1" stop-color="${dark ? '#fa95ce' : '#fff6de'}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="glow">
        <stop stop-color="#fff" stop-opacity="${dark ? '.46' : '.96'}"/>
        <stop offset="1" stop-color="#fff" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="water" x2=".05" y2="1">
        <stop stop-color="${dark ? '#7a86d1' : '#81d7fb'}"/>
        <stop offset="1" stop-color="${dark ? '#154196' : '#1684e9'}"/>
      </linearGradient>
      <linearGradient id="ridge" x1=".08" y1=".3" x2=".87" y2="1">
        <stop stop-color="${dark ? '#304b9c' : '#57c1fb'}"/>
        <stop offset="1" stop-color="${dark ? '#5874c6' : '#5295e4'}"/>
      </linearGradient>
      <linearGradient id="rock" x2=".96" y2=".26">
        <stop stop-color="${dark ? '#111f52' : '#195cbb'}"/>
        <stop offset="1" stop-color="${dark ? '#14377c' : '#138adf'}"/>
      </linearGradient>
      <linearGradient id="cape" x2=".87" y2=".6">
        <stop stop-color="${dark ? '#283988' : '#3674d9'}"/>
        <stop offset="1" stop-color="${dark ? '#091939' : '#112f83'}"/>
      </linearGradient>
    </defs>
    <path fill="url(#sky)" d="M0 0h464v135H0z"/>
    <ellipse fill="url(#haze)" cx="363" cy="133" rx="200" ry="94"/>
    <circle fill="url(#glow)" cx="360" cy="65" r="59"/>
    ${dark ? `<g fill="#fff">
      <circle cx="30" cy="21" r=".8"/><circle cx="129" cy="15" r=".7"/><circle cx="235" cy="36" r="1"/>
      <circle cx="279" cy="16" r=".8"/><circle cx="315" cy="32" r="1.2"/><circle cx="290" cy="75" r=".8"/>
      <circle cx="393" cy="27" r=".7"/><circle cx="424" cy="56" r="1.1"/><circle cx="450" cy="19" r=".9"/>
      <path d="m255 57 1 3 3 1-3 1-1 3-1-3-3-1 3-1zM402 40l.7 2.3 2.3.7-2.3.7-.7 2.3-.7-2.3-2.3-.7 2.3-.7z"/>
    </g>` : `<path fill="#fff" opacity=".52" d="M262 69q18-4 27-3 16-11 34 0l16 3zm119-29q7-3 19-3 9-6 21-2l23 5z"/>`}
    <circle fill="${dark ? '#f1f5ff' : '#fffdf3'}" cx="360" cy="65" r="21"/>
    <path fill="${dark ? '#7476b2' : '#97c8e9'}" d="M0 102Q67 99 127 120C165 129 212 94 237 102S272 117 295 114Q332 108 357 121L464 101V136H0Z"/>
    <path fill="url(#ridge)" d="M0 88C54 105 85 130 147 121S208 111 267 126Q315 136 363 131H0Z"/>
    <path fill="url(#water)" d="M0 130h464v46H0z"/>
    <path fill="url(#haze)" d="M222 130h212v33H222z" opacity=".66"/>
    <path fill="#fff" opacity=".65" d="M328 131h56l-30 1zm16 3h27l-13 1.2zm-4 4h32l-15 1zm8 4h14l-11 1zm-18 2h17l-12 1zm8 5h22l-16 1z"/>
    <path fill="url(#ridge)" d="M464 76C438 83 433 96 413 103S390 120 369 123L344 130H464Z"/>
    <path fill="url(#rock)" d="M0 118C33 122 74 143 101 137S163 123 205 137Q250 150 306 149Q243 155 195 151L0 165Z"/>
    <path fill="url(#cape)" d="M464 100C442 110 440 120 418 125S400 138 374 142Q421 143 464 140ZM0 129C52 153 81 145 114 153Q168 167 215 167L176 176H0Z"/>
    <path fill="${dark ? '#061430' : '#092867'}" d="M464 129C426 132 435 148 395 151S365 166 309 170L262 176H464ZM0 151Q39 167 105 176H0Z"/>
  </svg>`;
}

export function splashScreen(appearance: WindowAppearance, icon: string, version: string, status: SplashStatus) {
  const dark = appearance.theme === 'dark';
  const value = status.progress;
  return /* html */ `<!doctype html>
<html lang="${language()}">
  <head>
    <meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
    <title>Tabula</title>
    <style>
      :root {
        color-scheme: ${appearance.theme};
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI Variable", "Segoe UI", "Microsoft YaHei UI", sans-serif;
        color: ${appearance.foreground};
        --accent: ${appearance.accent};
        --secondary: ${appearance.secondary};
      }
      body {
        margin: 0;
        height: 100vh;
        overflow: hidden;
        user-select: none;
        border-radius: 18px;
      }
      body::after {
        content: "";
        position: absolute;
        inset: 0;
        border-radius: inherit;
        box-shadow: inset 0 0 0 1px ${dark ? '#ffffff2b' : '#15234e25'};
        pointer-events: none;
      }
      header {
        position: relative;
        height: 176px;
        overflow: hidden;
        border-radius: 18px 18px 0 0;
        color: ${dark ? '#ffffff' : '#11294a'};
      }
      .coast { position: absolute; width: 100%; height: 100%; }
      .brand { position: absolute; inset: 29px auto auto 24px; display: flex; align-items: center; gap: 12px; }
      img { width: 76px; height: 76px; }
      h1 { margin: 0; font-weight: 650; font-size: 31px; line-height: 36px; letter-spacing: -1px; }
      #version { font-size: 12px; line-height: 20px; color: ${dark ? '#e2eaff' : '#385578'}; }
      main {
        background: ${appearance.background};
        border-radius: 0 0 18px 18px;
        height: calc(100% - 176px);
        box-sizing: border-box;
        padding: 16px 28px 0;
      }
      .status { display: flex; align-items: baseline; gap: 16px; font-size: 13px; line-height: 20px; }
      #msg { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; }
      #percent { color: var(--secondary); font-variant-numeric: tabular-nums; }
      #track {
        margin-top: 11px;
        height: 5px;
        border-radius: 5px;
        overflow: hidden;
        background: ${appearance.separator};
      }
      #fill {
        height: 100%;
        border-radius: inherit;
        background: var(--accent);
        /* Keep white or very dark custom accents visible against the track. */
        background: oklch(from var(--accent) ${dark ? 'max(l, .67)' : 'min(l, .6)'} c h);
        transition: width 160ms ease-out;
      }
      #track:not([aria-valuenow]) #fill { width: 32%; animation: sweep 1.35s ease-in-out infinite alternate; }
      @keyframes sweep { to { transform: translateX(212%); } }
      @media (prefers-reduced-motion: reduce) {
        #track #fill, #track:not([aria-valuenow]) #fill { animation: none; transition: none; }
      }
    </style>
  </head>
  <body>
    <header>
      ${coast(dark)}
      <div class="brand">
        <img src="${icon}" alt="">
        <div><h1>Tabula</h1><span id="version">${uiText('版本')} ${escapeText(version)}</span></div>
      </div>
    </header>
    <main>
      <div class="status">
        <span id="msg" role="status">${escapeText(status.message)}</span>
        <span id="percent" aria-hidden="true">${value == null ? '' : value + '%'}</span>
      </div>
      <div id="track" role="progressbar" aria-label="${uiText('启动进度')}"${value == null ? '' : ' aria-valuenow="' + value + '"'}>
        <div id="fill"${value == null ? '' : ' style="width:' + value + '%"'}></div>
      </div>
    </main>
  </body>
</html>`;
}
