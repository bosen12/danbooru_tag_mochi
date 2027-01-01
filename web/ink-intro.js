/* 墨池的開場（墨入池）：俯看一池清水，墨從池心暈開、捲動，
 *   深色：墨染滿整池，池裡浮出白色的「墨池」，墨往四周退開露出網頁；
 *   淺色：墨被水沖淡、池水回到宣紙色，凝成黑色的「墨池」，水退開露出網頁。
 *
 * 什麼時候播（2026-12-07 專案主）：
 *   網頁：每次啟動（或重啟）start.bat 之後第一次打開時播一次。伺服器每次啟動換一個編號，放在
 *         cookie mochi_boot_<埠>（server.py 的 _boot_cookie）；這邊記住播過哪個編號（mochi.intro.boot.v1）。
 *         之後重新整理、換房間、開新分頁都不播。預開的頁（prerender）不播也不記。
 *   桌面版：每次開都播，在啟動畫面（desktop/splash）裡播到字浮出來、停住，伺服器好了才換到網頁，
 *         網頁帶 ?intro=reveal 接著演最後的「墨退開」。桌面版的網頁不照啟動編號另外播。
 *   系統設定「減少動態」、沒有 WebGL2 的不播。點一下、按任何鍵就淡掉（桌面版的啟動畫面要等伺服器好）。
 *
 * 畫面整個在著色器裡算。能的話放到背景執行緒（OffscreenCanvas）畫：網頁開機時讀詞庫、排牌把主執行緒
 * 占住，動畫也不會卡；不支援就在主執行緒畫。動畫照經過的時間走，掉格也不會變慢。
 * 不是 module：要在 <head> 一開始就跑（跟 theme.js 一樣），第一個畫面就先蓋住，不會先看到網頁閃一下。 */
(() => {
  const STORE = "mochi.intro.boot.v1";
  const TR = 4.95; // 墨開始退
  const END = 5.85; // 網頁完全露出
  const HOLD = 4.8; // 桌面版啟動畫面停在這裡等伺服器
  const COLORS = { start: { dark: "#c8c7c1", light: "#c8c7c1" }, held: { dark: "#0f1217", light: "#f4f1ea" } };

  // ───────────── 著色器（背景執行緒、主執行緒共用：整段轉成字串送進 Worker） ─────────────
  function core(scope) {
    const FRAG = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform float uT; uniform float uClock; uniform vec2 uRes; uniform float uLight;
uniform sampler2D uText;
float hash(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),u.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),u.x), u.y); }
float fbm(vec2 p){ float v=0.0, a=0.5; mat2 r=mat2(0.8,-0.6,0.6,0.8); for(int i=0;i<6;i++){ v+=a*noise(p); p=r*p*2.02+3.1; a*=0.5; } return v; }
float fbm3(vec2 p){ float v=0.0, a=0.5; mat2 r=mat2(0.8,-0.6,0.6,0.8); for(int i=0;i<3;i++){ v+=a*noise(p); p=r*p*2.03+1.7; a*=0.5; } return v; }
float sat(float x){ return clamp(x,0.0,1.0); }
float ease(float x){ x=sat(x); return x*x*(3.0-2.0*x); }
const vec3 INK = vec3(0.059,0.071,0.090);
const vec3 GOLD = vec3(0.88,0.73,0.46);
const float TI = 0.30, TT = 2.95, TR = ${TR.toFixed(2)};
vec4 txt(vec2 uv){ return texture(uText, vec2(uv.x, 1.0-uv.y)); }
vec4 txtLod(vec2 uv, float l){ return textureLod(uText, vec2(uv.x, 1.0-uv.y), l); }
// 流場：噪聲的旋度（會捲不會擠）
vec2 curl(vec2 p, float t){
  float e = 0.02; vec2 o = vec2(t*0.11, -t*0.07);
  float n1 = fbm3(p+o+vec2(0.0,e)), n2 = fbm3(p+o-vec2(0.0,e));
  float n3 = fbm3(p+o+vec2(e,0.0)), n4 = fbm3(p+o-vec2(e,0.0));
  return vec2(n1-n2, -(n3-n4)) / (2.0*e);
}
// 一層墨：順著旋流往回追幾步再看離池心多遠；邊緣照方向長出一根根墨絲
float inkLayer(vec2 p, vec2 c, float k, float freq, float swirl, float grow, float sharp, float seed){
  vec2 x = p; float dt = 0.12;
  for(int i=0;i<6;i++){
    float tt = k - float(i)*dt;
    if(tt<0.0) break;
    x -= curl(x*freq + seed, tt) * swirl * dt * 0.055 * min(tt*1.2, 1.0);
  }
  vec2 w = vec2(fbm3(x*2.0 + seed + vec2(0.0,k*0.3)), fbm3(x*2.0 + seed + vec2(5.2,1.3) - k*0.22));
  x += (w-0.5)*(0.15 + k*0.16);
  float d = length(x - c);
  vec2 dv = (x-c)/max(d,1e-4);
  float fingers = pow(fbm(dv*2.7 + vec2(seed, d*2.4 - k*0.7)), 1.6)*1.7;
  float R = 0.012 + grow*pow(min(k/3.0,1.2), 1.7);
  float edge = R*(0.45 + 0.95*fingers);
  float soft = 0.03 + sharp*min(k,1.5);
  return smoothstep(edge, edge-soft, d);
}
float caustic(vec2 p, float t){
  vec2 q = p*7.0; float c = 0.0;
  for(int i=0;i<3;i++){
    q += vec2(sin(q.y*1.3 + t*0.9 + float(i)), cos(q.x*1.1 - t*0.7 + float(i)*1.7))*0.55;
    c += 1.0/(1.0 + 18.0*abs(sin(q.x)*sin(q.y)));
  }
  return pow(c/3.0, 1.8);
}
void main(){
  float a = uRes.x/uRes.y;
  vec2 uv = vUv;
  // 直式螢幕：池子照短邊算，不要被擠扁
  vec2 p = (uv-0.5)*vec2(a,1.0) / max(1.0, 1.0/a*0.9);
  vec2 c = vec2(0.0,0.02);
  float t = uT, ck = uClock;
  float k = max(t-TI,0.0);
  vec2 dir = normalize(p-c+1e-5);
  float d0 = length(p-c);
  float rip = 0.0;
  for(int i=0;i<3;i++){
    float kk = t - TI - float(i)*0.26;
    if(kk>0.0){
      float r = kk*0.40, w = 0.008 + kk*0.012, x = (d0-r)/w;
      rip += exp(-kk*1.3)*(1.0-float(i)*0.25)*0.5 * (-x*exp(-x*x));
    }
  }
  vec2 wave = vec2(fbm3(p*2.2 + vec2(ck*0.20,0.0)), fbm3(p*2.2 + vec2(4.0,-ck*0.17))) - 0.5;
  vec2 nrm = dir*rip*0.9 + wave*0.10;
  vec2 q = p + nrm*0.020;
  // 池底
  float stone = fbm(q*3.5)*0.6 + fbm(q*14.0)*0.4;
  vec3 bottom = vec3(0.80,0.80,0.77) + (stone-0.5)*0.06;
  bottom *= 0.90 - 0.12*length(q*vec2(0.65,1.0)) + 0.05*q.y;
  bottom += vec3(1.0,0.98,0.92) * caustic(q + vec2(0.0, ck*0.02), ck) * 0.055;
  vec3 paper = vec3(0.957,0.945,0.918) + (stone-0.5)*0.025;
  bottom = mix(bottom, paper, ease((t-2.0)/1.5)*uLight);
  // 墨：三層，照吸光疊
  vec3 col = bottom;
  float veil = 0.0, body = 0.0, fil = 0.0;
  if(k>0.0){
    veil = inkLayer(q, c, k*1.05, 1.1, 1.0, 1.90, 0.30, 3.1);
    body = inkLayer(q, c, k, 1.8, 1.3, 1.62, 0.17, 7.7);
    float f0 = inkLayer(q, c, k*1.02, 3.0, 1.8, 1.55, 0.10, 1.3);
    float ridge = 1.0 - abs(fbm(q*7.0 + curl(q*1.5, k)*0.08 + k*0.25)*2.0 - 1.0);
    fil = f0 * smoothstep(0.93, 0.995, ridge) * 0.7 * smoothstep(0.98, 0.5, body);
  }
  float thin = mix(1.0, 0.015, pow(ease((t-1.95)/1.55), 0.8)*uLight);
  veil *= thin; body *= thin; fil *= thin;
  float inner = fbm(q*4.5 + vec2(k*0.12,-k*0.08));
  col *= exp(-veil*0.55*vec3(1.55,1.35,1.05)) * exp(-body*(1.6+1.2*inner)*vec3(1.55,1.40,1.15)) * exp(-fil*2.0*vec3(1.35,1.32,1.28));
  float rim = smoothstep(0.08,0.35,body)*smoothstep(0.85,0.45,body);
  col *= 1.0 - rim*0.16;
  float cover = ease((t-2.35)/0.9)*(1.0-uLight);
  vec3 deep = INK + (fbm(q*2.6 + vec2(ck*0.06,-ck*0.04))-0.5)*0.045 + (inner-0.5)*0.02;
  col = mix(col, deep, cover);
  // 字
  float settle = ease((t-TT)/1.5);
  vec2 wob = vec2(fbm3(uv*vec2(6.0,4.0) + ck*0.7), fbm3(uv*vec2(6.0,4.0) - ck*0.6 + 3.0)) - 0.5;
  vec2 tuv = uv + wob*0.018*(1.0-settle) + nrm*0.006 + vec2(0.0, -0.014*(1.0-settle));
  vec4 tx = txt(tuv);
  float th = fbm(tuv*vec2(7.0,5.0) + 2.0);
  float prog = ease((t-TT)/1.4);
  float reveal = sat(prog*1.6 - (th-0.3)*0.45);
  float sharp = ease((t-TT-0.25)/1.2);
  float blurM = txtLod(tuv, mix(5.0, 0.0, sharp)).r;
  float tOut = 1.0 - ease((t-TR+0.05)/0.45);
  float m = sat(mix(blurM*1.6, tx.r, sharp))*reveal*tOut;
  float halo = txtLod(tuv, 5.5).r*reveal*tOut;
  col += GOLD*halo*0.09*(1.0-uLight);
  col *= 1.0 - halo*0.14*uLight;
  float paperTex = fbm(tuv*vec2(90.0,60.0))*0.5 + fbm(tuv*vec2(8.0,30.0))*0.5;
  vec3 face = mix(vec3(0.95,0.945,0.93) - (paperTex-0.5)*0.10, vec3(0.075,0.082,0.10) + (paperTex-0.5)*0.05, uLight);
  col = mix(col, face, m);
  float g = (t-3.75)*1.35;
  float band = exp(-pow((tuv.x*0.8 + tuv.y*0.5 - g)/0.05, 2.0));
  col += GOLD*band*m*0.85;
  float sub = tx.g*ease((t-3.8)/0.6)*tOut;
  col = mix(col, mix(vec3(0.58,0.61,0.66), vec3(0.40,0.42,0.46), uLight), sub);
  col = mix(col, GOLD, tx.b*ease((t-3.55)/0.7)*tOut);
  // 金粉
  float dust = 0.0;
  for(int L=0;L<2;L++){
    float cs = L==0 ? 0.035 : 0.022;
    vec2 dp = p + vec2(0.0, -ck*(0.012 + float(L)*0.008));
    vec2 cell = floor(dp/cs), f = fract(dp/cs);
    float h = hash(cell + float(L)*17.0);
    vec2 pos = vec2(hash(cell+3.1), hash(cell+7.9))*0.7 + 0.15;
    float r = length(f-pos)*cs;
    float tw = 0.5 + 0.5*sin(ck*(3.0+h*4.0) + h*40.0);
    dust += step(0.86, h) * smoothstep(0.0025, 0.0, r) * tw;
  }
  float dustZone = smoothstep(0.42, 0.12, length(p*vec2(1.6,0.85))) * ease((t-3.3)/0.6) * tOut;
  float bandNear = exp(-pow((uv.x*0.8 + uv.y*0.5 - g)/0.18, 2.0));
  float dz = sat(dust*dustZone*(0.35 + 0.9*bandNear));
  col = mix(col + GOLD*dz, mix(col, vec3(0.72,0.55,0.25), dz), uLight);
  // 水面倒影（左上一扇窗的柔光）
  vec2 rp = p + nrm*0.05;
  vec2 win = (rp - vec2(-0.55,0.30))/vec2(0.42,0.26);
  float pane = smoothstep(1.15, 0.35, length(win*vec2(0.9,1.1)));
  float mull = 1.0 - 0.18*smoothstep(0.05,0.0,abs(win.x))*pane - 0.18*smoothstep(0.06,0.0,abs(win.y))*pane;
  float refl = pane*mull*0.055 + smoothstep(1.6,0.0,length(win))*0.015;
  col += vec3(0.85,0.90,1.0)*refl*(1.0 - 0.75*cover)*(1.0 - ease((t-TR)/0.6));
  col += max(rip,0.0)*0.18*(1.0-cover*0.7);
  // 墨（水）往四周退開：這裡變透明，露出底下真的網頁
  float alpha = 1.0;
  float rk = t - TR;
  if(rk>0.0){
    float R = pow(ease(rk/0.85), 1.2)*1.35*max(1.0, a*0.62);
    float n = fbm(p*3.0 + vec2(rk*0.6, 0.0))*0.25 + fbm(p*9.0)*0.06;
    float hole = smoothstep(R-0.02, R-0.10, d0 + n - 0.12);
    float edge = exp(-pow((d0+n-0.12-R)/0.035,2.0));
    col *= 1.0 - edge*mix(0.35, 0.10, uLight);
    alpha = 1.0 - hole;
  }
  float vig = smoothstep(1.25, 0.35, length((uv-0.5)*vec2(a,1.0)));
  col *= mix(mix(0.80, 0.92, uLight), 1.0, vig);
  col += (hash(uv*uRes + fract(ck)*317.0)-0.5)*0.02;
  o = vec4(col*alpha, alpha);
}`;
    const VERT = `#version 300 es
in vec2 p; out vec2 vUv; void main(){ vUv = p*0.5+0.5; gl_Position = vec4(p,0,1); }`;

    let gl, prog, canvas, U = {};
    let last = 0; const gaps = [];
    let buf = null, tex = null;
    let start = 0, from = 0, hold = Infinity, end = 6, ebb = Infinity, ebbed = false, light = 0, done = false, raf = 0, slow = 0, frames = 0, scaled = false;
    const post = scope.postMessage ? (m) => scope.postMessage(m) : scope.onMessage;
    const now = () => performance.now() / 1000;

    function init(c, text, opts) {
      canvas = c;
      gl = canvas.getContext("webgl2", { premultipliedAlpha: true, alpha: true, antialias: false, powerPreference: "high-performance" });
      if (!gl) return post({ type: "fail", why: "webgl2" });
      const sh = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
          const log = gl.getShaderInfoLog(s) || "shader";
          gl.deleteShader(s);
          throw new Error(log);
        }
        return s;
      };
      let vs = null, fs = null;
      try {
        prog = gl.createProgram();
        vs = sh(gl.VERTEX_SHADER, VERT);
        fs = sh(gl.FRAGMENT_SHADER, FRAG);
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || "link");
      } catch (e) {
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
        if (prog) { gl.deleteProgram(prog); prog = null; }
        return post({ type: "fail", why: String(e.message || e) });
      }
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      gl.useProgram(prog);
      buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, "p");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (text) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, text);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      for (const n of ["uT", "uClock", "uRes", "uLight", "uText"]) U[n] = gl.getUniformLocation(prog, n);
      gl.uniform1i(U.uText, 0);
      light = opts.light ? 1 : 0;
      from = opts.from || 0;
      hold = opts.hold ?? Infinity;
      end = opts.end;
      ebb = opts.ebb ?? Infinity;
      start = now();
      raf = scope.requestAnimationFrame(frame);
    }

    function frame() {
      if (done) return;
      const t0 = performance.now();
      const el = now() - start;
      const t = Math.min(from + el, hold);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform1f(U.uT, t);
      gl.uniform1f(U.uClock, el + from);
      gl.uniform2f(U.uRes, canvas.width, canvas.height);
      gl.uniform1f(U.uLight, light);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (frames++ === 0) post({ type: "first" });
      if (last) gaps.push(t0 - last);
      last = t0;
      // 顯示卡跟不上（一格超過 40ms 連續好幾格）：解析度減半，換順
      if (!scaled && frames > 3 && frames < 40) {
        gl.finish();
        slow = performance.now() - t0 > 40 ? slow + 1 : 0;
        if (slow >= 3) {
          scaled = true;
          canvas.width = Math.max(320, Math.round(canvas.width / 2));
          canvas.height = Math.max(180, Math.round(canvas.height / 2));
          post({ type: "scaled" });
        }
      }
      if (!ebbed && t >= ebb) {
        ebbed = true;
        post({ type: "ebb" }); // 墨退開一個洞了：中間的預熱（warm-stage.js）從洞裡登場
      }
      if (t >= hold) post({ type: "held" });
      if (from + el >= end) {
        done = true;
        const sorted = gaps.slice().sort((a, b) => a - b);
        return post({ type: "done", stats: { frames, median: sorted[sorted.length >> 1] || 0, p90: sorted[Math.floor(sorted.length * 0.9)] || 0, scaled, size: [canvas.width, canvas.height] } });
      }
      raf = scope.requestAnimationFrame(frame);
    }

    /** 字型載好之後才送來的字貼圖（字到第 3 秒才浮出來，來得及） */
    function setText(text) {
      if (!gl) return;
      gl.activeTexture(gl.TEXTURE0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, text);
      gl.generateMipmap(gl.TEXTURE_2D);
      text.close?.();
    }
    function release() {
      // 桌面版啟動畫面：放開停住的地方（之後由網頁接著演墨退開）
      hold = Infinity;
    }
    function stop() {
      done = true;
      if (raf) scope.cancelAnimationFrame?.(raf);
      if (gl) {
        if (tex) { gl.deleteTexture(tex); tex = null; }
        if (buf) { gl.deleteBuffer(buf); buf = null; }
        if (prog) { gl.deleteProgram(prog); prog = null; }
        gl.getExtension("WEBGL_lose_context")?.loseContext();
        gl = null;
      }
    }
    return { init, setText, release, stop };
  }

  const coreSource = core.toString().replace("${TR.toFixed(2)}", TR.toFixed(2));

  // ───────────── 什麼時候播 ─────────────
  const root = document.documentElement;
  const params = new URLSearchParams(location.search);
  const desktop = typeof globalThis.__MOCHI_DESKTOP === "string";
  const splash = root.hasAttribute("data-ink-splash");

  function bootId() {
    const m = document.cookie.match(new RegExp("(?:^|; )mochi_boot_" + (location.port || (location.protocol === "https:" ? "443" : "80")) + "=([^;]+)"));
    return m ? m[1] : "";
  }
  function calm() {
    return ["light", "minimal", "off"].includes(document.documentElement.dataset.motion) ||
      (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  }
  function decide() {
    if (splash) return null;
    if (params.get("intro") === "reveal") {
      // 只用一次：網址拿掉，重新整理不會再演
      params.delete("intro");
      const qs = params.toString();
      try { history.replaceState(history.state, "", location.pathname + (qs ? "?" + qs : "") + location.hash); } catch {}
      return calm() ? null : "reveal";
    }
    if (desktop || document.prerendering || calm()) return null;
    const boot = bootId();
    if (!boot) return null;
    try {
      // 自動化的瀏覽器（測試、Playwright）預設不播：不然每支測試一開頁都被蓋住 6 秒。開場自己的測試設 mochi.intro.test＝1
      if (navigator.webdriver && localStorage.getItem("mochi.intro.test") !== "1") return null;
      if (localStorage.getItem(STORE) === boot) return null;
      localStorage.setItem(STORE, boot);
    } catch {
      return null;
    }
    return "full";
  }

  const theme = () => (globalThis.MochiTheme?.resolve?.() || (matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark"));

  /** 字的貼圖：R＝墨池（直排）、G＝MOCHI、B＝金線。照畫布大小畫，跟著畫面的比例。 */
  function textBitmap(w, h) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const x = c.getContext("2d");
    x.fillStyle = "#000";
    x.fillRect(0, 0, w, h);
    const s = Math.min(h / 720, w / 600);
    x.textAlign = "center";
    x.textBaseline = "middle";
    x.fillStyle = "#f00";
    x.font = `900 ${Math.round(160 * s)}px "Noto Serif TC", "Chiron Sung HK", "PMingLiU", serif`;
    x.fillText("墨", w / 2, h / 2 - 100 * s);
    x.fillText("池", w / 2, h / 2 + 86 * s);
    x.globalCompositeOperation = "lighter";
    x.fillStyle = "#0f0";
    x.font = `500 ${Math.max(10, Math.round(15 * s))}px "Segoe UI", system-ui, sans-serif`;
    try { x.letterSpacing = `${Math.round(10 * s)}px`; } catch {}
    x.fillText("MOCHI", w / 2 + 5 * s, h / 2 + 246 * s);
    x.fillStyle = "#00f";
    x.fillRect(w / 2 - 0.75 * Math.max(1, s), h / 2 + 186 * s, 1.5 * Math.max(1, s), 32 * s);
    return c;
  }

  /**
   * 開演。mode：full（整段）、reveal（只演墨退開）、splash（桌面版啟動畫面：演到字浮出來停住）。
   * 回傳 { release(), skip() }；on.held、on.done 是事件。
   */
  function play(mode, on = {}) {
    const light = theme() === "light";
    const canvas = document.createElement("canvas");
    canvas.className = "ink-intro";
    canvas.setAttribute("aria-hidden", "true");
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const W = innerWidth, H = innerHeight;
    const k = Math.min(dpr, Math.sqrt(1.7e6 / Math.max(1, W * H)));
    canvas.width = Math.max(320, Math.round(W * k));
    canvas.height = Math.max(180, Math.round(H * k));
    Object.assign(canvas.style, { position: "fixed", inset: "0", width: "100vw", height: "100vh", zIndex: "2147483600", transition: "opacity .32s ease", display: "block" });
    const host = root;
    host.append(canvas);
    let finished = false;
    let worker = null;
    let local = null;
    const finish = () => {
      if (finished) return;
      finished = true;
      worker?.terminate();
      local?.stop();
      canvas.remove();
      hint?.remove();
      removeEventListener("keydown", keys, true);
      delete root.dataset.intro;
      dispatchEvent(new Event("mochi:intro-done"));
      on.done?.();
    };
    const fail = () => finish();
    const onMessage = (m) => {
      if (m.type === "first") delete root.dataset.intro; // 畫布畫出第一格了：先前蓋住網頁的那層底色可以拿掉
      else if (m.type === "ebb") dispatchEvent(new Event("mochi:intro-ebb"));
      else if (m.type === "held") on.held?.();
      else if (m.type === "done") ((globalThis.__inkStats = m.stats), finish());
      else if (m.type === "fail") fail();
    };
    const opts = { light, from: mode === "reveal" ? TR - 0.05 : 0, hold: mode === "splash" ? HOLD : undefined, end: END, ebb: TR + 0.3 };
    // 字型（fonts.css 宣告的 Noto Serif TC）在 <head> 後面才宣告：等它宣告、載好再畫字，最多等 2.6 秒
    const declared = () => document.fonts && [...document.fonts].some((f) => f.family.replace(/["']/g, "") === "Noto Serif TC");
    const fontReady = new Promise((resolve) => {
      const t0 = performance.now();
      const tick = () => {
        if (declared()) return document.fonts.load('900 160px "Noto Serif TC"', "墨池").then(resolve, resolve);
        if (performance.now() - t0 > 2600) return resolve();
        setTimeout(tick, 60);
      };
      tick();
    });
    const onContextLost = (e) => {
      e.preventDefault();
      fail();
    };
    canvas.addEventListener("webglcontextlost", onContextLost, false);
    const sendText = () =>
      fontReady.then(async () => {
        if (finished) return;
        const text = textBitmap(canvas.width, canvas.height);
        if (worker) {
          const bmp = await createImageBitmap(text);
          if (finished) { bmp.close(); return; }
          worker.postMessage({ type: "text", text: bmp }, [bmp]);
        } else {
          local?.setText(text);
        }
      });
    (async () => {
      const canWorker = typeof canvas.transferControlToOffscreen === "function" && typeof Worker === "function" && typeof createImageBitmap === "function";
      if (canWorker) {
        try {
          const off = canvas.transferControlToOffscreen();
          const src = `const R = (${coreSource})(self); self.onmessage = (e) => { const d = e.data; if (d.type === "init") R.init(d.canvas, d.text, d.opts); else if (d.type === "text") R.setText(d.text); else if (d.type === "release") R.release(); else if (d.type === "stop") R.stop(); };`;
          const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
          worker = new Worker(url);
          URL.revokeObjectURL(url);
          worker.onmessage = (e) => onMessage(e.data);
          worker.onerror = fail;
          worker.postMessage({ type: "init", canvas: off, text: null, opts }, [off]);
          return sendText();
        } catch {
          worker = null;
        }
      }
      try {
        const make = new Function("return (" + coreSource + ")")();
        local = make({ requestAnimationFrame: (f) => requestAnimationFrame(f), cancelAnimationFrame: (id) => cancelAnimationFrame(id), onMessage });
        local.init(canvas, null, opts);
        sendText();
      } catch {
        fail();
      }
    })();
    // 略過：淡掉（桌面版啟動畫面交給 on.skip，要等伺服器好）
    let hint = null;
    if (mode !== "reveal") {
      hint = document.createElement("div");
      hint.className = "ink-intro-hint";
      hint.dataset.noI18n = "";
      hint.setAttribute("aria-hidden", "true");
      const en = (globalThis.MochiLanguage?.resolve?.() || document.documentElement.lang) === "en";
      hint.textContent = en ? "Click or press any key to skip" : "點一下或按任意鍵略過";
      Object.assign(hint.style, {
        position: "fixed", left: "0", right: "0", bottom: "22px", zIndex: "2147483601", textAlign: "center",
        font: '12px/1.4 system-ui, "Microsoft JhengHei", sans-serif', letterSpacing: ".08em",
        color: light ? "rgba(40,44,52,.5)" : "rgba(220,225,232,.42)", opacity: "0", transition: "opacity .6s ease 1.1s", pointerEvents: "none",
      });
      host.append(hint);
      requestAnimationFrame(() => requestAnimationFrame(() => (hint.style.opacity = "1")));
    }
    const skip = () => {
      if (finished) return;
      if (on.skip) return on.skip();
      canvas.style.opacity = "0";
      if (hint) hint.style.opacity = "0";
      setTimeout(finish, 340);
    };
    const keys = (e) => {
      if (finished) return removeEventListener("keydown", keys, true);
      // 略過用的那一鍵不傳到底下的頁面：以前按 G 略過會真的生圖、按 P 會抽牌。
      e.preventDefault();
      e.stopImmediatePropagation();
      skip();
    };
    canvas.addEventListener("pointerdown", (e) => (e.preventDefault(), skip()));
    canvas.addEventListener("wheel", (e) => e.preventDefault(), { passive: false });
    addEventListener("keydown", keys, true);
    return {
      release: () => worker ? worker.postMessage({ type: "release" }) : local?.release(),
      skip,
      finish,
    };
  }

  globalThis.MochiInk = { play, theme, HOLD, TR, END };

  // 桌面版：把現在的深淺色告訴殼（mochi-theme://dark，殼攔下來記住、這頁不離開），下次開的啟動畫面照它演。
  // 等網頁載完才報（載入中換網址會打斷還在讀的東西）；換深淺色時再報一次。
  if (desktop && !splash && location.protocol.startsWith("http")) {
    const report = () => { try { location.href = "mochi-theme://" + theme(); } catch {} };
    addEventListener("load", () => setTimeout(report, 800), { once: true });
    addEventListener("mochi:themechange", () => setTimeout(report, 50));
  }

  const mode = decide();
  if (!mode) return;
  // 畫布還沒畫出來之前先蓋一層同色的底，不會先看到網頁閃一下
  const t = theme();
  root.dataset.intro = mode;
  const style = document.createElement("style");
  style.textContent = `html[data-intro]::after{content:"";position:fixed;inset:0;z-index:2147483599;background:${mode === "reveal" ? COLORS.held[t] : COLORS.start[t]}}`;
  document.head.append(style);
  // 掛在 <html> 底下馬上開演：不等 <body>，也不等網頁自己的程式跑完（那要一兩秒）
  play(mode, { done: () => style.remove() });
  // 保險：不管哪裡出錯，8 秒後一定把蓋住的底拿掉
  setTimeout(() => { delete root.dataset.intro; }, 8000);
})();
