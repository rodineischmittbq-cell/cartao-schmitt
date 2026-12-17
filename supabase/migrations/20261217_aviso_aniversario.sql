-- Lembrete de aniversário pela Wallet: 5 dias antes, às 10h, uma vez por ano.
-- Roda de hora em hora junto com mapa_avaliacoes() (chamada pela rotina /rotina).
alter table wallet_avisos drop constraint if exists wallet_avisos_tipo_check;
alter table wallet_avisos add constraint wallet_avisos_tipo_check check (tipo in ('sumido','avaliacao','aniversario'));
alter table config add column if not exists niver_aviso_ativo boolean not null default true,
  add column if not exists niver_aviso_dias int not null default 5,
  add column if not exists niver_aviso_texto text not null default '{abre} De {de} a {ate}, venha almoçar com 4 amigos e o seu almoço é por nossa conta. Traga um documento com foto.';

-- dia em que o almoço abre (sábado fechado; recesso de fim de ano 24/12 a 04/01)
create or replace function public.dia_aberto(d date) returns boolean language sql immutable as $$
  select extract(dow from d) <> 6
     and not ((extract(month from d) = 12 and extract(day from d) >= 24) or (extract(month from d) = 1 and extract(day from d) <= 4));
$$;

create or replace function public.mapa_aniversarios() returns integer
language plpgsql security definer set search_path to 'public' as $$
declare cfg record; hoje date := (now() at time zone 'America/Sao_Paulo')::date; n int := 0;
begin
  select * into cfg from config;
  if not cfg.niver_aviso_ativo then return 0; end if;
  insert into wallet_avisos(cliente_id, tipo, texto, status, enviar_apos)
  select c.id, 'aniversario',
    replace(replace(replace(replace(cfg.niver_aviso_texto,
      '{abre}', case when greatest(a.aniv - cfg.niver_aviso_dias, hoje) = a.aniv then 'Feliz aniversário, {nome}!' else '{nome}, seu aniversário está chegando!' end),
      '{nome}', split_part(c.nome, ' ', 1)), '{de}', to_char(j.de, 'DD/MM')), '{ate}', to_char(j.ate, 'DD/MM')),
    'aprovado',
    (greatest(a.aniv - cfg.niver_aviso_dias, hoje) + time '10:00') at time zone 'America/Sao_Paulo'
  from clientes c
  cross join lateral (
    select case when x.d >= hoje - cfg.niver_janela_dias then x.d else x.prox end aniv from (
      select make_date(extract(year from hoje)::int, extract(month from c.nascimento)::int,
               least(extract(day from c.nascimento)::int, case when extract(month from c.nascimento) = 2 then 28 else 31 end)) d,
             make_date(extract(year from hoje)::int + 1, extract(month from c.nascimento)::int,
               least(extract(day from c.nascimento)::int, case when extract(month from c.nascimento) = 2 then 28 else 31 end)) prox) x
  ) a
  cross join lateral (
    select min(g::date) de, max(g::date) ate
    from generate_series(a.aniv - cfg.niver_janela_dias, a.aniv + cfg.niver_janela_dias, interval '1 day') g
    where dia_aberto(g::date) and g::date >= hoje
  ) j
  where c.ativo and c.excluido_em is null and c.nascimento is not null
    and hoje between a.aniv - cfg.niver_aviso_dias and a.aniv
    and j.de is not null
    and coalesce(c.niver_usado_ano, 0) <> extract(year from a.aniv)::int
    and (c.criado_em at time zone 'America/Sao_Paulo')::date < hoje
    and not exists (select 1 from wallet_avisos w where w.cliente_id = c.id and w.tipo = 'aniversario' and w.criado_em > now() - interval '300 days');
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.mapa_aniversarios() from public, anon, authenticated;

-- mapa_avaliacoes() passa a chamar mapa_aniversarios() no início
-- (begin perform mapa_aniversarios(); exception when others then null; end;)
