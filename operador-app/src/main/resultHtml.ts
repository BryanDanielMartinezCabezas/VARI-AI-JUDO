const CLASE_LABEL: Record<string, string> = {
  Ippon: 'IPPON', Waza_ari: 'WAZA-ARI', 'Waza-ari': 'WAZA-ARI',
  Sin_Puntuacion: 'SIN PUNTUACIÓN', 'Sin Puntuacion': 'SIN PUNTUACIÓN',
}
const CLASE_COLOR: Record<string, string> = {
  Ippon: '#e63946', Waza_ari: '#2a9d8f', 'Waza-ari': '#2a9d8f',
  Sin_Puntuacion: '#888888', 'Sin Puntuacion': '#888888',
}

export function generateResultHtml(v: {
  clase: string; confianza: number; uke: string; maniqui_png?: string
}): string {
  const color   = CLASE_COLOR[v.clase] ?? '#888'
  const label   = CLASE_LABEL[v.clase] ?? v.clase.toUpperCase()
  const conf    = (v.confianza * 100).toFixed(1)
  const maniqui = v.maniqui_png
    ? `<div class="maniqui"><img src="${v.maniqui_png}" alt="SMPL-X"/></div>`
    : ''

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8"/>
  <title>VAR-IA-JUDO — Resultado</title>
  <style>
    *{margin:0;padding:0;box-sizing:border-box}
    body{background:#04040f;display:flex;align-items:center;justify-content:center;
      min-height:100vh;font-family:'Courier New',monospace;overflow:hidden;color:white}
    #screen-analyzing{text-align:center;animation:fadeIn .3s ease both}
    .analyzing-label{font-size:11px;letter-spacing:6px;color:#444;margin-bottom:32px}
    .bar-wrap{width:320px;height:6px;background:#111;border-radius:3px;margin:0 auto 28px;overflow:hidden}
    .bar-fill{height:100%;border-radius:3px;background:${color};width:0%;
      transition:width .05s linear;box-shadow:0 0 12px ${color}99}
    .bar-pct{font-size:28px;font-weight:700;color:#333;margin-bottom:0}
    #screen-countdown{display:none;text-align:center;animation:fadeIn .2s ease both}
    .count-num{font-size:160px;font-weight:900;line-height:1;color:${color};
      text-shadow:0 0 60px ${color}88;animation:pulse 1s ease-in-out}
    @keyframes pulse{0%{transform:scale(1.4);opacity:0}40%{transform:scale(.95);opacity:1}
      70%{transform:scale(1.05)}100%{transform:scale(1)}}
    #screen-result{display:none;text-align:center;padding:44px 68px;
      border:2px solid ${color};border-radius:20px;
      box-shadow:0 0 80px ${color}55,0 0 160px ${color}22;position:relative}
    body.flash{animation:flashBg .35s ease}
    @keyframes flashBg{0%{background:${color}44}100%{background:#04040f}}
    .sup{font-size:10px;letter-spacing:6px;color:${color}80;margin-bottom:18px}
    .veredicto{font-size:82px;font-weight:900;color:${color};line-height:1;
      animation:crashIn .45s cubic-bezier(.16,1,.3,1) both,glow 2s 1s ease-in-out infinite alternate}
    @keyframes crashIn{from{opacity:0;transform:scale(2.2) translateY(-20px)}
      to{opacity:1;transform:scale(1) translateY(0)}}
    @keyframes glow{from{text-shadow:0 0 30px ${color}66}
      to{text-shadow:0 0 90px ${color}dd,0 0 150px ${color}44}}
    .conf-num{font-size:38px;font-weight:700;margin-top:16px}
    .conf-lbl{font-size:10px;letter-spacing:4px;color:#333;margin-top:4px}
    .divider{height:1px;background:${color}33;margin:18px 0}
    .uke{font-size:15px;color:#666}
    .uke span{color:#ccc;font-weight:bold}
    .maniqui{margin-top:18px}
    .maniqui img{width:145px;border-radius:10px}
    .cerrar{margin-top:28px;padding:10px 28px;background:transparent;
      border:1px solid ${color}55;color:${color};font-family:inherit;
      font-size:12px;letter-spacing:3px;cursor:pointer;border-radius:6px;transition:all .2s}
    .cerrar:hover{background:${color}22;border-color:${color}}
    @keyframes fadeIn{from{opacity:0}to{opacity:1}}
  </style>
</head>
<body>
  <div id="screen-analyzing">
    <div class="analyzing-label">PROCESANDO ANÁLISIS</div>
    <div class="bar-wrap"><div class="bar-fill" id="bar"></div></div>
    <div class="bar-pct" id="pct">0%</div>
  </div>
  <div id="screen-countdown">
    <div class="count-num" id="count-num">3</div>
  </div>
  <div id="screen-result">
    <div class="sup">VAR · IA · JUDO</div>
    <div class="veredicto">${label}</div>
    <div class="conf-num">${conf}%</div>
    <div class="conf-lbl">CONFIANZA</div>
    <div class="divider"></div>
    <div class="uke">Uke — <span>${v.uke.toUpperCase()}</span></div>
    ${maniqui}
    <button class="cerrar" onclick="window.close()">CERRAR</button>
  </div>
<script>
  const BAR_DURATION = 1800, STEP = 30
  const bar = document.getElementById('bar'), pct = document.getElementById('pct')
  const s1 = document.getElementById('screen-analyzing')
  const s2 = document.getElementById('screen-countdown')
  const s3 = document.getElementById('screen-result')
  const cnum = document.getElementById('count-num')
  let progress = 0
  const iv = setInterval(() => {
    progress = Math.min(100, progress + (100 / (BAR_DURATION / STEP)))
    bar.style.width = progress + '%'
    pct.textContent = Math.floor(progress) + '%'
    pct.style.color = progress > 60 ? '#fff' : '#333'
    if (progress >= 100) { clearInterval(iv); setTimeout(startCountdown, 300) }
  }, STEP)
  function startCountdown() {
    s1.style.display = 'none'; s2.style.display = 'block'
    let n = 3; cnum.textContent = n
    tick()
    const cd = setInterval(() => { n--; if (n <= 0) { clearInterval(cd); setTimeout(showResult, 400) } else tick() }, 1000)
    function tick() { cnum.textContent = n; cnum.style.animation = 'none'; void cnum.offsetWidth; cnum.style.animation = 'pulse 1s ease-in-out' }
  }
  function showResult() {
    s2.style.display = 'none'; s3.style.display = 'block'
    document.body.classList.add('flash'); playVerdictSound()
  }
  function beep(ctx, freq, t, dur, vol, type) {
    const o = ctx.createOscillator(), g = ctx.createGain()
    o.connect(g); g.connect(ctx.destination); o.type = type || 'sine'
    o.frequency.setValueAtTime(freq, t)
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.01)
    g.gain.setValueAtTime(vol, t + dur - 0.02); g.gain.linearRampToValueAtTime(0, t + dur)
    o.start(t); o.stop(t + dur)
  }
  function playVerdictSound() {
    try {
      const ctx = new AudioContext(), now = ctx.currentTime, clase = '${v.clase}'
      if (clase === 'Ippon') {
        beep(ctx,80,now,.6,.9,'sawtooth'); beep(ctx,50,now+.05,.8,.7,'sine')
        beep(ctx,523,now+.3,.15,.4,'sine'); beep(ctx,659,now+.45,.15,.4,'sine')
        beep(ctx,784,now+.6,.25,.5,'sine'); beep(ctx,1046,now+.85,.5,.45,'sine')
        beep(ctx,1568,now+1.1,.3,.3,'sine')
      } else if (clase === 'Waza_ari' || clase === 'Waza-ari') {
        beep(ctx,660,now,.2,.45,'sine'); beep(ctx,880,now+.25,.3,.45,'sine'); beep(ctx,990,now+.55,.35,.35,'sine')
      } else {
        beep(ctx,440,now,.15,.25,'sine'); beep(ctx,330,now+.2,.2,.2,'sine'); beep(ctx,220,now+.45,.3,.15,'sine')
      }
    } catch(e) {}
  }
</script>
</body>
</html>`
}
