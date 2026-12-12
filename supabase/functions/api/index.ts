// Cartão Schmitt — API do programa de fidelidade
// Autenticação própria: token do celular do cliente, sessão do caixa por PIN e sessão do painel por senha.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { googleAtivo, googleAtualizar, googleLinkSalvar } from "./google.ts";
import { APPLE_TIPO, APPLE_WS, appleAtivo, appleAvisarMudanca, applePass, appleToken } from "./apple.ts";

const sb = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const erro = (codigo: string, status = 400) => json({ erro: codigo }, status);

const novoToken = () => {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
};
const semId = (e: Record<string, unknown> | null) => {
  if (!e) return e;
  const { id: _id, grupo: _g, ...r } = e;
  return r;
};
async function rpc<T = any>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}
const dataOk = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const hojeSP = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

async function sessao(token: unknown) {
  if (typeof token !== "string" || token.length < 32) return null;
  const rows = await rpc<any[]>("sessao_caixa", { p_token: token });
  return rows?.[0] ?? null;
}

async function logarCliente(cid: string) {
  const token = novoToken();
  await rpc("registrar_dispositivo", { p_cliente: cid, p_token: token });
  const estado = await rpc("estado_cliente", { p_cliente: cid });
  return { token, cartao: semId(estado) };
}

// Atualiza o cartão na carteira do celular (sem atrasar a resposta)
const MUDOU = ["carimbado", "cartela_completa", "premio_entregue", "aniversario_liberado"];
function sincronizar(cid: string | null | undefined, status?: string) {
  if (!cid || (status && !MUDOU.includes(status))) return;
  const tarefa = (async () => {
    const { data } = await sb.from("clientes").update({ atualizado_em: new Date().toISOString() }).eq("id", cid).select("google_em,apple_em").single();
    if (data?.apple_em) await appleAvisarMudanca(sb, cid);
    if (!data?.google_em || !googleAtivo()) return;
    const e = await rpc<any>("estado_cliente", { p_cliente: cid });
    const aviso = status === "cartela_completa"
      ? `Parabéns, ${String(e.nome).split(" ")[0]}! Seu próximo almoço é por nossa conta. Use de segunda a quinta.`
      : undefined;
    await googleAtualizar(e, aviso);
  })().catch((err) => console.error("sincronizar", err));
  // deno-lint-ignore no-explicit-any
  (globalThis as any).EdgeRuntime?.waitUntil?.(tarefa);
}

// Mensagens de exceção do banco que viram código de erro para a tela
const ERROS_BANCO = ["pin_invalido", "pin_em_uso", "regra_invalida", "texto_vazio", "senha_curta"];
const erroBanco = (e: unknown) => {
  const m = String((e as Error)?.message ?? "");
  return ERROS_BANCO.find((k) => m.includes(k)) ?? null;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const rota = new URL(req.url).pathname.replace(/^.*\/api/, "") || "/";
  if (rota.startsWith("/restaurante/")) {
    try { return await rotaRestaurante(req, rota); } catch (e) { console.error(rota, e); return erro("erro_interno", 500); }
  }
  if (rota === "/rotina" || rota === "/mapa/semana") {
    try { return await rotaChave(req, rota); } catch (e) { console.error(rota, e); return erro("erro_interno", 500); }
  }
  if (rota.startsWith("/apple/")) {
    try { return await rotaApple(req, rota); } catch (e) { console.error("apple", rota, e); return new Response(null, { status: 500 }); }
  }
  if (req.method !== "POST") return erro("metodo_invalido", 405);

  let b: any = {};
  try { b = await req.json(); } catch { return erro("json_invalido"); }

  try {
    switch (rota) {
      // ---------- Cliente ----------
      case "/cadastro": {
        if (b.lgpd !== true) return erro("aceite_obrigatorio");
        if (!dataOk(b.nascimento)) return erro("nascimento_invalido");
        const existente = await rpc<string | null>("entrar_cliente", { p_whatsapp: b.whatsapp, p_nascimento: b.nascimento });
        if (existente) return json({ novo: false, ...(await logarCliente(existente)) });
        const r = await rpc<any>("cadastrar_cliente", { p_nome: b.nome, p_whatsapp: b.whatsapp, p_nascimento: b.nascimento });
        if (r.erro) return erro(r.erro);
        if (!r.novo) return erro("whatsapp_ja_cadastrado");
        if (b.meta_ads === true) await rpc("marcar_meta_ads", { p_cliente: r.id, p_aceite: true });
        return json({ novo: true, ...(await logarCliente(r.id)) });
      }
      case "/entrar": {
        if (!dataOk(b.nascimento)) return erro("nascimento_invalido");
        const cid = await rpc<string | null>("entrar_cliente", { p_whatsapp: b.whatsapp, p_nascimento: b.nascimento });
        if (!cid) return erro("nao_encontrado", 404);
        return json(await logarCliente(cid));
      }
      case "/cartao": {
        const cid = await rpc<string | null>("cliente_por_token", { p_token: String(b.token ?? "") });
        if (!cid) return erro("sem_cartao", 401);
        const { data: cfgAv } = await sb.from("config").select("avaliacao_url").limit(1).single();
        return json({ cartao: semId(await rpc("estado_cliente", { p_cliente: cid })), wallet: { google: googleAtivo(), apple: await appleAtivo(sb) },
          avaliacao_url: cfgAv?.avaliacao_url ?? null });
      }
      case "/wallet/google": {
        const cid = await rpc<string | null>("cliente_por_token", { p_token: String(b.token ?? "") });
        if (!cid) return erro("sem_cartao", 401);
        if (!googleAtivo()) return erro("wallet_indisponivel", 503);
        const e = await rpc<any>("estado_cliente", { p_cliente: cid });
        const url = await googleLinkSalvar(e);
        await rpc("marcar_google", { p_cliente: cid });
        return json({ url });
      }
      case "/wallet/apple": {
        const cid = await rpc<string | null>("cliente_por_token", { p_token: String(b.token ?? "") });
        if (!cid) return erro("sem_cartao", 401);
        if (!(await appleAtivo(sb))) return erro("wallet_indisponivel", 503);
        const e = await rpc<any>("estado_cliente", { p_cliente: cid });
        await sb.from("clientes").update({ apple_em: new Date().toISOString() }).eq("id", cid).is("apple_em", null);
        return json({ url: `${APPLE_WS}/pass/${encodeURIComponent(e.codigo)}?t=${await appleToken(sb, e.codigo)}` });
      }
      case "/toque": {
        const cid = await rpc<string | null>("cliente_por_token", { p_token: String(b.token ?? "") });
        if (!cid) return json({ status: "sem_cartao" });
        const via = b.via === "QR" ? "QR" : "NFC";
        const r = await rpc<any>("toque_por_tag", { p_tag: String(b.tag ?? ""), p_cliente: cid, p_via: via });
        sincronizar(cid, r.status);
        if (r.cliente) r.cliente = semId(r.cliente);
        // Pedido de avaliação no Google: na 2ª visita e depois só quando completa a cartela, até avaliar
        try { r.avaliacao = await rpc("avaliacao_pedir", { p_cliente: cid, p_status: r.status }); } catch { /* sem pedido */ }
        return json(r);
      }
      case "/avaliacao": {
        const cid = await rpc<string | null>("cliente_por_token", { p_token: String(b.token ?? "") });
        if (!cid) return erro("sem_cartao", 401);
        if (!["avaliar", "ja_avaliei", "agora_nao"].includes(b.acao)) return erro("acao_invalida");
        await rpc("avaliacao_resposta", { p_cliente: cid, p_acao: b.acao });
        return json({ ok: true });
      }

      // ---------- Caixa ----------
      case "/caixa/login": {
        const token = novoToken();
        const r = await rpc<any>("login_caixa", { p_caixa: String(b.caixa ?? ""), p_pin: String(b.pin ?? ""), p_token: token });
        if (r.erro) return erro(r.erro, 401);
        return json({ sessao: token, ...r });
      }
      case "/caixa/feed":
      case "/caixa/entregar":
      case "/caixa/aniversario":
      case "/caixa/buscar":
      case "/caixa/carimbar":
      case "/caixa/qr":
      case "/caixa/sair": {
        const s = await sessao(b.sessao);
        if (!s) return erro("sessao_expirada", 401);
        if (rota === "/caixa/feed") {
          return json({ caixa: s.caixa_id, atendente: s.atendente, toques: await rpc("feed_caixa", { p_caixa: s.caixa_id, p_desde: Number(b.desde) || 0 }) });
        }
        if (rota === "/caixa/entregar") {
          const r = await rpc<any>("entregar_premio", { p_cliente: b.cliente_id, p_caixa: s.caixa_id, p_atendente: s.atendente_id, p_via: "MANUAL" });
          sincronizar(b.cliente_id, r.status);
          return json(r);
        }
        if (rota === "/caixa/aniversario") {
          const r = await rpc<any>("liberar_aniversario", { p_cliente: b.cliente_id, p_caixa: s.caixa_id, p_atendente: s.atendente_id, p_acompanhantes: Number(b.acompanhantes) || 0, p_via: "MANUAL" });
          sincronizar(b.cliente_id, r.status);
          return json(r);
        }
        if (rota === "/caixa/buscar") {
          return json({ clientes: await rpc("buscar_clientes", { p_q: String(b.q ?? "") }) });
        }
        if (rota === "/caixa/carimbar") {
          const r = await rpc<any>("toque_caixa", { p_caixa: s.caixa_id, p_atendente: s.atendente_id, p_cliente: b.cliente_id, p_via: "MANUAL" });
          sincronizar(b.cliente_id, r.status);
          return json(r);
        }
        if (rota === "/caixa/qr") {
          const cid = await rpc<string | null>("cliente_por_codigo", { p_codigo: String(b.codigo ?? "") });
          if (!cid) return erro("cartao_nao_encontrado", 404);
          const r = await rpc<any>("toque_caixa", { p_caixa: s.caixa_id, p_atendente: s.atendente_id, p_cliente: cid, p_via: "QR" });
          sincronizar(cid, r.status);
          return json(r);
        }
        await sb.from("sessoes").delete().eq("token_hash", await rpc("_hash", { p: b.sessao }));
        return json({ ok: true });
      }

      // ---------- Painel do dono ----------
      case "/admin/login": {
        const token = novoToken();
        const r = await rpc<any>("login_admin", { p_senha: String(b.senha ?? ""), p_token: token });
        if (r.erro) return erro(r.erro, 401);
        return json({ sessao: token });
      }
      default: {
        if (!rota.startsWith("/admin/")) return erro("rota_inexistente", 404);
        const ok = typeof b.sessao === "string" && b.sessao.length >= 32 && await rpc<boolean>("sessao_admin", { p_token: b.sessao });
        if (!ok) return erro("sessao_expirada", 401);
        try {
          switch (rota) {
            case "/admin/resumo": {
              const ate = dataOk(b.ate) ? b.ate : hojeSP();
              const de = dataOk(b.de) ? b.de : new Date(Date.parse(ate) - 29 * 864e5).toISOString().slice(0, 10);
              return json({ de, ate, resumo: await rpc("painel_resumo", { p_de: de, p_ate: ate }) });
            }
            case "/admin/beneficios":
              return json({ beneficios: await rpc("painel_beneficios", { p_dia: dataOk(b.dia) ? b.dia : hojeSP() }) });
            case "/admin/lista":
              return json({ lista: await rpc("painel_lista", { p_tipo: String(b.tipo ?? "") }) });
            case "/admin/buscar":
              return json({ clientes: await rpc("painel_buscar", { p_q: String(b.q ?? "") }) });
            case "/admin/excluir-cliente":
              return json({ ok: await rpc("excluir_cliente", { p_codigo: String(b.codigo ?? "") }) });
            case "/admin/atendentes":
              return json({ atendentes: await rpc("painel_atendentes", {}) });
            case "/admin/atendente-novo":
              return json({ id: await rpc("criar_atendente", { p_nome: String(b.nome ?? ""), p_pin: String(b.pin ?? "") }) });
            case "/admin/atendente-status":
              await rpc("atendente_status", { p_id: b.id, p_ativo: !!b.ativo });
              return json({ ok: true });
            case "/admin/atendente-pin":
              await rpc("atendente_pin", { p_id: b.id, p_pin: String(b.pin ?? "") });
              return json({ ok: true });
            case "/admin/config":
              return json(await rpc("painel_config", {}));
            case "/admin/regras":
              await rpc("salvar_regras", { p: b.regras ?? {} });
              return json({ ok: true });
            case "/admin/aviso":
              await rpc("salvar_aviso", { p_tipo: String(b.tipo ?? ""), p_ativo: !!b.ativo, p_texto: String(b.texto ?? "") });
              return json({ ok: true });
            case "/admin/mensagem":
              return json(await rpc("criar_mensagem", { p_segmento: String(b.segmento ?? ""), p_texto: String(b.texto ?? ""), p_agendada: b.agendada_para || null }));
            case "/admin/mapa": {
              const m = await rpc<any>("painel_mapa", {});
              try { m.avaliacao_totem = await rpc("avaliacao_resumo", {}); } catch { /* sem resumo */ }
              return json(m);
            }
            case "/admin/mapa-config":
              await rpc("salvar_mapa_config", { p: b.config ?? {} });
              return json({ ok: true });
            case "/admin/mapa-atualizar":
              return json(await rpc("mapa_classificar", {}));
            case "/admin/aviso-decidir": {
              const r = await rpc<any>("decidir_aviso", { p_id: b.id, p_aprovar: !!b.aprovar, p_texto: b.texto ?? null });
              if (r.erro) return erro(r.erro);
              const enviados = b.aprovar ? await processarFila() : 0;
              return json({ ok: true, enviados });
            }
            case "/admin/senha":
              await rpc("definir_senha_admin", { p_senha: String(b.nova ?? "") });
              return json({ ok: true });
            case "/admin/sair":
              await sb.from("sessoes").delete().eq("token_hash", await rpc("_hash", { p: b.sessao }));
              return json({ ok: true });
            default:
              return erro("rota_inexistente", 404);
          }
        } catch (e) {
          const c = erroBanco(e);
          if (c) return erro(c);
          throw e;
        }
      }
    }
  } catch (e) {
    console.error(rota, e);
    return erro("erro_interno", 500);
  }
});

// ---------- Carteira da Apple: download do cartão e serviço web que o iPhone chama ----------
const PKPASS = { "Content-Type": "application/vnd.apple.pkpass", "Cache-Control": "no-store" };
async function clientePorCodigo(codigo: string) {
  const { data } = await sb.from("clientes").select("id,codigo,atualizado_em,excluido_em,wallet_aviso,wallet_aviso_em").eq("codigo", codigo).maybeSingle();
  return data && !data.excluido_em ? data : null;
}
async function autorizado(req: Request, codigo: string) {
  const h = req.headers.get("authorization") ?? "";
  return h === `ApplePass ${await appleToken(sb, codigo)}`;
}
async function rotaApple(req: Request, rota: string): Promise<Response> {
  const p = rota.split("/").filter(Boolean).map(decodeURIComponent); // ["apple", ...]
  // GET /apple/pass/{codigo}?t=token  → baixar o cartão pelo site
  if (p[1] === "pass" && req.method === "GET") {
    const codigo = p[2] ?? "", t = new URL(req.url).searchParams.get("t") ?? "";
    const c = await clientePorCodigo(codigo);
    if (!c || t !== (await appleToken(sb, codigo))) return new Response("Cartão não encontrado", { status: 404 });
    const e = await rpc<any>("estado_cliente", { p_cliente: c.id });
    return new Response(await applePass(sb, e, avisoAtual(c)), { headers: { ...PKPASS, "Content-Disposition": `attachment; filename="CartaoSchmitt.pkpass"` } });
  }
  // GET /apple/atualizar-todos?k=chave  → manda todos os iPhones buscarem a versão nova do cartão
  if (p[1] === "atualizar-todos" && req.method === "GET") {
    if (new URL(req.url).searchParams.get("k") !== (await appleToken(sb, "atualizar-todos"))) return new Response(null, { status: 401 });
    const { data } = await sb.from("apple_registros").select("cliente_id");
    const ids = [...new Set((data ?? []).map((r: any) => r.cliente_id))];
    for (const id of ids) {
      await sb.from("clientes").update({ atualizado_em: new Date().toISOString() }).eq("id", id);
      await appleAvisarMudanca(sb, id);
    }
    return json({ ok: true, cartoes: ids.length });
  }
  if (p[1] !== "v1") return new Response(null, { status: 404 });
  // POST /apple/v1/log
  if (p[2] === "log") { try { console.log("apple_log", JSON.stringify(await req.json())); } catch { /* */ } return new Response(null, { status: 200 }); }
  // /apple/v1/devices/{dev}/registrations/{tipo}[/{serial}]
  if (p[2] === "devices" && p[4] === "registrations" && p[5] === APPLE_TIPO) {
    const dev = p[3], serial = p[6];
    if (serial) {
      if (!(await autorizado(req, serial))) return new Response(null, { status: 401 });
      const c = await clientePorCodigo(serial); if (!c) return new Response(null, { status: 401 });
      if (req.method === "POST") {
        const b = await req.json().catch(() => ({}));
        if (!b.pushToken) return new Response(null, { status: 400 });
        const { data: ja } = await sb.from("apple_registros").select("device_id").eq("device_id", dev).eq("cliente_id", c.id).maybeSingle();
        await sb.from("apple_registros").upsert({ device_id: dev, push_token: b.pushToken, cliente_id: c.id });
        await sb.from("clientes").update({ apple_em: new Date().toISOString() }).eq("id", c.id).is("apple_em", null);
        return new Response(null, { status: ja ? 200 : 201 });
      }
      if (req.method === "DELETE") {
        await sb.from("apple_registros").delete().eq("device_id", dev).eq("cliente_id", c.id);
        return new Response(null, { status: 200 });
      }
      return new Response(null, { status: 405 });
    }
    if (req.method === "GET") {
      const desde = Number(new URL(req.url).searchParams.get("passesUpdatedSince") || 0);
      const { data } = await sb.from("apple_registros").select("clientes(codigo,atualizado_em)").eq("device_id", dev);
      const lista = (data ?? []).map((r: any) => r.clientes).filter((c: any) => c && Date.parse(c.atualizado_em) / 1000 > desde);
      if (!lista.length) return new Response(null, { status: 204 });
      const ultimo = Math.max(...lista.map((c: any) => Math.ceil(Date.parse(c.atualizado_em) / 1000)));
      return new Response(JSON.stringify({ serialNumbers: lista.map((c: any) => c.codigo), lastUpdated: String(ultimo) }), { headers: { "Content-Type": "application/json" } });
    }
    return new Response(null, { status: 405 });
  }
  // GET /apple/v1/passes/{tipo}/{serial}  → versão mais nova do cartão
  if (p[2] === "passes" && p[3] === APPLE_TIPO && p[4] && req.method === "GET") {
    const serial = p[4];
    if (!(await autorizado(req, serial))) return new Response(null, { status: 401 });
    const c = await clientePorCodigo(serial); if (!c) return new Response(null, { status: 401 });
    const e = await rpc<any>("estado_cliente", { p_cliente: c.id });
    return new Response(await applePass(sb, e, avisoAtual(c)), { headers: { ...PKPASS, "Last-Modified": new Date(c.atualizado_em).toUTCString() } });
  }
  return new Response(null, { status: 404 });
}

// Recado da Wallet fica no verso do cartão da Apple por 30 dias
// deno-lint-ignore no-explicit-any
function avisoAtual(c: any): string | undefined {
  return c?.wallet_aviso && Date.now() - Date.parse(c.wallet_aviso_em) < 30 * 864e5 ? c.wallet_aviso : undefined;
}

// ---------- Mapa do cliente: fila de avisos na Wallet ----------
// Só sai o que foi aprovado no painel (sumido) ou o pedido de avaliação quando ligado.
async function processarFila(): Promise<number> {
  const { data: fila } = await sb.from("wallet_avisos").select("id,cliente_id,texto")
    .eq("status", "aprovado").lte("enviar_apos", new Date().toISOString()).order("enviar_apos").limit(50);
  let n = 0;
  for (const w of fila ?? []) {
    try {
      const { data: c } = await sb.from("clientes").select("id,google_em,apple_em,ativo").eq("id", w.cliente_id).single();
      if (!c?.ativo || (!c.google_em && !c.apple_em)) {
        await sb.from("wallet_avisos").update({ status: "sem_wallet", motivo: "cliente sem o cartão na carteira do celular" }).eq("id", w.id);
        continue;
      }
      const agora = new Date().toISOString();
      await sb.from("clientes").update({ wallet_aviso: w.texto, wallet_aviso_em: agora, atualizado_em: agora }).eq("id", c.id);
      if (c.apple_em) await appleAvisarMudanca(sb, c.id);
      if (c.google_em && googleAtivo()) await googleAtualizar(await rpc<any>("estado_cliente", { p_cliente: c.id }), w.texto);
      await sb.from("wallet_avisos").update({ status: "enviado", enviado_em: agora }).eq("id", w.id);
      n++;
    } catch (err) {
      console.error("aviso_wallet", w.id, err);
      await sb.from("wallet_avisos").update({ status: "falhou", motivo: String((err as Error)?.message ?? err).slice(0, 200) }).eq("id", w.id);
    }
  }
  return n;
}

// GET /rotina?k=…  (de hora em hora pelo agendador do banco) e GET /mapa/semana?k=…  (fechamento dos sócios)
async function rotaChave(req: Request, rota: string): Promise<Response> {
  if (req.method !== "GET") return erro("metodo_invalido", 405);
  const k = new URL(req.url).searchParams.get("k") ?? "";
  const nome = rota === "/rotina" ? "rotina" : "semana";
  if (k.length < 40 || k !== (await appleToken(sb, nome))) return erro("chave_invalida", 401);
  if (rota === "/mapa/semana") {
    const s = await rpc<any>("mapa_semana", {});
    return json({ ...s, texto: textoSemana(s) });
  }
  const hora = new Date(Date.now() - 3 * 3600e3).getUTCHours();
  const { data: cfg } = await sb.from("config").select("mapa_rodou_em").single();
  let mapa = null;
  if (hora >= 5 && cfg?.mapa_rodou_em !== hojeSP()) mapa = await rpc("mapa_classificar", {});
  const avaliacoes = await rpc<number>("mapa_avaliacoes", {});
  const enviados = await processarFila();
  return json({ ok: true, mapa, avaliacoes, enviados });
}

// deno-lint-ignore no-explicit-any
function textoSemana(s: any): string {
  const g = s.grupos ?? {};
  const nomes = (l: string[]) => l.length ? l.slice(0, 8).map((x) => x.split(" ").slice(0, 2).join(" ")).join(", ") + (l.length > 8 ? ` e mais ${l.length - 8}` : "") : "";
  const linhas = ["*Cartão Schmitt*", `VIP ${g.vip ?? 0}, frequentes ${g.frequente ?? 0}, ocasionais ${g.ocasional ?? 0}, novos ${g.novo ?? 0}, em risco ${g.risco ?? 0}, sumidos ${g.sumido ?? 0}`];
  if (s.vip.length) linhas.push(`Viraram VIP (${s.vip.length}): ${nomes(s.vip)}`);
  if (s.risco.length) linhas.push(`Entraram em risco (${s.risco.length}): ${nomes(s.risco)}`);
  if (s.sumido.length) linhas.push(`Sumiram (${s.sumido.length}): ${nomes(s.sumido)}`);
  if (!s.vip.length && !s.risco.length && !s.sumido.length) linhas.push("Sem mudanças de VIP, risco ou sumidos na semana.");
  if (s.avisos_pendentes) linhas.push(`${s.avisos_pendentes} aviso${s.avisos_pendentes > 1 ? "s" : ""} de "sentimos sua falta" esperando aprovação no painel.`);
  return linhas.join("\n");
}

// ---------- Sistema do restaurante (caixa do almoço) ----------
// Chave no cabeçalho X-Chave. Busca cliente pelo nome para o almoço grátis, dá baixa no prêmio e conta o dia por caixa.
const ATENDENTE_RESTAURANTE = "4b19a235-797d-4bee-a493-23ab34e86d70"; // atendente "Sistema do restaurante" (sem PIN utilizável)
async function rotaRestaurante(req: Request, rota: string): Promise<Response> {
  const k = req.headers.get("x-chave") ?? "";
  if (k.length < 40 || k !== (await appleToken(sb, "restaurante"))) return erro("chave_invalida", 401);
  const url = new URL(req.url);
  if (rota === "/restaurante/buscar") {
    const q = String(url.searchParams.get("q") ?? "").trim().replace(/[%_]/g, "");
    if (q.length < 3) return json({ clientes: [] });
    const { data } = await sb.from("clientes").select("id,codigo,nome,whatsapp,carimbos").eq("ativo", true).is("excluido_em", null)
      .ilike("nome", `%${q.split(/\s+/).join("%")}%`).order("nome").limit(8);
    const out = [];
    for (const c of data ?? []) {
      const e = await rpc<any>("estado_cliente", { p_cliente: c.id });
      out.push({ id: c.id, codigo: c.codigo, nome: c.nome, final: String(c.whatsapp ?? "").slice(-4), carimbos: c.carimbos, meta: e.meta,
        premio: e.premio ? { vence_em: e.premio.vence_em, pode_usar_hoje: e.premio.pode_usar_hoje, valor: e.premio.valor } : null,
        usou_hoje: !!(e.hoje && e.hoje.tipo && e.hoje.tipo !== "carimbo") });
    }
    return json({ clientes: out });
  }
  if (rota === "/restaurante/usar" && req.method === "POST") {
    const b = await req.json().catch(() => ({}));
    const caixa = ["CX1", "CX2"].includes(b.caixa) ? b.caixa : "CX1";
    const r = await rpc<any>("entregar_premio", { p_cliente: b.cliente_id, p_caixa: caixa, p_atendente: ATENDENTE_RESTAURANTE, p_via: "MANUAL" });
    sincronizar(b.cliente_id, r.status);
    return json(r);
  }
  if (rota === "/restaurante/dia") {
    const dia = dataOk(url.searchParams.get("data")) ? url.searchParams.get("data")! : hojeSP();
    const { data: vs } = await sb.from("visitas").select("caixa_id,tipo,qtd").eq("dia", dia);
    const caixas: Record<string, { carimbos: number; cadastros: number; premios: number; aniversarios: number }> = {};
    for (const v of vs ?? []) {
      const c = (caixas[v.caixa_id || "?"] ??= { carimbos: 0, cadastros: 0, premios: 0, aniversarios: 0 });
      if (v.tipo === "carimbo") { if (v.qtd > 0) c.carimbos++; else c.cadastros++; }
      else if (/premio/.test(v.tipo)) c.premios++;
      else if (/aniv/.test(v.tipo)) c.aniversarios++;
    }
    const ini = new Date(dia + "T03:00:00Z").toISOString(), fim = new Date(Date.parse(dia + "T03:00:00Z") + 864e5).toISOString();
    const { count: cad } = await sb.from("clientes").select("id", { count: "exact", head: true }).gte("criado_em", ini).lt("criado_em", fim);
    const { count: tot } = await sb.from("clientes").select("id", { count: "exact", head: true }).eq("ativo", true).is("excluido_em", null);
    return json({ data: dia, caixas, cadastros_dia: cad ?? 0, clientes_total: tot ?? 0 });
  }
  return erro("rota_inexistente", 404);
}
