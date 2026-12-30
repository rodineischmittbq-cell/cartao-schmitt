// Endereço do servidor do Cartão Schmitt (Supabase)
window.CS_API = "https://mmscztzgsckxbjjnewup.supabase.co/functions/v1/api";
// Botões da Apple Wallet e do Google Wallet: ligar quando as contas estiverem prontas
window.CS_WALLET = { apple: false, google: false };
window.CS_ICONE_PRATO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M7 3v8M5 3v4a2 2 0 0 0 4 0V3M7 11v10M17 3c-2 2-2.5 5-2.5 7.5 0 1 .8 1.5 2.5 1.5V21"/></svg>';
window.CS_ICONE_PRESENTE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11h16v9H4zM12 11v9M3 8h18v3H3zM12 8c-1.5-3-5-3.5-5-1s3 1 5 1zm0 0c1.5-3 5-3.5 5-1s-3 1-5 1z"/></svg>';

window.csApi = async function (rota, corpo) {
  const r = await fetch(window.CS_API + rota, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corpo || {}),
  });
  let dados = {};
  try { dados = await r.json(); } catch (_) {}
  if (!r.ok && !dados.erro) dados.erro = "falha_conexao";
  return dados;
};

window.csStore = {
  get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} },
  del(k) { try { localStorage.removeItem(k); } catch (_) {} },
};

window.csEsc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
window.csData = (iso) => { if (!iso) return ""; const [a, m, d] = iso.split("-"); return d + "/" + m; };
window.csMoeda = (v) => "R$ " + Number(v).toFixed(2).replace(".", ",");
window.csPrimeiro = (n) => String(n || "").split(" ")[0];

window.CS_ERROS = {
  aceite_obrigatorio: "Marque o aceite do regulamento para criar o cartão.",
  nascimento_invalido: "Informe a data de aniversário.",
  whatsapp_invalido: "Confira o WhatsApp com DDD.",
  nome_invalido: "Digite nome e sobrenome.",
  whatsapp_ja_cadastrado: "Este WhatsApp já tem cartão. Use “Já tenho cartão” e confirme a data de aniversário.",
  nao_encontrado: "Não encontramos um cartão com esse WhatsApp e essa data de aniversário.",
  falha_conexao: "Sem conexão com o servidor. Confira a internet e tente de novo.",
  erro_interno: "Algo deu errado do nosso lado. Tente de novo em instantes.",
};
// Data digitada: DD/MM/AAAA com as barras automáticas
// Aceita a data do jeito que a pessoa digitar: 06111985, 6/11/1985, 6-11-85... e arruma para DD/MM/AAAA
window.csMascaraData = function (el) {
  el.addEventListener("input", (ev) => {
    let v = el.value;
    // digitou um separador depois de um número só ("6/"): completa com zero ("06/")
    if (/\D$/.test(v) && ev.inputType !== "deleteContentBackward") {
      const p = v.split(/\D+/).filter(Boolean);
      if (p.length && p.length <= 2 && p[p.length - 1].length === 1) p[p.length - 1] = "0" + p[p.length - 1];
      v = p.join("");
    }
    const d = v.replace(/\D/g, "").slice(0, 8);
    el.value = d.length > 4 ? d.slice(0, 2) + "/" + d.slice(2, 4) + "/" + d.slice(4)
             : d.length > 2 ? d.slice(0, 2) + "/" + d.slice(2) : d;
  });
  // ano com 2 números (85) vira 1985; se passar do ano atual, é do século passado
  el.addEventListener("blur", () => {
    const m = el.value.match(/^(\d{2})\/(\d{2})\/(\d{2})$/);
    if (m) el.value = m[1] + "/" + m[2] + "/" + ((+m[3] <= new Date().getFullYear() % 100 ? 2000 : 1900) + +m[3]);
  });
};
// Só os números do telefone, sem +55 e sem zero na frente
window.csFoneNumeros = function (s) {
  let d = String(s || "").replace(/\D/g, "");
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  return d.replace(/^0+/, "").slice(0, 11);
};
// Aceita o WhatsApp do jeito que vier (+55, zero na frente, espaços) e mostra como (47) 99999-0000
window.csMascaraFone = function (el) {
  const arruma = () => {
    const d = csFoneNumeros(el.value);
    el.value = d.length > 10 ? "(" + d.slice(0, 2) + ") " + d.slice(2, 7) + "-" + d.slice(7)
             : d.length > 6 ? "(" + d.slice(0, 2) + ") " + d.slice(2, 6) + "-" + d.slice(6)
             : d.length > 2 ? "(" + d.slice(0, 2) + ") " + d.slice(2) : d;
  };
  el.addEventListener("input", (ev) => { if (ev.inputType !== "deleteContentBackward") arruma(); });
  // ao sair do campo: número sem DDD (8 ou 9 números) aparece como 99999-0000, sem parênteses enganando
  el.addEventListener("blur", () => { const d = csFoneNumeros(el.value); if (d.length === 8 || d.length === 9) el.value = d.slice(0, -4) + "-" + d.slice(-4); else arruma(); });
};
// Aviso logo abaixo do campo (some com texto vazio). acao = { texto, fazer } vira um botão dentro do aviso
window.csAvisoCampo = function (el, texto, acao) {
  const lab = el.closest("label") || el.parentNode;
  let a = lab.querySelector(".dica");
  if (!texto) { if (a) a.remove(); lab.classList.remove("erro"); el.removeAttribute("aria-invalid"); return; }
  if (!a) { a = document.createElement("span"); a.className = "dica"; a.setAttribute("role", "alert"); lab.appendChild(a); }
  a.textContent = texto + " "; lab.classList.add("erro"); el.setAttribute("aria-invalid", "true");
  if (acao) { const b = document.createElement("button"); b.type = "button"; b.textContent = acao.texto; b.onclick = (ev) => { ev.preventDefault(); acao.fazer(); }; a.appendChild(b); }
};
// Confere o WhatsApp ao sair do campo: sem DDD, oferece o 47 num toque
window.csConfereFone = function (el) {
  const ver = () => {
    const d = csFoneNumeros(el.value);
    if (!d || d.length >= 10) return csAvisoCampo(el, "");
    if (d.length === 8 || d.length === 9) return csAvisoCampo(el, "Faltou o DDD.", { texto: "Usar 47", fazer: () => { el.value = "47" + d; el.dispatchEvent(new Event("blur")); } });
    csAvisoCampo(el, "Número incompleto. Exemplo: (47) 99999-9999.");
  };
  el.addEventListener("blur", ver);
  el.addEventListener("input", () => { if (csFoneNumeros(el.value).length >= 10) csAvisoCampo(el, ""); });
};
// Confere a data ao sair do campo
window.csConfereData = function (el) {
  el.addEventListener("blur", () => csAvisoCampo(el, !el.value || csDataIso(el.value) ? "" : "Essa data não existe. Exemplo: 06/11/1985."));
  el.addEventListener("input", () => { if (csDataIso(el.value)) csAvisoCampo(el, ""); });
};
// Converte DD/MM/AAAA para AAAA-MM-DD; devolve "" se a data não existir
window.csDataIso = function (s) {
  const m = String(s || "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return "";
  const dia = +m[1], mes = +m[2], ano = +m[3], hoje = new Date();
  const dt = new Date(ano, mes - 1, dia);
  if (dt.getFullYear() !== ano || dt.getMonth() !== mes - 1 || dt.getDate() !== dia) return "";
  if (ano < 1900 || dt > hoje) return "";
  return m[3] + "-" + m[2] + "-" + m[1];
};

window.csMsgErro =(e) => window.CS_ERROS[e] || "Não foi possível concluir. Tente de novo.";
