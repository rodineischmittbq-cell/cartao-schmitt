-- No dia do cadastro, os 2 carimbos de presente já contam o almoço daquele dia:
-- o toque no totem registra a visita (para o Mapa do cliente), mas não soma carimbo.
create or replace function public.registrar_toque(p_cliente uuid, p_caixa text, p_via text default 'NFC'::text, p_agora timestamp with time zone default now())
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare
  cfg record; l record; c record; v record; q int; novo int; pid uuid; status text := 'carimbado';
begin
  select * into cfg from config;
  select * into l from _local(p_agora);
  if not exists (select 1 from caixas where id = p_caixa and ativo) then
    return jsonb_build_object('status','caixa_invalido'); end if;
  select * into c from clientes where id = p_cliente and ativo for update;
  if not found then return jsonb_build_object('status','cliente_nao_encontrado'); end if;

  if l.dow = 6 or l.hora < cfg.janela_ini or l.hora > cfg.janela_fim then
    return jsonb_build_object('status','fora_do_horario') || jsonb_build_object('cliente', estado_cliente(c.id, p_agora));
  end if;

  select * into v from visitas where cliente_id = c.id and dia = l.dia;
  if found then
    return jsonb_build_object('status','ja_registrado_hoje','cliente', estado_cliente(c.id, p_agora));
  end if;

  -- cadastro feito hoje: os carimbos de presente já valem pelo almoço de hoje
  if (c.criado_em at time zone 'America/Sao_Paulo')::date = l.dia then
    insert into visitas(cliente_id, dia, hora, caixa_id, via, tipo, qtd, carimbos_antes, carimbos_depois)
    values (c.id, l.dia, l.hora, p_caixa, p_via, 'carimbo', 0, c.carimbos, c.carimbos);
    update clientes set ultima_visita = l.dia where id = c.id;
    return jsonb_build_object('status','cadastro_hoje','cliente', estado_cliente(c.id, p_agora));
  end if;

  q := case when cfg.dia_dobro is not null and l.dow = cfg.dia_dobro then 2 else 1 end;
  novo := c.carimbos + q;
  if novo >= cfg.meta then
    insert into premios(cliente_id, ganho_em, vence_em)
    values (c.id, l.dia, l.dia + cfg.validade_dias) returning id into pid;
    novo := novo - cfg.meta;
    status := 'cartela_completa';
  end if;

  insert into visitas(cliente_id, dia, hora, caixa_id, via, tipo, qtd, carimbos_antes, carimbos_depois, premio_gerado_id)
  values (c.id, l.dia, l.hora, p_caixa, p_via, 'carimbo', q, c.carimbos, novo, pid);
  update clientes set carimbos = novo, ultima_visita = l.dia where id = c.id;

  return jsonb_build_object('status', status, 'qtd', q, 'dobro', q = 2, 'cliente', estado_cliente(c.id, p_agora));
end $function$;

-- toque_caixa: o caixa também registra quem atendeu na visita do dia do cadastro
create or replace function public.toque_caixa(p_caixa text, p_atendente uuid, p_cliente uuid, p_via text, p_agora timestamp with time zone default now())
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare r jsonb;
begin
  r := registrar_toque(p_cliente, p_caixa, p_via, p_agora);
  if r->>'status' in ('carimbado','cartela_completa','cadastro_hoje') then
    update visitas set atendente_id = p_atendente
     where cliente_id = p_cliente and dia = (select dia from _local(p_agora));
  end if;
  insert into toques(cliente_id, caixa_id, via, status, atendente_id) values (p_cliente, p_caixa, p_via, r->>'status', p_atendente);
  return r;
end $function$;
