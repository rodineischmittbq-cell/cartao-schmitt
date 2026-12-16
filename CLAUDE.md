# Cartão Schmitt (fidelidade) — mapa para o Claude

Site do cartão fidelidade (GitHub Pages, repositório **público**) + Supabase (projeto próprio, organização gratuita). Este arquivo é público: nunca colocar chave, senha ou dado de cliente aqui.

## Regras que não podem quebrar
- **Não desconfigurar o que já funciona.** O programa está no ar com clientes.
- Regras do programa ficam no banco (funções/RPC), não no navegador: 12 carimbos = 1 almoço grátis; 2 carimbos no cadastro (só na primeira cartela); prêmio só de segunda a quinta; aniversário de 3 dias antes a 3 depois, 1 vez por ano.
- Almoço grátis abate o prato do próprio cliente até o valor do buffet livre; não vale para marmita.
- Aviso de "sumido" só sai com aprovação do Rodinei. Pedido de avaliação no Google: sem selo em troca e sem insistir.
- Toda mudança de banco vira arquivo em `supabase/migrations/` com RLS ligado.

## Onde fica cada coisa
- `index.html` — cadastro e cartão do cliente. `caixa.html` — tela do caixa (PIN). `painel.html` — painel do gerente. `toque.html` — totem NFC.
- `supabase/functions/api/index.ts` — todas as rotas (cliente, caixa, admin, Apple Wallet, restaurante).
- `wallet/` — imagens do cartão nas carteiras. `config.js` — endereço da API.

## Pendência conhecida
- O sistema do restaurante chama `/mapa/whats` ("sentimos sua falta"), que não está neste código. Conferir o que está no ar e trazer para cá.
