# DevLinks Pro

Uma plataforma **Full-Stack multi-usuário** de agregador de links (estilo Linktree) com visual glassmorphism, modo claro/escuro, painel administrativo com pré-visualização ao vivo, recuperação de senha por e-mail, painel de moderação e **meta tags Open Graph dinâmicas por perfil**.

🔗 **Demo ao vivo:** https://links.sacrazin.workers.dev  
👤 **Perfil de exemplo:** https://links.sacrazin.workers.dev/@sacrazin

## Recursos

- **Página inicial (`/`)**:
  - Landing page com campo interativo para garantir seu `/@usuário`, mockup responsivo sincronizado com o tema e menu de conta (`@usuário ▾`) quando logado.
- **Páginas públicas por usuário (`/@usuário`)**:
  - Avatar circular (upload otimizado ou URL externa), nome de exibição, `@usuário`, bio e alternância entre **Modo Escuro** e **Modo Claro**.
  - Links estilizados com glassmorphism, ícones/emojis e subtítulos opcionais.
  - Barra de ícones de plataformas (Discord, Instagram, YouTube, GitHub, Steam, Roblox, X, LinkedIn, TikTok, Twitch, Spotify, WhatsApp, E-mail e Website).
  - **Meta tags Open Graph dinâmicas** (`og:title`, `og:description`, `og:image`, `og:url`, `twitter:card`, `theme-color`) geradas por perfil para exibir embeds bonitos no Discord e redes sociais.
- **Sistema de contas e segurança (`/admin`)**:
  - Cadastro com `@usuário` único (com proteção de nomes reservados), e-mail e senha (mín. 6 caracteres).
  - Login com **e-mail, `@usuário` ou `usuário` sem `@`**, sessões em cookies `HttpOnly` + `Secure` + `SameSite=Lax` e rate limiting.
  - **Recuperação de senha por e-mail** com token criptográfico de uso único (hash SHA-256, expiração em 30 min e revogação automática de sessões antigas), compatível com **Brevo** e **Resend** (ou simulação local em desenvolvimento).
- **DevLinks Studio (`/admin`)**:
  - **Pré-visualização ao vivo** em moldura de celular (modos escuro e claro).
  - **Upload de avatar** com drag-and-drop e otimização automática no navegador.
  - **CRUD completo de links e plataformas** com reordenação por **arrastar e soltar (drag-and-drop)** ou botões ↑/↓, e opção de ocultar/exibir sem apagar.
  - **Exportar e restaurar backup em JSON** isolado por conta.
- **Painel de Moderação (exclusivo para conta `owner`)**:
  - Estatísticas gerais (contas, links e plataformas), busca de contas, inspeção rápida (`/@usuário ↗`), exclusão em cascata e botão para pausar/reativar novos cadastros públicos.

## Arquitetura & Banco de Dados

- **Produção (Cloudflare Workers + D1):** roda na edge com `src/worker.js`, banco SQLite gerenciado (**Cloudflare D1**) e tabela `uploads` servindo avatares em `/uploads/...` com cache imutável.
- **Desenvolvimento local (Node.js):** servidor Express em `src/server.js` usando `node:sqlite` (`data/devlinks-multi.db`).

## Como rodar localmente

Requisitos: **Node.js 22.5+**.

```bash
npm install
cp .env.example .env
```

### Modo Node.js (Express + SQLite local)
```bash
npm start
```
Acesse `http://localhost:3000`.

### Modo Cloudflare Workers (igual à produção)
```bash
npm run cf:dev
```
Acesse `http://localhost:8787`.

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
3. Cole o `database_id` retornado no seu `wrangler.jsonc`, configure `EMAIL_FROM_NAME` / `EMAIL_FROM_ADDRESS` em `vars` e suba sua chave de e-mail como segredo:
   ```bash
   npx wrangler secret put BREVO_API_KEY
   ```
4. Faça o deploy:
   ```bash
   npm run cf:deploy
   ```
