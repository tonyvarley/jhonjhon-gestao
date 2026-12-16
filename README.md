# Gestão — JHONJHON DUZCORTE

App de gestão da barbearia, separado do site público — no mesmo modelo da
VoxelLab (catálogo público de um lado, gestão com login do outro).

- **Site público (clientes):** https://tonyvarley.github.io/jhonjhon-duzcorte/
- **Gestão (só o dono):** https://tonyvarley.github.io/jhonjhon-gestao/ *(depois de publicar, passo abaixo)*

Os dois leem e escrevem no mesmo banco (Supabase, tabelas `barbearia_*`,
separadas da VoxelLab por travas de papel). O que o cliente agenda no site
aparece aqui; o que o dono muda aqui (preço, foto, domingo liberado) vale
no site na hora.

## O que tem na gestão

- **Login só do dono** — e-mail/senha do Jhon Jhon no Supabase Auth.
  Login sem o papel `barbearia` (ex.: o da VoxelLab) é recusado com aviso.
  A sessão fica salva no aparelho e se renova sozinha; botão **Sair** em
  todas as abas.
- **Agenda** — filtro Hoje / Amanhã / Próximos dias, cliente, WhatsApp,
  serviço e preço; **Concluir**, **Cancelar**, **bloquear horário** manual
  e o botão dourado **Lembrar no WhatsApp** (mensagem de confirmação já
  escrita, é só enviar).
- **Serviços e fotos** — preço, duração, aparece/não aparece no site e foto
  de cada um dos 11 serviços.
- **Fotos do site** — as 3 capas das seções + a foto do barbeiro.
- **Dias especiais** — liberar um domingo (grade de sábado), fechar um dia
  de folga e voltar ao normal, nos próximos 20 dias.
- **Relatório** — mês atual (com seletor de mês): concluídos, agendados,
  faturamento **estimado** (soma dos preços dos concluídos na agenda),
  serviço mais pedido e dia mais cheio.

Dá pra **adicionar à tela inicial** do celular (menu do navegador →
"Adicionar à tela inicial"): abre como app, com a logo da barbearia.

## Como publicar (Tony, uma vez só)

1. No GitHub, **New repository** com o nome exato: `jhonjhon-gestao`
   (público, sem README inicial).
2. Dentro do repositório novo: **Add file → Upload files** e sobe **o
   conteúdo desta pasta** (não a pasta em si), mantendo a estrutura:
   - `index.html` e `manifest.webmanifest` na raiz
   - pasta `css/` com `style.css`
   - pasta `js/` com `config.js` e `main.js`
   - pasta `assets/` com `logo.jpg`, `icon-192.png` e `icon-512.png`
   - este `README.md` pode subir junto, sem problema
3. **Settings → Pages** → em *Branch*, escolhe `main` e `/ (root)` → **Save**.
4. Espera 1–2 minutos e abre https://tonyvarley.github.io/jhonjhon-gestao/
   — tem que aparecer a tela de login com a logo.
5. Entra com o login do Jhon Jhon (`jhonjhon@barbeiro.com` + a senha dele)
   e confere se a agenda abre. Pronto: manda esse link pra ele (e só pra
   ele — é a área do dono).

Não precisa rodar SQL nenhum: o banco já está instalado e a gestão usa as
mesmas tabelas do site. A conexão já vem preenchida em `js/config.js`
(mesma chave pública do site; quem protege os dados são as travas do
banco — nunca coloque a chave `service_role`/secret em arquivo nenhum).

## E o painel dentro do site público?

Continua funcionando do mesmo jeito — os dois usam o mesmo banco, então
não quebra nada deixar os dois no ar por enquanto. Quando o Jhon Jhon
estiver usando só a gestão, dá pra tirar o botão "Área do barbeiro" do
site público (ou trocar por um link pra gestão) numa atualização simples
do `index.html` do site. Decisão do Tony, sem pressa.

## Arquivos

```
index.html            tela de login + casca do app
manifest.webmanifest  "adicionar à tela inicial" (ícone da logo)
css/style.css         preto fosco + dourado, mobile-first
js/config.js          conexão com o banco + serviços de reserva
js/main.js            login, agenda, serviços, fotos, dias, relatório
assets/               logo + ícones do app
```

HTML/CSS/JS puro, sem build — igual ao site. Para atualizar no futuro:
mexe no arquivo, sobe de novo no repositório `jhonjhon-gestao` e, se
mexeu em CSS/JS, sobe o número do `?v=` no `index.html` pra fugir do cache.
