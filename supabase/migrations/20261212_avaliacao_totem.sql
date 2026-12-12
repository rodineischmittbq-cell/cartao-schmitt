-- Pedido de avaliação no Google pela tela do totem
-- Regra (combinada com o Rodinei em 12/12/2026):
--   * pede na 2ª visita (ou na primeira visita pelo totem depois disso, para quem já era cliente);
--   * quem toca em "Avaliar no Google" ou "Já avaliei" não recebe mais o pedido;
--   * quem não avaliou recebe de novo só quando completa uma cartela (uma vez por cartela);
--   * não dá carimbo nem prêmio pela avaliação.

alter table clientes
  add column if not exists avaliou_em timestamptz,          -- tocou em "Avaliar no Google" ou "Já avaliei"
  add column if not exists avaliacao_totem_em timestamptz,  -- último pedido mostrado no totem
  add column if not exists avaliacao_cartelas integer not null default 0; -- nº de prêmios na última vez que pediu na cartela

create table if not exists avaliacao_eventos (
  id bigint generated always as identity primary key,
  cliente_id uuid not null references clientes(id) on delete cascade,
  evento text not null check (evento in ('pedido','avaliar','ja_avaliei','agora_nao')),
  momento text not null check (momento in ('segunda_visita','cartela','cartao')),
  criado_em timestamptz not null default now()
);
create index if not exists avaliacao_eventos_cliente on avaliacao_eventos(cliente_id, criado_em desc);
alter table avaliacao_eventos enable row level security;
revoke all on avaliacao_eventos from anon, authenticated;

update config set avaliacao_url = 'https://search.google.com/local/writereview?placeid=ChIJhUyYUZhH35QRAtXn9TxtEGo'
where coalesce(avaliacao_url, '') = '';

-- Decide, depois do toque, se a tela mostra o pedido
create or replace function avaliacao_pedir(p_cliente uuid, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare cfg record; c record; nvis int; npre int; momento text;
begin
  select * into cfg from config;
  if coalesce(cfg.avaliacao_url, '') !~ '^https://' then return null; end if;
  select * into c from clientes where id = p_cliente and ativo for update;
  if not found or c.avaliou_em is not null then return null; end if;
  if p_status = 'cartela_completa' then
    select count(*) into npre from premios where cliente_id = c.id;
    if npre > c.avaliacao_cartelas then momento := 'cartela'; end if;
  elsif p_status = 'carimbado' and c.avaliacao_totem_em is null then
    select count(*) into nvis from visitas where cliente_id = c.id;
    if nvis >= 2 then momento := 'segunda_visita'; end if;
  end if;
  if momento is null then return null; end if;
  update clientes set avaliacao_totem_em = now(),
    avaliacao_cartelas = case when momento = 'cartela' then npre else avaliacao_cartelas end
  where id = c.id;
  insert into avaliacao_eventos(cliente_id, evento, momento) values (c.id, 'pedido', momento);
  return jsonb_build_object('pedir', true, 'url', cfg.avaliacao_url, 'momento', momento);
end $$;

-- Guarda o que o cliente tocou (no totem ou no link fixo do cartão)
create or replace function avaliacao_resposta(p_cliente uuid, p_acao text)
returns void language plpgsql security definer set search_path = public as $$
declare ult record; mom text;
begin
  if p_acao not in ('avaliar','ja_avaliei','agora_nao') then raise exception 'acao_invalida'; end if;
  select * into ult from avaliacao_eventos where cliente_id = p_cliente order by criado_em desc limit 1;
  -- resposta ao pedido do totem feito há pouco; fora disso é o link fixo do cartão
  mom := case when ult.evento = 'pedido' and ult.criado_em > now() - interval '2 hours' then ult.momento else 'cartao' end;
  if ult.evento = p_acao and ult.criado_em > now() - interval '1 minute' then return; end if; -- toque repetido
  insert into avaliacao_eventos(cliente_id, evento, momento) values (p_cliente, p_acao, mom);
  if p_acao in ('avaliar','ja_avaliei') then
    update clientes set avaliou_em = coalesce(avaliou_em, now()) where id = p_cliente;
  end if;
end $$;

-- Números para o painel
create or replace function avaliacao_resumo()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'desde', (select min(criado_em) from avaliacao_eventos),
    'pedidos', (select count(distinct cliente_id) from avaliacao_eventos where evento = 'pedido'),
    'avaliar', (select count(distinct cliente_id) from avaliacao_eventos where evento = 'avaliar'),
    'ja_avaliei', (select count(distinct cliente_id) from avaliacao_eventos where evento = 'ja_avaliei'),
    'agora_nao', (select count(distinct cliente_id) from avaliacao_eventos where evento = 'agora_nao'),
    'avaliar_30d', (select count(distinct cliente_id) from avaliacao_eventos where evento = 'avaliar' and criado_em > now() - interval '30 days'))
$$;

-- O aviso de avaliação pelo Wallet (desligado) também não pede para quem já avaliou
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
  where c.ativo and c.avaliacao_pedida_em is null and c.avaliou_em is null
    and t.terceira > now() - interval '2 days'   -- só visitas recentes: ligar a função não dispara para a base antiga
    and not exists (select 1 from wallet_avisos w where w.cliente_id = c.id and w.tipo = 'avaliacao');
  get diagnostics n = row_count;
  update clientes c set avaliacao_pedida_em = now()
  from wallet_avisos w where w.cliente_id = c.id and w.tipo = 'avaliacao' and c.avaliacao_pedida_em is null;
  return n;
end $$;

revoke execute on function avaliacao_pedir(uuid, text), avaliacao_resposta(uuid, text), avaliacao_resumo(), mapa_avaliacoes()
  from public, anon, authenticated;
