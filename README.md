# DevLinks Pro

Um agregador de links moderno inspirado no **DevLinks** (com modo claro/escuro e visual glassmorphism), evoluído para um app **Full-Stack com painel administrativo**, **banco de dados SQLite / Cloudflare D1**, **upload de foto de perfil** e **meta tags Open Graph dinâmicas** — sem precisar mexer em HTML nem fazer commit a cada alteração.

🔗 **Demo ao vivo:** https://links.sacrazin.workers.dev

## Recursos

- **Página pública (`/`)**:
  - Avatar circular (com upload ou URL externa), nome de exibição, `@usuário` e bio.
  - Alternância suave entre **Modo Escuro** e **Modo Claro** (com tema padrão configurável).
  - Links estilizados com glassmorphism, ícones/emojis e subtítulos opcionais.
  - Barra de ícones de plataformas (Discord, Instagram, YouTube, GitHub, Steam, Roblox, X, LinkedIn, TikTok, Twitch, Spotify, WhatsApp, E-mail e Website).
  - **Meta tags Open Graph dinâmicas** (`og:title`, `og:description`, `og:image`, `og:url`, `twitter:card`, `theme-color`) para exibir um card/embed bonito no Discord e redes sociais, atualizado automaticamente conforme você edita o perfil no `/admin`.
- **Painel administrativo (`/admin`)**:
  - Protegido por senha (configurada na primeira abertura pela própria interface ou via `ADMIN_PASSWORD`).
  - **Pré-visualização ao vivo** em moldura de celular enquanto você edita (nos modos escuro e claro).
  - **Upload de foto de perfil** com drag-and-drop e otimização automática no navegador (JPG, PNG, WEBP, GIF) ou URL externa.
  - **CRUD completo de links e redes sociais** com reordenação por **arrastar e soltar (drag-and-drop)** ou botões ↑/↓, e opção de ocultar/exibir sem apagar.
  - **Exportar e restaurar backup em JSON**.
- **Banco de dados real**:
  - Na nuvem (**Cloudflare Workers**): usa **Cloudflare D1** (SQLite gerenciado) + tabela `uploads` para servir o avatar em `/uploads/...`.
  - Localmente (**Node.js**): usa o módulo nativo `node:sqlite`, salvando em `data/devlinks.db`.

## Como rodar localmente

Requisitos: **Node.js 22.5+**.

### Modo Cloudflare Workers (recomendado — igual à produção)
```bash
npm install
npm run cf:dev
```

### Modo Node.js (Express + SQLite local)
```bash
npm install
npm start
```

Depois acesse:
- Página pública: `http://localhost:8787` (Cloudflare) ou `http://localhost:3000` (Node)
- Painel admin: `/admin` (na primeira visita, você criará sua senha de acesso)

## Como publicar na Cloudflare (Grátis, sem cartão)

1. Copie o arquivo de exemplo da Cloudflare:
   ```bash
   cp wrangler.example.jsonc wrangler.jsonc
   ```
2. Faça login na sua conta Cloudflare e crie seu banco D1:
   ```bash
   npx wrangler login
   npx wrangler d1 create devlinks-pro-db
   ```
3. Cole o `database_id` retornado no seu `wrangler.jsonc` e faça o deploy:
   ```bash
   npm run cf:deploy
   ```
4. *(Opcional)* Se quiser pré-definir a senha do painel como segredo:
   ```bash
   npx wrangler secret put ADMIN_PASSWORD
   ```
