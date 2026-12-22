/* STARLINK seasonal greeting — shared across authenticated workspaces. */
(() => {
  'use strict';
  if (window.__starlinkChristmasMounted) return;
  window.__starlinkChristmasMounted = true;
  const styles = \`
#starlink-christmas-greeting{position:relative;isolation:isolate;z-index:20;width:100%;min-height:112px;box-sizing:border-box;overflow:hidden;padding:30px clamp(18px,4vw,48px) 18px;color:#fff;background:radial-gradient(ellipse at 12% 0%,rgba(27,128,67,.42),transparent 48%),linear-gradient(112deg,#062b1b 0%,#073a25 48%,#052719 100%);border-bottom:1px solid rgba(91,220,128,.28);font-family:inherit}
#starlink-christmas-greeting *{box-sizing:border-box}
#starlink-christmas-greeting .scg-lights{position:absolute;left:0;right:0;top:0;width:100%;height:39px;pointer-events:none;overflow:visible}
#starlink-christmas-greeting .scg-wire{fill:none;stroke:rgba(220,245,220,.55);stroke-width:2}
#starlink-christmas-greeting .scg-bulb{filter:drop-shadow(0 0 5px currentColor);animation:scgGlow 1.8s ease-in-out infinite alternate}
#starlink-christmas-greeting .scg-bulb:nth-of-type(2n){animation-delay:.45s}
#starlink-christmas-greeting .scg-content{position:relative;z-index:2;display:flex;align-items:center;justify-content:center;gap:15px;min-height:62px;text-align:center}
#starlink-christmas-greeting .scg-copy{min-width:0}
#starlink-christmas-greeting .scg-title{margin:0;font-size:clamp(20px,2.5vw,29px);line-height:1.15;font-weight:800;letter-spacing:-.45px;text-shadow:0 2px 12px rgba(0,0,0,.25)}
#starlink-christmas-greeting .scg-name{margin:5px 0 0;color:#d6f4df;font-size:clamp(13px,1.5vw,17px);font-weight:500}
#starlink-christmas-greeting .scg-tag{display:inline-flex;align-items:center;gap:6px;margin-top:7px;padding:4px 10px;border:1px solid rgba(255,255,255,.2);border-radius:999px;background:rgba(255,255,255,.08);font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:#e5ffe9}
#starlink-christmas-greeting .scg-decor{position:absolute;z-index:1;top:35px;font-size:clamp(25px,4vw,42px);filter:drop-shadow(0 5px 8px rgba(0,0,0,.3));animation:scgFloat 3.8s ease-in-out infinite}
#starlink-christmas-greeting .scg-left{left:clamp(12px,5vw,65px)}
#starlink-christmas-greeting .scg-right{right:clamp(12px,5vw,65px);animation-delay:1.1s}
#starlink-christmas-greeting .scg-snow{position:absolute;inset:0;z-index:0;pointer-events:none;background-image:radial-gradient(2px 2px at 10% 55%,rgba(255,255,255,.8) 50%,transparent 60%),radial-gradient(2px 2px at 82% 70%,rgba(255,255,255,.7) 50%,transparent 60%),radial-gradient(1.5px 1.5px at 68% 28%,rgba(255,255,255,.8) 50%,transparent 60%);animation:scgSnow 8s linear infinite}
@keyframes scgGlow{from{opacity:.55}to{opacity:1}}
@keyframes scgFloat{0%,100%{transform:translateY(0) rotate(-4deg)}50%{transform:translateY(-9px) rotate(4deg)}}
@keyframes scgSnow{from{background-position:0 -20px,0 -50px,0 -30px}to{background-position:0 100px,0 130px,0 110px}}
@media(max-width:600px){#starlink-christmas-greeting{min-height:104px;padding:31px 58px 14px}#starlink-christmas-greeting .scg-decor{top:43px!important}#starlink-christmas-greeting .scg-left{left:8px!important}#starlink-christmas-greeting .scg-right{right:8px!important}#starlink-christmas-greeting .scg-tag{font-size:8px;letter-spacing:1px}}
@media(prefers-reduced-motion:reduce){#starlink-christmas-greeting *,#starlink-christmas-greeting *:before{animation:none!important;transition:none!important}}
\`;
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
      '<g><circle class="scg-bulb" cx="105" cy="30" r="7" fill="#ff5260" color="#ff5260"/>' +
      '<circle class="scg-bulb" cx="255" cy="30" r="7" fill="#ffd45c" color="#ffd45c"/>' +
      '<circle class="scg-bulb" cx="405" cy="29" r="7" fill="#4ee17b" color="#4ee17b"/>' +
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
    document.body.insertBefore(banner, document.body.firstChild);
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
    if (window.top !== window.self) return;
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
    if (storedUser) mount(displayName(storedUser));
  }
  function waitForClient() {
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (getClient() || readStoredUser()) {
        window.clearInterval(timer);
        init();
      } else if (attempts >= 80) {
        window.clearInterval(timer);
      }
    }, 250);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', waitForClient, { once: true });
  else waitForClient();
})();