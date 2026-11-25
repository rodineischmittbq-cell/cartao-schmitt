-- Mapa do cliente: grupos diários, avisos para aprovar, avaliação no Google (desligada) e aceite para anúncios na Meta

alter table config
  add column if not exists mapa jsonb not null default
    '{"novo_dias":30,"janela_dias":30,"vip_min":8,"freq_min":4,"ocasional_min":1,"habito_visitas":4,"habito_janela":30,"risco_dias":14,"sumido_dias":21,"sumido_intervalo":30}',
  add column if not exists sumido_texto text not null default
    'Sentimos sua falta, {nome}! Faz um tempinho que você não almoça com a gente. Vem matar a saudade, seu cartão está te esperando.',
  add column if not exists avaliacao_ativo boolean not null default false,
  add column if not exists avaliacao_url text,
  add column if not exists avaliacao_horas integer not null default 3,
  add column if not exists avaliacao_texto text not null default
    'Obrigado por almoçar com a gente, {nome}! Conta pra gente como foi? Sua avaliação no Google ajuda muito: {link}',
  add column if not exists mapa_rodou_em date;

alter table clientes
  add column if not exists grupo text,
  add column if not exists grupo_desde date,
  add column if not exists meta_ads_aceite_em timestamptz,
  add column if not exists avaliacao_pedida_em timestamptz,
  add column if not exists wallet_aviso text,
  add column if not exists wallet_aviso_em timestamptz;

create table if not exists grupos_dia (
  dia date not null,
  cliente_id uuid not null references clientes(id) on delete cascade,
  grupo text not null,
  primary key (dia, cliente_id)
);

create table if not exists wallet_avisos (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references clientes(id) on delete cascade,
  tipo text not null check (tipo in ('sumido','avaliacao')),
  texto text not null,
  status text not null default 'pendente' check (status in ('pendente','aprovado','descartado','enviado','sem_wallet','falhou')),
  motivo text,
  criado_em timestamptz not null default now(),
  decidido_em timestamptz,
  enviar_apos timestamptz,
  enviado_em timestamptz
);
create index if not exists wallet_avisos_cliente on wallet_avisos(cliente_id, tipo, criado_em desc);
create index if not exists wallet_avisos_fila on wallet_avisos(status, enviar_apos);
create index if not exists visitas_cliente_dia on visitas(cliente_id, dia);

alter table grupos_dia enable row level security;
alter table wallet_avisos enable row level security;
revoke all on grupos_dia, wallet_avisos from anon, authenticated;

-- ---------- Classificação ----------
-- Ordem: Sumido, Em risco, VIP, Novo, Frequente, Ocasional, Inativo
create or replace function mapa_grupos(p_hoje date)
returns table(cliente_id uuid, grupo text)
language sql stable security definer set search_path = public as $$
  with cfg as (select mapa m from config),
  base as (
    select c.id, c.ultima_visita, (c.criado_em at time zone 'America/Sao_Paulo')::date criado,
      (select count(*) from visitas v where v.cliente_id = c.id and v.dia > p_hoje - (select (m->>'janela_dias')::int from cfg) and v.dia <= p_hoje) v30,
      (select count(*) from visitas v where v.cliente_id = c.id and c.ultima_visita is not null
         and v.dia > c.ultima_visita - (select (m->>'habito_janela')::int from cfg) and v.dia <= c.ultima_visita) habito
    from clientes c where c.ativo and c.excluido_em is null
  )
  select b.id,
    case
      when b.habito >= (m->>'habito_visitas')::int and p_hoje - b.ultima_visita >= (m->>'sumido_dias')::int then 'sumido'
      when b.habito >= (m->>'habito_visitas')::int and p_hoje - b.ultima_visita >= (m->>'risco_dias')::int then 'risco'
      when b.v30 >= (m->>'vip_min')::int then 'vip'
      when p_hoje - b.criado < (m->>'novo_dias')::int then 'novo'
      when b.v30 >= (m->>'freq_min')::int then 'frequente'
      when b.v30 >= (m->>'ocasional_min')::int then 'ocasional'
      else 'inativo'
    end
  from base b, cfg
$$;

create or replace function mapa_classificar(p_hoje date default (now() at time zone 'America/Sao_Paulo')::date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare cfg record; n_avisos int := 0;
begin
  select * into cfg from config;
  create temp table _g on commit drop as select * from mapa_grupos(p_hoje);

  update clientes c set grupo = g.grupo,
    grupo_desde = case when c.grupo is distinct from g.grupo then p_hoje else c.grupo_desde end
  from _g g where g.cliente_id = c.id;

  insert into grupos_dia(dia, cliente_id, grupo) select p_hoje, cliente_id, grupo from _g
  on conflict (dia, cliente_id) do update set grupo = excluded.grupo;

  -- quem voltou: aviso de sumido que ainda esperava aprovação perde o sentido
  update wallet_avisos w set status = 'descartado', motivo = 'voltou', decidido_em = now()
  from _g g where w.cliente_id = g.cliente_id and w.tipo = 'sumido' and w.status = 'pendente' and g.grupo <> 'sumido';

  -- novos avisos de sumido para aprovar (no máximo 1 a cada N dias por cliente, contando qualquer aviso criado)
  insert into wallet_avisos(cliente_id, tipo, texto)
  select c.id, 'sumido', replace(cfg.sumido_texto, '{nome}', split_part(c.nome, ' ', 1))
  from _g g join clientes c on c.id = g.cliente_id
  where g.grupo = 'sumido'
    and not exists (select 1 from wallet_avisos w where w.cliente_id = c.id and w.tipo = 'sumido'
                    and (w.status in ('pendente','aprovado')
                         or coalesce(w.enviado_em, w.decidido_em, w.criado_em) > now() - make_interval(days => (cfg.mapa->>'sumido_intervalo')::int)));
  get diagnostics n_avisos = row_count;

  update config set mapa_rodou_em = p_hoje where id;
  return jsonb_build_object('dia', p_hoje, 'clientes', (select count(*) from _g), 'avisos_novos', n_avisos);
end $$;

-- Pedido de avaliação: algumas horas depois da 3ª visita, uma vez por cliente (só quando ligado)
create or replace function mapa_avaliacoes()
returns int language plpgsql security definer set search_path = public as $$
declare cfg record; n int := 0;
begin
  select * into cfg from config;
  if not cfg.avaliacao_ativo or coalesce(cfg.avaliacao_url, '') !~ '^https://' then return 0; end if;
  insert into wallet_avisos(cliente_id, tipo, texto, status, enviar_apos)
  select c.id, 'avaliacao',
    replace(replace(cfg.avaliacao_texto, '{nome}', split_part(c.nome, ' ', 1)), '{link}', cfg.avaliacao_url),
    'aprovado', t.terceira + make_interval(hours => cfg.avaliacao_horas)
  from clientes c
  cross join lateral (select v.criado_em terceira from visitas v where v.cliente_id = c.id order by v.criado_em offset 2 limit 1) t
  where c.ativo and c.avaliacao_pedida_em is null
    and t.terceira > now() - interval '2 days'   -- só visitas recentes: ligar a função não dispara para a base antiga
    and not exists (select 1 from wallet_avisos w where w.cliente_id = c.id and w.tipo = 'avaliacao');
  get diagnostics n = row_count;
  update clientes c set avaliacao_pedida_em = now()
  from wallet_avisos w where w.cliente_id = c.id and w.tipo = 'avaliacao' and c.avaliacao_pedida_em is null;
  return n;
end $$;

-- ---------- Painel ----------
create or replace function painel_mapa()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare hoje date := (now() at time zone 'America/Sao_Paulo')::date; seg date; cfg record; ref date;
begin
  select * into cfg from config;
  seg := hoje - ((extract(isodow from hoje)::int) - 1);
  select max(dia) into ref from grupos_dia where dia <= hoje - 7;
  return jsonb_build_object(
    'hoje', hoje, 'atualizado', cfg.mapa_rodou_em, 'comparado_com', ref,
    'grupos', (select coalesce(jsonb_object_agg(grupo, n), '{}') from (select grupo, count(*) n from clientes where ativo and excluido_em is null and grupo is not null group by grupo) a),
    'semana_passada', case when ref is null then null else (select coalesce(jsonb_object_agg(grupo, n), '{}') from (select grupo, count(*) n from grupos_dia where dia = ref group by grupo) b) end,
    'clientes', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', c.id, 'codigo', c.codigo, 'nome', c.nome, 'whatsapp', c.whatsapp, 'grupo', c.grupo, 'desde', c.grupo_desde,
        'ultima', c.ultima_visita,
        'mes', (select count(*) from visitas v where v.cliente_id = c.id and v.dia >= date_trunc('month', hoje)::date),
        'total', (select count(*) from visitas v where v.cliente_id = c.id)) order by c.ultima_visita desc nulls last), '[]')
      from clientes c where c.ativo and c.excluido_em is null),
    'aniversariantes', (select coalesce(jsonb_agg(x order by x->>'dia'), '[]') from (
        select jsonb_build_object('codigo', c.codigo, 'nome', c.nome, 'whatsapp', c.whatsapp, 'grupo', c.grupo,
          'dia', to_char(b.d, 'YYYY-MM-DD'), 'usou', c.niver_usado_ano = extract(year from b.d)::int) x
        from clientes c cross join lateral (select make_date(extract(year from seg)::int, extract(month from c.nascimento)::int,
              least(extract(day from c.nascimento)::int, case when extract(month from c.nascimento) = 2 then 28 else 31 end)) d0) a
        cross join lateral (select case when a.d0 < seg then (a.d0 + interval '1 year')::date else a.d0 end d) b
        where c.ativo and c.excluido_em is null and c.nascimento is not null and b.d between seg and seg + 6) s),
    'avisos', (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'tipo', w.tipo, 'texto', w.texto, 'status', w.status, 'motivo', w.motivo,
        'criado', w.criado_em, 'enviado', w.enviado_em, 'nome', c.nome, 'codigo', c.codigo, 'whatsapp', c.whatsapp,
        'ultima', c.ultima_visita,
        'wallet', c.google_em is not null or c.apple_em is not null) order by w.criado_em desc), '[]')
      from (select * from wallet_avisos where status in ('pendente','aprovado') or criado_em > now() - interval '30 days' order by criado_em desc limit 300) w
      join clientes c on c.id = w.cliente_id),
    'config', jsonb_build_object('mapa', cfg.mapa, 'sumido_texto', cfg.sumido_texto, 'avaliacao_ativo', cfg.avaliacao_ativo,
        'avaliacao_url', cfg.avaliacao_url, 'avaliacao_horas', cfg.avaliacao_horas, 'avaliacao_texto', cfg.avaliacao_texto)
  );
end $$;

create or replace function salvar_mapa_config(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare m jsonb; k text; v int;
begin
  select mapa into m from config;
  if p ? 'mapa' then
    foreach k in array array['novo_dias','janela_dias','vip_min','freq_min','ocasional_min','habito_visitas','habito_janela','risco_dias','sumido_dias','sumido_intervalo'] loop
      if p->'mapa' ? k then
        v := (p->'mapa'->>k)::int;
        if v not between 1 and 365 then raise exception 'regra_invalida'; end if;
        m := jsonb_set(m, array[k], to_jsonb(v));
      end if;
    end loop;
    if (m->>'vip_min')::int <= (m->>'freq_min')::int or (m->>'freq_min')::int <= (m->>'ocasional_min')::int
       or (m->>'sumido_dias')::int <= (m->>'risco_dias')::int then raise exception 'regra_invalida'; end if;
  end if;
  update config set mapa = m,
    sumido_texto = coalesce(nullif(trim(p->>'sumido_texto'), ''), sumido_texto),
    avaliacao_ativo = coalesce((p->>'avaliacao_ativo')::boolean, avaliacao_ativo),
    avaliacao_url = case when p ? 'avaliacao_url' then nullif(trim(p->>'avaliacao_url'), '') else avaliacao_url end,
    avaliacao_horas = coalesce((p->>'avaliacao_horas')::int, avaliacao_horas),
    avaliacao_texto = coalesce(nullif(trim(p->>'avaliacao_texto'), ''), avaliacao_texto),
    atualizado_em = now()
  where id;
  if (select avaliacao_horas from config) not between 1 and 48
     or length((select sumido_texto from config)) > 200 or length((select avaliacao_texto from config)) > 300
     or ((select avaliacao_ativo from config) and coalesce((select avaliacao_url from config), '') !~ '^https://') then
    raise exception 'regra_invalida';
  end if;
end $$;

create or replace function decidir_aviso(p_id uuid, p_aprovar boolean, p_texto text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare w record;
begin
  select * into w from wallet_avisos where id = p_id for update;
  if not found or w.status <> 'pendente' then return jsonb_build_object('erro', 'aviso_indisponivel'); end if;
  if p_aprovar then
    update wallet_avisos set status = 'aprovado', decidido_em = now(), enviar_apos = now(),
      texto = coalesce(nullif(left(trim(p_texto), 200), ''), texto) where id = p_id;
  else
    update wallet_avisos set status = 'descartado', motivo = 'descartado no painel', decidido_em = now() where id = p_id;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Lista semanal para o fechamento dos sócios
create or replace function mapa_semana(p_hoje date default (now() at time zone 'America/Sao_Paulo')::date)
returns jsonb language sql stable security definer set search_path = public as $$
  with mudou as (
    select c.nome, c.grupo from clientes c
    where c.ativo and c.excluido_em is null and c.grupo in ('vip','risco','sumido') and c.grupo_desde > p_hoje - 7
      and exists (select 1 from grupos_dia g where g.cliente_id = c.id and g.dia < c.grupo_desde)
  )
  select jsonb_build_object(
    'de', p_hoje - 7, 'ate', p_hoje - 1,
    'grupos', (select coalesce(jsonb_object_agg(grupo, n), '{}') from (select grupo, count(*) n from clientes where ativo and excluido_em is null and grupo is not null group by grupo) a),
    'vip', (select coalesce(jsonb_agg(nome order by nome), '[]') from mudou where grupo = 'vip'),
    'risco', (select coalesce(jsonb_agg(nome order by nome), '[]') from mudou where grupo = 'risco'),
    'sumido', (select coalesce(jsonb_agg(nome order by nome), '[]') from mudou where grupo = 'sumido'),
    'avisos_pendentes', (select count(*) from wallet_avisos where status = 'pendente'))
$$;

-- Cadastro com aceite opcional para anúncios
create or replace function marcar_meta_ads(p_cliente uuid, p_aceite boolean)
returns void language sql security definer set search_path = public as $$
  update clientes set meta_ads_aceite_em = case when p_aceite then coalesce(meta_ads_aceite_em, now()) else null end where id = p_cliente
$$;

revoke execute on function mapa_grupos(date), mapa_classificar(date), mapa_avaliacoes(), painel_mapa(), salvar_mapa_config(jsonb),
  decidir_aviso(uuid, boolean, text), mapa_semana(date), marcar_meta_ads(uuid, boolean) from public, anon, authenticated;

-- O cartão passa a levar o grupo (o caixa mostra a marca VIP)
create or replace function public.estado_cliente(p_cliente uuid, p_agora timestamp with time zone default now())
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare
  c record; cfg record; l record; p record; v record; n record;
  pode boolean;
begin
  select * into cfg from config;
  select * into l from _local(p_agora);
  select * into c from clientes where id = p_cliente;
  if not found then return jsonb_build_object('erro','cliente_nao_encontrado'); end if;

  select * into p from premios
   where cliente_id = c.id and usado_em is null and vence_em >= l.dia
   order by vence_em limit 1;
  pode := p.id is not null and l.dow = any(cfg.dias_uso_premio) and p.ganho_em < l.dia;

  select * into n from _janela_niver(c.nascimento, l.dia, cfg.niver_janela_dias);
  select * into v from visitas where cliente_id = c.id and dia = l.dia;

  return jsonb_build_object(
    'id', c.id, 'codigo', c.codigo, 'nome', c.nome,
    'carimbos', c.carimbos, 'meta', cfg.meta, 'faltam', cfg.meta - c.carimbos,
    'grupo', c.grupo,
    'premio', case when p.id is null then null else jsonb_build_object(
        'id', p.id, 'ganho_em', p.ganho_em, 'vence_em', p.vence_em,
        'valor', cfg.teto_premio, 'pode_usar_hoje', pode) end,
    'aniversario', case when n.aniversario is null then null else jsonb_build_object(
        'aniversario', n.aniversario, 'de', n.de, 'ate', n.ate,
        'acompanhantes', cfg.niver_acompanhantes,
        'valor', (cfg.preco_livre ->> l.dow::text)::numeric,
        'disponivel', coalesce(c.niver_usado_ano, 0) <> extract(year from n.aniversario)::int) end,
    'hoje', case when v.id is null then null else jsonb_build_object(
        'tipo', v.tipo, 'hora', to_char(v.hora,'HH24:MI'), 'caixa', v.caixa_id, 'qtd', v.qtd) end
  );
end $function$;


-- Agendador: de hora em hora chama a rotina (classifica 1x por dia a partir das 5h, envia avisos aprovados)
create extension if not exists pg_cron;
create or replace function chamar_rotina_fidelidade()
returns bigint language sql security definer set search_path = public, extensions as $$
  select net.http_get('https://mmscztzgsckxbjjnewup.supabase.co/functions/v1/api/rotina?k=' ||
    (select left(encode(extensions.hmac('pass:rotina', segredo, 'sha256'), 'hex'), 40) from apple_conf where id),
    timeout_milliseconds := 60000)
$$;
revoke execute on function chamar_rotina_fidelidade() from public, anon, authenticated;
select cron.schedule('fidelidade-rotina', '7 * * * *', 'select public.chamar_rotina_fidelidade()');
