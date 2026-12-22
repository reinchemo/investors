/* STARLINK seasonal greeting — shared across authenticated workspaces. */
(() => {
  'use strict';
  if (window.__starlinkChristmasMounted) return;
  window.__starlinkChristmasMounted = true;
  const styles = `
#starlink-christmas-greeting{flex:1;min-width:0;position:relative;isolation:isolate;z-index:20;width:100%;min-height:116px;box-sizing:border-box;overflow:hidden;padding:31px clamp(18px,4vw,48px) 17px;color:#f4f8ff;background:radial-gradient(ellipse at 50% 0%,rgba(42,139,190,.19),transparent 62%),linear-gradient(112deg,#080e1d 0%,#101b31 52%,#091426 100%);border-bottom:1px solid rgba(73,190,235,.32);font-family:inherit}
#starlink-christmas-greeting *{box-sizing:border-box}
.main>#starlink-christmas-greeting{display:block;width:auto;max-width:none;min-height:164px;margin:16px 34px 20px;padding:42px 28px 20px;border:1px solid rgba(90,190,240,.38);border-radius:22px;box-shadow:0 16px 46px rgba(0,0,0,.24),inset 0 0 34px rgba(76,164,230,.09)}
.main>#starlink-christmas-greeting .scg-content{min-height:96px}
.main>#starlink-christmas-greeting .scg-title{font-size:clamp(28px,3vw,42px)}
.main>#starlink-christmas-greeting .scg-name{font-size:clamp(14px,1.5vw,19px)}
.layout>#starlink-christmas-greeting{display:block;width:100%;max-width:none;min-height:150px;margin:0 0 20px;padding:40px 24px 18px;border:1px solid rgba(90,190,240,.38);border-radius:20px;box-shadow:0 14px 36px rgba(0,0,0,.22),inset 0 0 30px rgba(76,164,230,.08)}
.layout>#starlink-christmas-greeting .scg-content{min-height:88px}
.layout>#starlink-christmas-greeting .scg-title{font-size:clamp(25px,3vw,38px)}
.layout>#starlink-christmas-greeting .scg-name{font-size:clamp(13px,1.5vw,18px)}
@media(max-width:800px){.main>#starlink-christmas-greeting{margin:12px 17px 16px;padding:39px 18px 17px;min-height:150px}}
@media(max-width:600px){.main>#starlink-christmas-greeting{margin:10px 12px 14px;padding:38px 12px 14px;min-height:138px;border-radius:16px}.main>#starlink-christmas-greeting .scg-content{min-height:78px}.main>#starlink-christmas-greeting .scg-title{font-size:clamp(22px,6vw,30px)}.main>#starlink-christmas-greeting .scg-name{font-size:12px}.main>#starlink-christmas-greeting .scg-tag{font-size:8px;letter-spacing:.8px}.layout>#starlink-christmas-greeting{padding:36px 10px 13px;min-height:136px;margin-bottom:14px;border-radius:15px}.layout>#starlink-christmas-greeting .scg-content{min-height:76px}.layout>#starlink-christmas-greeting .scg-title{font-size:clamp(21px,6vw,29px)}.layout>#starlink-christmas-greeting .scg-name{font-size:11px}.layout>#starlink-christmas-greeting .scg-tag{font-size:8px;letter-spacing:.6px}}

.starlink-shell-topbar.scg-header-active{display:flex!important;flex-wrap:wrap!important;align-items:stretch!important;justify-content:flex-start!important;gap:10px!important;min-height:0!important;margin-bottom:16px!important;width:100%!important;max-width:none!important}
.starlink-shell-topbar.scg-header-active .shell-title{display:none!important}
.starlink-shell-topbar.scg-header-active #starlink-christmas-greeting{display:block!important;flex:0 0 100%!important;width:100%!important;max-width:100%!important;min-height:150px!important;order:2!important}
.starlink-shell-topbar.scg-header-active>div:first-child{order:1!important}
.starlink-shell-topbar.scg-header-active #starlink-christmas-greeting .scg-content{min-height:105px!important}
.starlink-shell-topbar.scg-header-active #starlink-christmas-greeting .scg-title{font-size:clamp(26px,3vw,40px)!important}
.starlink-shell-topbar.scg-header-active #starlink-christmas-greeting .scg-name{font-size:clamp(15px,1.7vw,20px)!important}
@media(max-width:600px){.starlink-shell-topbar.scg-header-active{gap:6px!important}.starlink-shell-topbar.scg-header-active #starlink-christmas-greeting{min-height:132px!important;padding:34px 16px 14px!important}.starlink-shell-topbar.scg-header-active #starlink-christmas-greeting .scg-content{min-height:84px!important}}
#starlink-christmas-greeting .scg-lights{position:absolute;left:0;right:0;top:0;width:100%;height:39px;pointer-events:none}
#starlink-christmas-greeting .scg-wire{fill:none;stroke:rgba(190,216,238,.55);stroke-width:2}
#starlink-christmas-greeting .scg-bulb{filter:drop-shadow(0 0 6px currentColor);animation:scgGlow 1.6s ease-in-out infinite alternate}
#starlink-christmas-greeting .scg-bulb:nth-of-type(2n){animation-delay:.45s}
#starlink-christmas-greeting .scg-content{position:relative;z-index:2;display:flex;align-items:center;justify-content:center;min-height:65px;text-align:center}
#starlink-christmas-greeting .scg-title{margin:0;color:#f4f8ff;font-size:clamp(21px,2.5vw,30px);font-weight:800;text-shadow:0 0 18px rgba(81,190,255,.25)}
#starlink-christmas-greeting .scg-carol-lyrics{position:relative;z-index:3;margin:7px auto 0;max-width:100%;color:#e1f4ff;font-size:clamp(10px,1.1vw,13px);font-weight:700;letter-spacing:.25px;text-shadow:0 0 12px rgba(99,193,255,.48);white-space:normal;line-height:1.5}
@media(max-width:600px){#starlink-christmas-greeting .scg-carol-lyrics{font-size:9px;line-height:1.4;margin-top:5px}}
#starlink-christmas-greeting .scg-name{margin:5px 0 0;color:#b8d9f2;font-size:clamp(13px,1.5vw,17px)}
#starlink-christmas-greeting .scg-tag{display:inline-flex;margin-top:7px;padding:4px 10px;border:1px solid rgba(109,191,235,.26);border-radius:999px;background:rgba(67,143,196,.10);font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:#c9eaff}
#starlink-christmas-greeting .scg-decor{position:absolute;z-index:1;top:38px;font-size:clamp(25px,4vw,42px);animation:scgFloat 3.8s ease-in-out infinite}
#starlink-christmas-greeting .scg-left{left:clamp(12px,5vw,65px)}
#starlink-christmas-greeting .scg-right{right:clamp(12px,5vw,65px);animation-delay:1.1s}
#starlink-christmas-greeting .scg-festive-layer{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:1}
#starlink-christmas-greeting .scg-festive-balloon{position:absolute;bottom:-62px;width:clamp(17px,2vw,29px);height:clamp(23px,2.7vw,39px);border-radius:52% 52% 48% 48%;background:radial-gradient(circle at 32% 24%,rgba(255,255,255,.95),transparent 18%),linear-gradient(135deg,#e7f7ff,#65c9ff 50%,#315c9d);box-shadow:inset -4px -5px 9px rgba(0,0,0,.25),0 0 15px rgba(89,191,255,.35);animation:scgBannerBalloon var(--dur) ease-in-out var(--delay) infinite}
#starlink-christmas-greeting .scg-festive-balloon:before{content:"";position:absolute;left:50%;bottom:-5px;transform:translateX(-50%);border-left:4px solid transparent;border-right:4px solid transparent;border-top:6px solid #6aa5d0}
#starlink-christmas-greeting .scg-festive-balloon:after{content:"";position:absolute;left:50%;top:100%;height:24px;border-left:1px solid rgba(215,239,255,.55)}
#starlink-christmas-greeting .scg-festive-balloon:nth-child(3n){background:radial-gradient(circle at 32% 24%,#fff,transparent 18%),linear-gradient(135deg,#f3f8ff,#a6b7f4 52%,#596ca8)}
#starlink-christmas-greeting .scg-festive-balloon:nth-child(4n){background:radial-gradient(circle at 32% 24%,#fff,transparent 18%),linear-gradient(135deg,#e8fbff,#77d9e8 52%,#377c9b)}
#starlink-christmas-greeting .scg-festive-balloon:nth-child(5n){background:radial-gradient(circle at 32% 24%,#fff,transparent 18%),linear-gradient(135deg,#fff0f4,#e59eb9 52%,#945a83)}
#starlink-christmas-greeting .scg-festive-star{position:absolute;color:#e9f8ff;font-size:clamp(10px,1.5vw,19px);text-shadow:0 0 10px #78cfff,0 0 22px #78cfff;animation:scgStarDance var(--dur) ease-in-out var(--delay) infinite}
#starlink-christmas-greeting .scg-festive-tree{position:absolute;font-size:clamp(16px,2vw,25px);filter:drop-shadow(0 0 8px rgba(105,199,255,.55));animation:scgTreeDance 3s ease-in-out infinite}
#starlink-christmas-greeting .scg-bubble{position:absolute;border:1px solid rgba(190,232,255,.7);border-radius:50%;background:radial-gradient(circle at 32% 28%,rgba(255,255,255,.75),rgba(120,198,255,.08) 35%,rgba(120,198,255,.02) 70%);box-shadow:inset 0 0 8px rgba(160,220,255,.2),0 0 10px rgba(120,198,255,.22);animation:scgBubbleRise var(--dur) linear var(--delay) infinite}
#starlink-christmas-greeting .scg-sound-toggle{position:relative;z-index:5;margin-top:6px;padding:5px 10px;border:1px solid rgba(126,203,244,.4);border-radius:20px;background:rgba(13,34,61,.78);color:#dff4ff;font:600 10px inherit;cursor:pointer}
@keyframes scgBannerBalloon{0%{transform:translate3d(0,0,0) rotate(-9deg)}50%{transform:translate3d(17px,-52px,0) rotate(8deg)}100%{transform:translate3d(-12px,-125px,0) rotate(-7deg)}}
@keyframes scgStarDance{0%,100%{opacity:.25;transform:translateY(5px) rotate(0) scale(.7)}50%{opacity:1;transform:translateY(-13px) rotate(35deg) scale(1.25)}}
@keyframes scgTreeDance{0%,100%{transform:translateY(0) rotate(-5deg)}50%{transform:translateY(-7px) rotate(5deg)}}
@keyframes scgBubbleRise{0%{transform:translateY(40px) translateX(0);opacity:0}15%{opacity:.9}100%{transform:translateY(-150px) translateX(20px);opacity:0}}
@media(max-width:600px){#starlink-christmas-greeting .scg-festive-tree{font-size:15px}#starlink-christmas-greeting .scg-sound-toggle{font-size:9px}}
@media(prefers-reduced-motion:reduce){#starlink-christmas-greeting .scg-festive-balloon,#starlink-christmas-greeting .scg-festive-star,#starlink-christmas-greeting .scg-festive-tree,#starlink-christmas-greeting .scg-bubble{animation:none!important}}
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

/* Site-wide festive layer, kept light and non-interactive. */
#scg-global-festive-layer{position:fixed;inset:0;z-index:40;pointer-events:none;overflow:hidden;isolation:isolate}
#scg-global-festive-layer .scg-global-snowflake{position:absolute;top:-24px;left:var(--x);width:var(--size);height:var(--size);border-radius:50%;background:rgba(238,248,255,.88);box-shadow:0 0 8px rgba(160,215,255,.65);opacity:var(--opacity);animation:scgGlobalFall var(--duration) linear var(--delay) infinite}
#scg-global-festive-layer .scg-global-spark{position:absolute;left:var(--x);top:var(--y);color:rgba(255,231,168,.8);font-size:var(--size);text-shadow:0 0 10px rgba(255,220,140,.55);animation:scgGlobalTwinkle var(--duration) ease-in-out var(--delay) infinite}
#scg-global-festive-layer .scg-global-corner{position:absolute;bottom:0;font-size:clamp(34px,5vw,64px);opacity:.28;filter:drop-shadow(0 0 12px rgba(100,190,255,.45));animation:scgTreeDance 4s ease-in-out infinite}
#scg-global-festive-layer .scg-global-corner.left{left:12px}#scg-global-festive-layer .scg-global-corner.right{right:12px;animation-delay:1.2s}
body.scg-christmas-page{background-image:radial-gradient(ellipse at 8% 8%,rgba(31,112,91,.10),transparent 38%),radial-gradient(ellipse at 92% 88%,rgba(166,43,58,.09),transparent 40%)}
@keyframes scgGlobalFall{to{transform:translate3d(35px,110vh,0)}}
@keyframes scgGlobalTwinkle{0%,100%{opacity:.18;transform:scale(.65)}50%{opacity:.95;transform:scale(1.3)}}
@media(prefers-reduced-motion:reduce){#scg-global-festive-layer *{animation:none!important}}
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
    const balloons = Array.from({length:26},(_,i)=>[
      (i*37+4)%98, (i%8)*.65, 6.5+(i%7)*.55, (i%9)*.42
    ]);
    const balloonMarkup = balloons.map(([left, delay, duration, offset]) =>
      '<span class="scg-balloon" style="left:' + left + '%;--delay:' + delay + 's;--dur:' + duration + 's;animation-delay:-' + offset + 's"></span>'
    ).join('');
    const sparkMarkup = Array.from({length:54}, (_, i) =>
      '<i class="scg-spark" style="left:' + ((i * 37 + 11) % 97) + '%;top:' + ((i * 23 + 9) % 88) + '%;animation-delay:' + ((i % 7) * .31) + 's"></i>'
    ).join('');
    intro.innerHTML = balloonMarkup + sparkMarkup +
      '<span style="position:absolute;left:4%;top:8%;font-size:42px;filter:drop-shadow(0 0 14px #65c9ff);animation:scgTreeDance 2.8s ease-in-out infinite">🎄</span>' +
      '<span style="position:absolute;right:4%;top:9%;font-size:42px;filter:drop-shadow(0 0 14px #65c9ff);animation:scgTreeDance 3.2s ease-in-out infinite">🎄</span>' +
      '<span style="position:absolute;left:18%;top:22%;font-size:27px;animation:scgStarDance 1.6s infinite">⭐</span>' +
      '<span style="position:absolute;right:18%;top:24%;font-size:27px;animation:scgStarDance 1.9s infinite">✦</span>' +
      '<div class="scg-intro-copy"><h1 class="scg-intro-title">STARLINK ULTRANET wishes Merry Christmas ✨</h1></div>';
    document.body.appendChild(intro);
    window.setTimeout(() => intro.remove(), 5000);
  }
  let christmasAudio = null;
  let christmasTimer = null;
  let christmasNote = 0;
  let christmasPlaying = false;
  let melodyTimeout = null;
  function startChristmasChimes(button) {
    if (christmasPlaying) return Promise.resolve(true);
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      if (button) button.textContent = 'Sound unavailable in this browser';
      return Promise.resolve(false);
    }
    try {
      christmasAudio = christmasAudio && christmasAudio.state !== 'closed' ? christmasAudio : new AudioContextClass();
    } catch (_) {
      if (button) button.textContent = 'Sound unavailable in this browser';
      return Promise.resolve(false);
    }
    // "We Wish You a Merry Christmas" — traditional public-domain carol melody.
    const melody = [
      [392.00,1],[523.25,1],[523.25,.5],[587.33,.5],[523.25,.5],[493.88,.5],[440,1.5],
      [440,1],[440,1],[587.33,1],[587.33,.5],[659.25,.5],[587.33,.5],[523.25,.5],[493.88,1],[392,1],
      [392,1],[659.25,1],[659.25,.5],[698.46,.5],[659.25,.5],[587.33,.5],[523.25,1],[440,1],
      [392,1],[392,1],[440,1],[587.33,1],[493.88,1],[523.25,2]
    ];
    let melodyPosition = 0;
    const beatMs = 360;
    const playNote = () => {
      if (!christmasAudio || christmasAudio.state !== 'running') return;
      const [frequency,beats] = melody[melodyPosition++ % melody.length];
      const now = christmasAudio.currentTime;
      const oscillator = christmasAudio.createOscillator();
      const overtone = christmasAudio.createOscillator();
      const gain = christmasAudio.createGain();
      const overtoneGain = christmasAudio.createGain();
      oscillator.type = 'triangle';
      oscillator.frequency.value = frequency;
      overtone.type = 'sine';
      overtone.frequency.value = frequency * 2;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.052, now + 0.035);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + Math.max(.12,beats*beatMs/1000*.82));
      overtoneGain.gain.setValueAtTime(0.0001, now);
      overtoneGain.gain.exponentialRampToValueAtTime(0.012, now + .045);
      overtoneGain.gain.exponentialRampToValueAtTime(0.0001, now + Math.max(.12,beats*beatMs/1000*.7));
      oscillator.connect(gain); gain.connect(christmasAudio.destination);
      overtone.connect(overtoneGain); overtoneGain.connect(christmasAudio.destination);
      oscillator.start(now); overtone.start(now);
      const duration = Math.max(.14,beats*beatMs/1000*.9);
      oscillator.stop(now+duration); overtone.stop(now+duration);
      melodyTimeout = window.setTimeout(playNote, beats*beatMs);
    };
    return christmasAudio.resume().then(() => {
      if (christmasAudio.state !== 'running') return false;
      playNote();
      christmasPlaying = true;
      if (button) {
        button.textContent = '♫ Pause Christmas chimes';
        button.setAttribute('aria-pressed','true');
      }
      return true;
    }).catch(() => false);
  }
  function stopChristmasChimes(button) {
    if (christmasTimer) window.clearInterval(christmasTimer);
    if (melodyTimeout) window.clearTimeout(melodyTimeout);
    christmasTimer = null;
    christmasPlaying = false;
    if (christmasAudio && christmasAudio.state !== 'closed') christmasAudio.suspend().catch(() => {});
    if (button) {
      button.textContent = '♫ Play Christmas chimes';
      button.setAttribute('aria-pressed','false');
    }
  }
  function toggleChristmasChimes(button) {
    if (christmasPlaying) stopChristmasChimes(button);
    else startChristmasChimes(button).then(ok => {
      if (!ok && button) button.textContent = 'Tap again to enable Christmas chimes';
    });
  }
  function attemptChristmasAutoplay(button) {
    window.setTimeout(() => {
      if (christmasPlaying) return;
      startChristmasChimes(button).then(ok => {
        if (ok) return;
        if (button) button.textContent = '♫ Tap once to start Christmas music';
        const unlock = event => {
          if (event.target && event.target.closest && event.target.closest('.scg-sound-toggle')) return;
          if (christmasPlaying) return;
          startChristmasChimes(button);
        };
        document.addEventListener('pointerdown', unlock, {once:true, capture:true});
        document.addEventListener('keydown', () => {
          if (!christmasPlaying) startChristmasChimes(button);
        }, {once:true, capture:true});
      });
    }, 650);
  }
  function mount(name) {
    if (document.getElementById('starlink-christmas-greeting')) return;
    document.body.classList.add('scg-christmas-page');
    if (!document.getElementById('scg-global-festive-layer')) {
      const atmosphere = document.createElement('div');
      atmosphere.id = 'scg-global-festive-layer';
      atmosphere.setAttribute('aria-hidden','true');
      atmosphere.innerHTML = Array.from({length:58},(_,i)=>'<i class="scg-global-snowflake" style="--x:'+((i*37+5)%100)+'%;--size:'+(2+(i%4))+'px;--opacity:'+(.35+(i%5)*.12)+';--duration:'+(9+(i%9)*1.7)+'s;--delay:-'+((i%13)*1.4)+'s"></i>').join('') +
        Array.from({length:24},(_,i)=>'<i class="scg-global-spark" style="--x:'+((i*43+8)%98)+'%;--y:'+((i*29+11)%94)+'%;--size:'+(9+(i%3)*4)+'px;--duration:'+(2+(i%5)*.6)+'s;--delay:-'+((i%8)*.4)+'s">'+(i%2?'✦':'✧')+'</i>').join('') +
        '<span class="scg-global-corner left">🎄</span><span class="scg-global-corner right">🎄</span>';
      document.body.appendChild(atmosphere);
    }
    const banner = document.createElement('section');
    banner.id = 'starlink-christmas-greeting';
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', 'Christmas greeting from STARLINK ULTRANET');
    banner.innerHTML =
      '<div class="scg-festive-layer" aria-hidden="true">' +
      Array.from({length:22},(_,i)=>'<span class="scg-festive-balloon" style="left:'+((i*47+3)%99)+'%;--dur:'+(4.5+(i%6)*.8)+'s;--delay:-'+((i%9)*.7)+'s"></span>').join('') +
      Array.from({length:30},(_,i)=>'<span class="scg-festive-star" style="left:'+((i*31+7)%98)+'%;top:'+((i*19+5)%88)+'%;--dur:'+(1.3+(i%5)*.5)+'s;--delay:-'+((i%8)*.35)+'s">'+(i%3===0?'✦':'✧')+'</span>').join('') +
      Array.from({length:14},(_,i)=>'<span class="scg-bubble" style="left:'+((i*61+9)%99)+'%;top:'+((i*23+20)%95)+'%;width:'+(7+(i%4)*5)+'px;height:'+(7+(i%4)*5)+'px;--dur:'+(3+(i%5))+'s;--delay:-'+((i%7)*.6)+'s"></span>').join('') +
      '<span class="scg-festive-tree" style="left:8%;bottom:8px">🎄</span><span class="scg-festive-tree" style="right:8%;bottom:8px;animation-delay:.8s">🎄</span>' +
      '<span class="scg-festive-tree" style="left:24%;top:8px;font-size:17px">🎁</span><span class="scg-festive-tree" style="right:24%;top:8px;font-size:17px">❄️</span>' +
      '</div><div class="scg-snow" aria-hidden="true"></div>' +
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
      '<h2 class="scg-title">STARLINK ULTRANET wishes Merry Christmas 🎄</h2>' +
      '<button type="button" class="scg-sound-toggle" aria-pressed="false">♫ Sound on / pause</button>' +
      '</div></div>';
    const workspaceHeader = document.querySelector('.starlink-shell-topbar');
    const portalTopbar = document.querySelector('.main > .topbar');
    const portalPageNav = document.querySelector('.layout > .portal-page-nav');
    if (workspaceHeader) {
      workspaceHeader.classList.add('scg-header-active');
      workspaceHeader.appendChild(banner);
    } else if (portalTopbar && portalTopbar.parentElement) {
      portalTopbar.insertAdjacentElement('afterend', banner);
    } else if (portalPageNav && portalPageNav.parentElement) {
      portalPageNav.insertAdjacentElement('afterend', banner);
    } else {
      const pageHeading = document.querySelector('h1, h2, .page-title, .shell-title');
      if (pageHeading && pageHeading.parentElement) pageHeading.parentElement.insertBefore(banner, pageHeading.nextSibling);
      else document.body.insertBefore(banner, document.body.firstChild);
    }
    // The full-screen intro duplicated the banner greeting; keep one unified welcome only.
    const soundButton = banner.querySelector('.scg-sound-toggle');
    if (soundButton) {
      soundButton.addEventListener('click', () => toggleChristmasChimes(soundButton));
      attemptChristmasAutoplay(soundButton);
    }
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
          showIntro(displayName(result.data.user));
          mount(displayName(result.data.user));
          return;
        }
      }
    } catch (_) {}
    const storedUser = readStoredUser();
    const name = storedUser ? displayName(storedUser) : 'STARLINK family';
    showIntro(name);
    mount(name);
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