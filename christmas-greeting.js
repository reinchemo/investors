/* STARLINK seasonal greeting — shared across authenticated workspaces. */
(() => {
  'use strict';
  if (window.__starlinkChristmasMounted) return;
  window.__starlinkChristmasMounted = true;
  const styles = `
#starlink-christmas-greeting{flex:1;min-width:0;position:relative;isolation:isolate;z-index:20;width:100%;min-height:116px;box-sizing:border-box;overflow:hidden;padding:31px clamp(18px,4vw,48px) 17px;color:#f4f8ff;background:radial-gradient(ellipse at 50% 0%,rgba(42,139,190,.19),transparent 62%),linear-gradient(112deg,#080e1d 0%,#101b31 52%,#091426 100%);border-bottom:1px solid rgba(73,190,235,.32);font-family:inherit}
#starlink-christmas-greeting *{box-sizing:border-box}
.starlink-shell-topbar.scg-header-active{display:flex!important;align-items:stretch!important;justify-content:flex-start!important;gap:10px!important;min-height:0!important;margin-bottom:16px!important}
.starlink-shell-topbar.scg-header-active .shell-title{display:none!important}
.starlink-shell-topbar.scg-header-active #starlink-christmas-greeting{width:100%;max-width:none;min-height:108px}
@media(max-width:600px){.starlink-shell-topbar.scg-header-active{gap:6px!important}.starlink-shell-topbar.scg-header-active #starlink-christmas-greeting{min-height:100px;padding-left:46px;padding-right:46px}}
#starlink-christmas-greeting .scg-lights{position:absolute;left:0;right:0;top:0;width:100%;height:39px;pointer-events:none}
#starlink-christmas-greeting .scg-wire{fill:none;stroke:rgba(190,216,238,.55);stroke-width:2}
#starlink-christmas-greeting .scg-bulb{filter:drop-shadow(0 0 6px currentColor);animation:scgGlow 1.6s ease-in-out infinite alternate}
#starlink-christmas-greeting .scg-bulb:nth-of-type(2n){animation-delay:.45s}
#starlink-christmas-greeting .scg-content{position:relative;z-index:2;display:flex;align-items:center;justify-content:center;min-height:65px;text-align:center}
#starlink-christmas-greeting .scg-title{margin:0;color:#f4f8ff;font-size:clamp(21px,2.5vw,30px);font-weight:800;text-shadow:0 0 18px rgba(81,190,255,.25)}
#starlink-christmas-greeting .scg-name{margin:5px 0 0;color:#b8d9f2;font-size:clamp(13px,1.5vw,17px)}
#starlink-christmas-greeting .scg-tag{display:inline-flex;margin-top:7px;padding:4px 10px;border:1px solid rgba(109,191,235,.26);border-radius:999px;background:rgba(67,143,196,.10);font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:#c9eaff}
#starlink-christmas-greeting .scg-decor{position:absolute;z-index:1;top:38px;font-size:clamp(25px,4vw,42px);animation:scgFloat 3.8s ease-in-out infinite}
#starlink-christmas-greeting .scg-left{left:clamp(12px,5vw,65px)}
#starlink-christmas-greeting .scg-right{right:clamp(12px,5vw,65px);animation-delay:1.1s}
#starlink-christmas-greeting .scg-snow{position:absolute;inset:0;pointer-events:none;background-image:radial-gradient(2px 2px at 10% 55%,#e7f7ff 50%,transparent 60%),radial-gradient(2px 2px at 82% 70%,#8bcfff 50%,transparent 60%);animation:scgSnow 8s linear infinite}
#starlink-christmas-intro{position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;overflow:hidden;pointer-events:none;background:radial-gradient(ellipse at center,rgba(18,43,75,.92),rgba(5,11,23,.96) 72%);animation:scgIntroFade 4.6s ease forwards}
#starlink-christmas-intro .scg-intro-copy{position:relative;z-index:4;padding:24px;text-align:center;color:#f7fbff;text-shadow:0 0 25px rgba(88,193,255,.45);animation:scgIntroText 4.4s ease both}
#starlink-christmas-intro .scg-intro-kicker{font-size:clamp(10px,1.5vw,14px);letter-spacing:5px;color:#a9d9fa;text-transform:uppercase}
#starlink-christmas-intro .scg-intro-title{margin:12px 0 8px;font-size:clamp(36px,8vw,76px);font-weight:850;letter-spacing:-2px;line-height:1.02}
#starlink-christmas-intro .scg-intro-name{font-size:clamp(15px,2.5vw,22px);color:#d1e9fb}
#starlink-christmas-intro .scg-balloon{position:absolute;bottom:-130px;width:38px;height:49px;border-radius:52% 52% 48% 48%;background:radial-gradient(circle at 32% 25%,rgba(255,255,255,.85),transparent 19%),linear-gradient(135deg,#dceeff,#5c9fce 48%,#254b83);box-shadow:inset -6px -7px 12px rgba(0,0,0,.22),0 0 22px rgba(86,180,255,.24);animation:scgBalloonRise var(--dur) linear var(--delay) infinite}
#starlink-christmas-intro .scg-balloon:before{content:"";position:absolute;left:50%;bottom:-7px;transform:translateX(-50%);border-left:5px solid transparent;border-right:5px solid transparent;border-top:8px solid #5c91bd}
#starlink-christmas-intro .scg-balloon:after{content:"";position:absolute;left:50%;top:56px;height:48px;border-left:1px solid rgba(210,235,255,.65);transform:rotate(5deg);transform-origin:top}
#starlink-christmas-intro .scg-balloon:nth-of-type(2n){background:radial-gradient(circle at 32% 25%,rgba(255,255,255,.85),transparent 19%),linear-gradient(135deg,#e6f5ff,#83b9d9 48%,#416a9a)}
#starlink-christmas-intro .scg-spark{position:absolute;width:4px;height:4px;border-radius:50%;background:#eaf8ff;box-shadow:0 0 12px 3px rgba(104,196,255,.8);animation:scgSparkle 2.4s ease-in-out infinite}
@keyframes scgGlow{from{opacity:.48}to{opacity:1}}
@keyframes scgFloat{0%,100%{transform:translateY(0) rotate(-4deg)}50%{transform:translateY(-9px) rotate(4deg)}}
@keyframes scgSnow{from{background-position:0 -20px,0 -50px}to{background-position:0 110px,0 140px}}
@keyframes scgBalloonRise{0%{transform:translate3d(0,0,0) rotate(-8deg)}50%{transform:translate3d(22px,-58vh,0) rotate(8deg)}100%{transform:translate3d(-16px,-125vh,0) rotate(-5deg)}}
@keyframes scgSparkle{0%,100%{opacity:.15;transform:scale(.5)}50%{opacity:1;transform:scale(1.7)}}
@keyframes scgIntroText{0%{opacity:0;transform:translateY(18px) scale(.96)}18%,75%{opacity:1;transform:translateY(0) scale(1)}100%{opacity:0;transform:translateY(-10px) scale(1.02)}}
@keyframes scgIntroFade{0%,78%{opacity:1}100%{opacity:0;visibility:hidden}}
@media(max-width:600px){#starlink-christmas-greeting{min-height:108px;padding:32px 58px 14px}#starlink-christmas-greeting .scg-decor{top:44px!important}#starlink-christmas-greeting .scg-left{left:7px!important}#starlink-christmas-greeting .scg-right{right:7px!important}#starlink-christmas-greeting .scg-tag{font-size:8px;letter-spacing:1px}}
@media(prefers-reduced-motion:reduce){#starlink-christmas-greeting *,#starlink-christmas-intro *{animation:none!important}#starlink-christmas-intro{display:none!important}}
`;
  const style = document.createElement('style');
  style.id = 'starlink-christmas-styles';
  style.textContent = styles;
  document.head.appendChild(style);
  function getClient() {
    try {
      if (typeof supabaseClient !== 'undefined' && supabaseClient && supabaseClient.auth) return supabaseClient;
      if (typeof supabase !== 'undefined' && supabase && supabase.auth) return supabase;
      if (window.supabaseClient && window.supabaseClient.auth) return window.supabaseClient;
    } catch (_) {}
    return null;
  }
  function displayName(user) {
    const meta = user && user.user_metadata || {};
    const app = user && user.app_metadata || {};
    const records = [];
    try {
      if (typeof staffRecord !== 'undefined' && staffRecord) records.push(staffRecord);
      if (typeof investorRecord !== 'undefined' && investorRecord) records.push(investorRecord);
      if (typeof currentUser !== 'undefined' && currentUser) records.push(currentUser);
      if (typeof currentEmployee !== 'undefined' && currentEmployee) records.push(currentEmployee);
      if (typeof currentInvestor !== 'undefined' && currentInvestor) records.push(currentInvestor);
    } catch (_) {}
    const recordName = records.map(r => r.full_name || r.fullName || r.name || r.display_name ||
      [r.first_name, r.last_name].filter(Boolean).join(' ')).find(Boolean);
    const raw = meta.full_name || meta.fullName || meta.name || meta.display_name ||
      [meta.first_name, meta.last_name].filter(Boolean).join(' ') ||
      app.full_name || recordName || (user && user.email ? user.email.split('@')[0] : 'there');
    return String(raw).replace(/[._-]+/g, ' ').trim().replace(/\b\w/g, c => c.toUpperCase());
  }
  function showIntro(name) {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (document.getElementById('starlink-christmas-intro')) return;
    const intro = document.createElement('div');
    intro.id = 'starlink-christmas-intro';
    intro.setAttribute('aria-hidden', 'true');
    const balloons = [
      [5, 8, 7.5, 0], [16, 12, 8.2, 1.1], [29, 7, 7.8, 2.4],
      [43, 10, 8.8, .6], [58, 6, 7.4, 1.8], [72, 11, 8.5, 2.9],
      [85, 8, 7.9, .9], [95, 13, 8.6, 2.1]
    ];
    const balloonMarkup = balloons.map(([left, delay, duration, offset]) =>
      '<span class="scg-balloon" style="left:' + left + '%;--delay:' + delay + 's;--dur:' + duration + 's;animation-delay:-' + offset + 's"></span>'
    ).join('');
    const sparkMarkup = Array.from({length:18}, (_, i) =>
      '<i class="scg-spark" style="left:' + ((i * 37 + 11) % 97) + '%;top:' + ((i * 23 + 9) % 88) + '%;animation-delay:' + ((i % 7) * .31) + 's"></i>'
    ).join('');
    intro.innerHTML = balloonMarkup + sparkMarkup +
      '<div class="scg-intro-copy"><div class="scg-intro-kicker">STARLINK ULTRANET wishes you</div>' +
      '<h1 class="scg-intro-title">Merry Christmas ✨</h1>' +
      '<div class="scg-intro-name">May your season be filled with joy, ' + name.replace(/[&<>"]/g, '') + ' 🎁</div></div>';
    document.body.appendChild(intro);
    window.setTimeout(() => intro.remove(), 5000);
  }
  function mount(name) {
    if (document.getElementById('starlink-christmas-greeting')) return;
    const banner = document.createElement('section');
    banner.id = 'starlink-christmas-greeting';
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', 'Christmas greeting from STARLINK ULTRANET');
    banner.innerHTML =
      '<div class="scg-snow" aria-hidden="true"></div>' +
      '<svg class="scg-lights" viewBox="0 0 1200 48" preserveAspectRatio="none" aria-hidden="true">' +
      '<path class="scg-wire" d="M0 2 Q150 42 300 8 T600 8 T900 8 T1200 2"/>' +
      '<g stroke="#c9dfc9" stroke-width="2" fill="none"><path d="M105 18v7 M255 18v7 M405 17v7 M555 16v7 M705 16v7 M855 17v7 M1005 18v7 M1155 18v7"/></g>' +
      '<g><circle class="scg-bulb" cx="105" cy="30" r="7" fill="#65c9ff" color="#65c9ff"/>' +
      '<circle class="scg-bulb" cx="255" cy="30" r="7" fill="#d7e9f7" color="#d7e9f7"/>' +
      '<circle class="scg-bulb" cx="405" cy="29" r="7" fill="#8c9ff0" color="#8c9ff0"/>' +
      '<circle class="scg-bulb" cx="555" cy="28" r="7" fill="#ff5260" color="#ff5260"/>' +
      '<circle class="scg-bulb" cx="705" cy="28" r="7" fill="#ffd45c" color="#ffd45c"/>' +
      '<circle class="scg-bulb" cx="855" cy="29" r="7" fill="#4ee17b" color="#4ee17b"/>' +
      '<circle class="scg-bulb" cx="1005" cy="30" r="7" fill="#ff5260" color="#ff5260"/>' +
      '<circle class="scg-bulb" cx="1155" cy="30" r="7" fill="#ffd45c" color="#ffd45c"/></g></svg>' +
      '<span class="scg-decor scg-left" aria-hidden="true">🎈</span>' +
      '<span class="scg-decor scg-right" aria-hidden="true">🎄</span>' +
      '<div class="scg-content"><div class="scg-copy">' +
      '<h2 class="scg-title">Merry Christmas! 🎅🏽</h2>' +
      '<p class="scg-name">Wishing you joy and peace, ' + name.replace(/[&<>"]/g, '') + ' 🎁</p>' +
      '<span class="scg-tag">✨ STARLINK ULTRANET · Season of joy ✨</span>' +
      '</div></div>';
    const workspaceHeader = document.querySelector('.starlink-shell-topbar');
    if (workspaceHeader) {
      workspaceHeader.classList.add('scg-header-active');
      workspaceHeader.appendChild(banner);
    } else {
      const pageHeading = document.querySelector('h1, h2, .page-title, .shell-title');
      if (pageHeading && pageHeading.parentElement) pageHeading.parentElement.insertBefore(banner, pageHeading.nextSibling);
      else document.body.insertBefore(banner, document.body.firstChild);
    }
    showIntro(name);
  }
  function readStoredUser() {
    try {
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key || !key.startsWith('sb-') || !key.endsWith('-auth-token')) continue;
        const value = JSON.parse(localStorage.getItem(key) || 'null');
        if (value && value.user) return value.user;
      }
    } catch (_) {}
    return null;
  }
  async function init() {
    if (window.top !== window.self) {
      try {
        if (window.parent.document.getElementById('starlink-christmas-greeting')) return;
      } catch (_) {}
    }
    const client = getClient();
    try {
      if (client) {
        const result = await client.auth.getUser();
        if (!result.error && result.data && result.data.user) {
          mount(displayName(result.data.user));
          return;
        }
      }
    } catch (_) {}
    const storedUser = readStoredUser();
    mount(storedUser ? displayName(storedUser) : 'STARLINK family');
  }
  function waitForClient() {
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (getClient() || readStoredUser()) {
        window.clearInterval(timer);
        init();
      } else if (attempts >= 12) {
        window.clearInterval(timer);
        init();
      }
    }, 250);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', waitForClient, { once: true });
  else waitForClient();
})();