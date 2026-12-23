# Cartão Schmitt (fidelidade) — mapa para o Claude

Site do cartão fidelidade (GitHub Pages, repositório **público**) + Supabase (projeto próprio, organização gratuita). Este arquivo é público: nunca colocar chave, senha ou dado de cliente aqui.

## Regras que não podem quebrar
- **Não desconfigurar o que já funciona.** O programa está no ar com clientes.
- Regras do programa ficam no banco (funções/RPC), não no navegador: 12 carimbos = 1 almoço grátis; 2 carimbos no cadastro (só na primeira cartela); prêmio só de segunda a quinta; aniversário de 3 dias antes a 3 depois, 1 vez por ano.
- Almoço grátis abate o prato do próprio cliente até o valor do buffet livre; não vale para marmita.
- Aviso de "sumido" só sai com aprovação do Rodinei. Pedido de avaliação no Google: sem selo em troca e sem insistir.
- Toda mudança de banco vira arquivo em `supabase/migrations/` com RLS ligado.

## Como trabalhar
- Pegue o pedido inteiro e vá até o fim. Antes de começar, escreva em até 5 linhas o que vai fazer e o **"pronto quando"**: de 2 a 5 itens que dá para conferir. Se o pedido não trouxer, defina você e siga, sem esperar resposta.
- Dúvida que dá para desfazer depois: escolha a opção que menos muda o que já existe, anote e continue. Junte as dúvidas no fim, numa lista só.
- **Pare e pergunte só antes de** (se o pedido já mandar fazer, é só fazer): mandar aviso de verdade para cliente, mudar regra do programa (carimbos, prêmio, aniversário), apagar dados ou mudar a estrutura do banco no ar.
- Faça o que foi pedido. Se notar outra coisa que vale fazer, liste no fim e não mexa.
- Publique uma vez, com tudo pronto, e não a cada pedaço. Correção vai direto. Tela nova ou visual novo: mostre um print de tudo pronto e publique depois do "pode publicar".
- `git pull` ao começar e antes de publicar: outras conversas mexem neste mesmo código.
- Avise em uma frase quando começar uma parte grande, mudar de plano ou rodar algo demorado.
- No fim, diga o que ficou pronto, o que não deu para conferir e o que falta. Nunca chame de pronto o que não foi conferido.

## Quanto conferir
- Teste do que mudou: uma vez. Conferência completa: uma vez, no fim. Se falhar, corrija e rode de novo só o que falhou.
- Não meça velocidade, não compare versão antiga com nova e não repita teste que já passou, a não ser que o Rodinei peça.
- Texto, cor e layout: um print no tamanho do celular (e um no computador, se a tela for usada lá). No máximo duas rodadas de ajuste.
- Carimbo, prêmio, aviso ao cliente, banco e login: aqui confira o quanto precisar, com exemplo real e total esperado.
- Depois de publicar, confirme uma vez que entrou no ar.
- Conferir carimbo e prêmio com um cliente de teste, nunca com cliente real.
- Antes de publicar a função `api`, compare com a que está no ar: a versão no ar pode estar mais nova que a do repositório.

## Onde fica cada coisa
- `index.html` — cadastro e cartão do cliente. `caixa.html` — tela do caixa (PIN). `painel.html` — painel do gerente. `toque.html` — totem NFC.
- `supabase/functions/api/index.ts` — todas as rotas (cliente, caixa, admin, Apple Wallet, restaurante).
- `wallet/` — imagens do cartão nas carteiras. `config.js` — endereço da API.

## Pendência conhecida
- O sistema do restaurante chama `/mapa/whats` ("sentimos sua falta"), que não está neste código. Conferir o que está no ar e trazer para cá.
