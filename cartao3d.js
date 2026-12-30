// Cartão Schmitt em 3D para a tela do totem (toque.html).
// Só desenha: o carimbo já foi registrado pelo servidor antes de isto rodar. Se algo aqui falhar,
// o toque.html mostra a tela simples de sempre.
import * as THREE from "./vendor/three.module.min.js";
import { RoomEnvironment } from "./vendor/RoomEnvironment.js";

const LARG = 60, ALT = 78, ESP = 1.6, RAIO = 6.1, PX = 20;   // medidas do cartão; PX = pixels por unidade nos desenhos
const MESES = ["JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ"];
const REPOUSO = { x: -.3, y: .13 };              // inclinação do cartão parado
const FOLGA = { x: .22, y: .34 };                // o quanto ele cede ao dedo antes de segurar
const ALTO = 30;                                 // de que altura a moeda cai

/* Devolve { el, iniciar } ou lança erro (aparelho sem 3D). dados: { nome, carimbos, meta, novos, completa }
   completa: a cartela fechou agora; carimbos vem como a meta e a última moeda é a do prêmio */
export function criarCartao3D(dados) {
  const meta = dados.meta, depois = dados.carimbos, novos = Math.max(1, dados.novos || 1), antes = depois - novos;
  if (meta !== 12 || antes < 0 || depois > meta) throw new Error("cartela fora do desenho");
  const calmo = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const HOJE = new Date();
  const lugar = (i) => new THREE.Vector2((i % 4 - 1.5) * 13.4, -1.5 - Math.floor(i / 4) * 14.4);   // 4 colunas x 3 fileiras

  /* ---------- desenhos que viram a "pele" do cartão e das moedas ---------- */
  const tela = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return [c, c.getContext("2d")]; };
  const tex = (canvas, cor = true) => { const t = new THREE.CanvasTexture(canvas); if (cor) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  function frente(qtd, premio) {                 // premio: a cartela fechou; a faixa vira dourada
    const [c, g] = tela(LARG * PX, ALT * PX), w = c.width, h = c.height;
    const gr = g.createLinearGradient(0, 0, w * .55, h); gr.addColorStop(0, "#075f85"); gr.addColorStop(.8, "#052c40"); gr.addColorStop(1, "#031c29");
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = "rgba(255,255,255,.07)"; for (let x = 0; x < w; x += 10) g.fillRect(x, 0, 3, h);
    g.fillStyle = "#fff"; g.textBaseline = "alphabetic";
    g.font = "700 30px Figtree"; g.textAlign = "left"; g.globalAlpha = .8; g.fillText("CLIENTE", 86, 124); g.globalAlpha = 1;
    let corpo = 64; g.font = `700 ${corpo}px Figtree`;
    while (g.measureText(dados.nome).width > 600 && corpo > 36) { corpo -= 4; g.font = `700 ${corpo}px Figtree`; }   // nome comprido encolhe
    g.fillText(dados.nome, 84, 208);
    g.textAlign = "right"; g.font = "700 30px Figtree"; g.globalAlpha = .8; g.fillText("CARIMBOS", w - 86, 124); g.globalAlpha = 1;
    g.font = "400 112px Marcellus"; if (premio) g.fillStyle = "#f6cf7c"; g.fillText(`${qtd}/${meta}`, w - 82, 232); g.fillStyle = "#fff";
    const y0 = 300, hf = 150, pr = g.createLinearGradient(0, y0, 0, y0 + hf);
    if (premio) { pr.addColorStop(0, "#fbe6ad"); pr.addColorStop(.55, "#e9bb57"); pr.addColorStop(1, "#c08a2a"); }
    else { pr.addColorStop(0, "#f6f8fa"); pr.addColorStop(.55, "#cfd6dc"); pr.addColorStop(1, "#a3adb5"); }
    g.fillStyle = "rgba(0,0,0,.28)"; g.fillRect(0, y0 + hf, w, 12);
    g.fillStyle = pr; g.fillRect(0, y0, w, hf);
    g.fillStyle = "rgba(255,255,255,.9)"; g.fillRect(0, y0, w, 4);
    g.fillStyle = premio ? "#4a2c05" : "#1d2a33"; g.textAlign = "center"; g.font = "400 86px Marcellus"; g.fillText(premio ? "Almoço grátis" : "Cartão Schmitt", w / 2, y0 + 105);
    for (let i = 0; i < meta; i++) {             // os lugares vazios, com o número; o último é o prêmio
      const p = lugar(i), x = w / 2 + p.x * PX, y = h / 2 - p.y * PX, ult = i === meta - 1, r = RAIO * PX - 6;
      g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = ult ? "rgba(232,163,61,.12)" : "rgba(0,0,0,.16)"; g.fill();
      g.setLineDash(ult ? [] : [13, 11]); g.lineWidth = ult ? 5 : 3; g.strokeStyle = ult ? "#e8a33d" : "rgba(255,255,255,.42)"; g.stroke(); g.setLineDash([]);
      g.textAlign = "center";
      if (ult) { g.fillStyle = "#f0b452"; g.font = "400 58px Figtree"; g.fillText("★", x, y + 4); g.font = "700 23px Figtree"; g.fillText("GRÁTIS", x, y + 46); }
      else { g.fillStyle = "rgba(255,255,255,.62)"; g.font = "700 44px Figtree"; g.fillText(String(i + 1), x, y + 15); }
    }
    return c;
  }
  /* a face da moeda, desenhada duas vezes: em cinzas (o relevo) e na cor do metal (fundo fosco, desenho polido) */
  function desenhoMoeda(hoje, fundo, alto, estrela) {
    const S = 1024, [c, g] = tela(S, S), R = S / 2;
    g.fillStyle = fundo; g.fillRect(0, 0, S, S);
    g.strokeStyle = alto; g.fillStyle = alto; g.lineCap = "round"; g.lineJoin = "round";
    g.lineWidth = 46; g.beginPath(); g.arc(R, R, 484, 0, 7); g.stroke();
    g.lineWidth = 9; g.beginPath(); g.arc(R, R, 300, 0, 7); g.stroke();
    for (let k = 0; k < 72; k++) { const a = k / 72 * Math.PI * 2; g.beginPath(); g.arc(R + Math.cos(a) * 442, R + Math.sin(a) * 442, 5, 0, 7); g.fill(); }
    const frase = "SCHMITT • ALMOÇO • SCHMITT • ALMOÇO • "; g.font = "700 82px Figtree"; g.textAlign = "center"; g.textBaseline = "middle";
    [...frase].forEach((ch, k) => { const a = (k / frase.length) * Math.PI * 2 - Math.PI / 2; g.save(); g.translate(R + Math.cos(a) * 368, R + Math.sin(a) * 368); g.rotate(a + Math.PI / 2); g.fillText(ch, 0, 0); g.restore(); });
    if (estrela) { g.beginPath(); for (let k = 0; k < 10; k++) { const a = k / 10 * Math.PI * 2 - Math.PI / 2, r = k % 2 ? 100 : 236; g[k ? "lineTo" : "moveTo"](R + Math.cos(a) * r, R + 8 + Math.sin(a) * r); } g.closePath(); g.fill(); }
    else if (hoje) { g.font = "700 300px Figtree"; g.fillText(String(HOJE.getDate()), R, R - 34); g.font = "700 104px Figtree"; g.fillText(MESES[HOJE.getMonth()], R, R + 164); }
    else { g.font = "400 470px Marcellus"; g.fillText("S", R, R + 22); }
    const [m, gm] = tela(512, 512); gm.imageSmoothingQuality = "high"; gm.drawImage(c, 0, 0, 512, 512); return m;   // reduz para alisar as bordas
  }
  const peleMoeda = (hoje, estrela) => ({ cor: tex(hoje ? desenhoMoeda(true, "#9c6f1f", "#f7d98a", estrela) : desenhoMoeda(false, "#56626b", "#e4e9ec")), rel: tex(desenhoMoeda(hoje, "#555", "#eee", estrela), false) });

  /* ---------- a cena ---------- */
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });   // lança erro se o aparelho não tiver 3D
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .86;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const el = renderer.domElement;
  const cena = new THREE.Scene();
  cena.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  const cam = new THREE.PerspectiveCamera(30, 1, 1, 1000);
  const sol = new THREE.DirectionalLight(0xffffff, 1.25); sol.position.set(-40, 90, 120); sol.castShadow = true;
  sol.shadow.mapSize.set(1024, 1024); Object.assign(sol.shadow.camera, { left: -80, right: 80, top: 80, bottom: -80, near: 10, far: 400 }); sol.shadow.radius = 16; sol.shadow.blurSamples = 16; sol.shadow.bias = -0.0005;
  cena.add(sol, new THREE.AmbientLight(0xffffff, .5));
  const [cs, gs] = tela(256, 256);               // sombra macia atrás do cartão, pintada uma vez
  gs.shadowColor = "rgba(0,12,22,.95)"; gs.shadowBlur = 22; gs.shadowOffsetX = 400; gs.fillStyle = "#000"; gs.fillRect(-400 + 68, 58, 120, 140);
  const sombra = new THREE.Mesh(new THREE.PlaneGeometry(104, 104), new THREE.MeshBasicMaterial({ map: tex(cs), transparent: true, opacity: .62, depthWrite: false }));
  sombra.position.set(4, -7, -36); sombra.renderOrder = -1; cena.add(sombra);

  /* o cartão: corpo com espessura e cantos arredondados, mais a frente */
  const cartao = new THREE.Group(); cena.add(cartao);
  function contorno(w, h, r) { const s = new THREE.Shape(), x = -w / 2, y = -h / 2; s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h); s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y); return s; }
  const corpo = new THREE.Mesh(new THREE.ExtrudeGeometry(contorno(LARG, ALT, 5), { depth: ESP, bevelEnabled: true, bevelThickness: .35, bevelSize: .35, bevelSegments: 4, curveSegments: 24 }),
    new THREE.MeshPhysicalMaterial({ color: 0xb9c1c8, metalness: 1, roughness: .5, envMapIntensity: .7 }));
  corpo.position.z = -ESP / 2; corpo.castShadow = true; cartao.add(corpo);
  const geoFace = new THREE.ShapeGeometry(contorno(LARG - .5, ALT - .5, 4.8), 24);
  { const p = geoFace.attributes.position, uv = geoFace.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / LARG + .5, p.getY(i) / ALT + .5); }
  const lado = new THREE.Mesh(geoFace, new THREE.MeshPhysicalMaterial({ map: tex(frente(antes)), roughness: .78, metalness: 0, clearcoat: .12, clearcoatRoughness: .6, envMapIntensity: .08 }));
  lado.position.z = ESP / 2 + .37; lado.receiveShadow = true; cartao.add(lado);
  const pintar = (qtd, premio) => { lado.material.map.dispose(); lado.material.map = tex(frente(qtd, premio)); lado.material.needsUpdate = true; };

  /* as moedas: prata para os almoços anteriores, ouro para o de hoje */
  const moedas = [];
  function moeda(hoje, estrela) {
    const pele = peleMoeda(hoje, estrela), cor = hoje ? 0xd9a441 : 0xbfc7cd;
    const liso = new THREE.MeshStandardMaterial({ color: cor, metalness: .82, roughness: .44, envMapIntensity: .8 });
    const topo = new THREE.MeshStandardMaterial({ map: pele.cor, metalness: .82, roughness: .42, envMapIntensity: .85, bumpMap: pele.rel, bumpScale: 2.2 });
    const m = new THREE.Mesh(new THREE.CylinderGeometry(RAIO, RAIO, 1.1, 96), [liso, topo, liso]);
    m.rotation.set(Math.PI / 2, Math.PI / 2, 0); m.castShadow = true; m.receiveShadow = true;   // deitada de frente, com o desenho em pé
    const g = new THREE.Group(); g.add(m); g.userData.hoje = hoje; g.userData.estrela = estrela; moedas.push(g); return g;
  }
  const Z0 = ESP / 2 + .37 + .56;
  for (let i = 0; i < antes; i++) { const g = moeda(false), p = lugar(i); g.position.set(p.x, p.y, Z0); g.rotation.z = (((i * 37) % 23) - 11) * Math.PI / 180; cartao.add(g); }
  const novas = [];                              // as de hoje (2 na segunda-feira em dobro)
  for (let k = 0; k < novos; k++) {
    const premio = !!dados.completa && antes + k === meta - 1;                    // a moeda que fecha a cartela leva a estrela
    const g = moeda(true, premio), p = lugar(antes + k); g.position.set(p.x, p.y, Z0 + ALTO); g.rotation.z = -.14 + k * .2; cartao.add(g);
    const anel = new THREE.Mesh(new THREE.RingGeometry(RAIO + .2, RAIO + .75, 72), new THREE.MeshBasicMaterial({ color: 0xf2c56a, transparent: true, opacity: 0, depthWrite: false }));
    anel.position.set(p.x, p.y, ESP / 2 + .42); cartao.add(anel);
    novas.push({ g, anel, premio, sai: .9 + k * .5, pousou: 0, fim: false });
  }

  /* ---------- movimento ---------- */
  const giro = { x: REPOUSO.x, y: REPOUSO.y, vx: 0, vy: 0, arrastando: false };
  let inicio = 0, rodando = false, pronto = false;
  function quadro() {
    const t = performance.now() / 1000 - inicio, dt = Math.min(.05, t - (quadro.antes ?? t)); quadro.antes = t;
    if (!giro.arrastando) {                      // mola firme, sem balanço, que leva o cartão de volta
      giro.vx += (REPOUSO.x - giro.x) * 150 * dt; giro.vx *= Math.exp(-24 * dt); giro.x += giro.vx * dt;
      giro.vy += (REPOUSO.y - giro.y) * 90 * dt; giro.vy *= Math.exp(-19 * dt); giro.y += giro.vy * dt;
    }
    cartao.rotation.set(giro.x, giro.y, -.02);
    sombra.position.x = 4 - Math.sin(giro.y) * 7; sombra.position.y = -7 + (giro.x - REPOUSO.x) * 10;
    let caindo = false;
    novas.forEach((n, k) => {
      const q = t - n.sai;
      if (n.fim) { n.g.position.z = Z0; n.g.rotation.x = 0; }
      else if (q < 0) { n.g.position.z = Z0 + ALTO; n.g.rotation.x = t * 1.3; caindo = true; }
      else if (q < .62) { const k2 = q / .62; n.g.position.z = Z0 + ALTO * (1 - k2 * k2); n.g.rotation.x = (1 - k2) * (1 - k2) * Math.PI * 3; caindo = true; }
      else {
        const s = q - .62; n.g.position.z = Z0 + Math.max(0, Math.sin(s * 17) * 2.6 * Math.exp(-s * 7)); n.g.rotation.x = 0;
        if (!n.pousou) { n.pousou = t; pintar(antes + k + 1, n.premio); giro.vx -= n.premio ? .7 : .45; }      // pousou: o contador sobe e o cartão sente a pancada
        if (s > .7) n.fim = true; else caindo = true;
      }
      const o = n.pousou ? (t - n.pousou) / (n.premio ? .9 : .55) : 2;                               // onda dourada, uma vez
      n.anel.material.opacity = o < 1 ? .85 * (1 - o) : 0; n.anel.scale.setScalar(o < 1 ? 1 + o * (n.premio ? 4.5 : .9) : 1);
      if (o < 1) caindo = true;
    });
    renderer.render(cena, cam);
    pronto = !caindo;
    const quieto = !giro.arrastando && Math.abs(giro.vx) + Math.abs(giro.vy) < .002 && Math.abs(giro.x - REPOUSO.x) + Math.abs(giro.y - REPOUSO.y) < .002;
    if (pronto && quieto) { rodando = false; quadro.antes = undefined; return; }  // tudo parado: para de desenhar e poupa bateria
    requestAnimationFrame(quadro);
  }
  const acordar = () => { if (!rodando) { rodando = true; requestAnimationFrame(quadro); } };

  /* o cartão só inclina um pouco com o dedo e volta */
  let ini = null;
  el.style.touchAction = "pan-y";
  el.addEventListener("pointerdown", (e) => { ini = { ux: e.clientX, uy: e.clientY }; giro.arrastando = true; acordar(); });
  addEventListener("pointermove", (e) => {
    if (!ini) return; const dx = e.clientX - ini.ux, dy = e.clientY - ini.uy; ini.ux = e.clientX; ini.uy = e.clientY;
    giro.y = Math.max(REPOUSO.y - FOLGA.y, Math.min(REPOUSO.y + FOLGA.y, giro.y + dx * .006));
    giro.x = Math.max(REPOUSO.x - FOLGA.x, Math.min(REPOUSO.x + FOLGA.x, giro.x + dy * .005)); giro.vx = giro.vy = 0;
  });
  const solta = () => { if (ini) { ini = null; giro.arrastando = false; acordar(); } };
  addEventListener("pointerup", solta); addEventListener("pointercancel", solta);

  function medir() {
    const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return;
    renderer.setSize(w, h, false); cam.aspect = w / h;
    const meio = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const d = Math.max((LARG * 1.22) / (2 * meio * cam.aspect), (ALT * 1.2) / (2 * meio));
    cam.position.set(0, 10, d); cam.lookAt(0, -3, 0); cam.updateProjectionMatrix();
    if (!rodando && inicio) renderer.render(cena, cam);
  }

  /* chamar depois de pôr `el` na página */
  async function iniciar() {
    new ResizeObserver(medir).observe(el); medir();
    // espera as letras (no máximo 1,2 s) e redesenha, para o cartão não nascer com a letra errada
    await Promise.race([Promise.all([document.fonts.load("400 80px Marcellus"), document.fonts.load("700 60px Figtree")]).catch(() => {}), new Promise((r) => setTimeout(r, 1200))]);
    pintar(antes);
    moedas.forEach((g) => { const t = g.children[0].material[1], pele = peleMoeda(g.userData.hoje, g.userData.estrela); t.map = pele.cor; t.bumpMap = pele.rel; t.needsUpdate = true; });
    inicio = performance.now() / 1000;
    if (calmo) novas.forEach((n, k) => { n.fim = true; n.pousou = -9; }), pintar(depois, !!dados.completa);   // sem movimento: já mostra pronto
    acordar();
  }
  return { el, iniciar, estado: () => ({ pronto, rodando }) };
}
