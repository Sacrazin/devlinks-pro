# DevLinks Pro

Um agregador de links moderno inspirado no **DevLinks** (com modo claro/escuro e visual glassmorphism), evoluído para um app **Full-Stack com painel administrativo**, **banco de dados SQLite** e **upload de foto de perfil** — sem precisar mexer em HTML nem fazer commit a cada alteração.

## Recursos

- **Página pública (`/`)**:
  - Avatar circular (com upload ou URL externa), nome de exibição, `@usuário` e bio.
  - Alternância suave entre **Modo Escuro** e **Modo Claro** (com tema padrão configurável).
  - Links estilizados com glassmorphism, ícones/emojis e subtítulos opcionais.
  - Barra de ícones de redes sociais (Discord, Instagram, YouTube, GitHub, Steam, X, LinkedIn, TikTok, Twitch, Spotify, WhatsApp, E-mail e Website).
- **Painel administrativo (`/admin`)**:
  - Protegido por senha (configurada na primeira abertura pela própria interface ou via `ADMIN_PASSWORD` no `.env`).
  - **Pré-visualização ao vivo** em moldura de celular enquanto você edita (nos modos escuro e claro).
  - **Upload de foto de perfil** com drag-and-drop (JPG, PNG, WEBP, GIF até 5 MB) ou URL externa.
  - **CRUD completo de links e redes sociais** com reordenação por **arrastar e soltar (drag-and-drop)** ou botões ↑/↓, e opção de ocultar/exibir sem apagar.
  - **Exportar e restaurar backup em JSON**.
- **Banco de dados real**: usa o módulo nativo `node:sqlite` do Node.js (zero compilação nativa), salvando tudo em `data/devlinks.db`.

## Como rodar localmente

Requisitos: **Node.js 22.5+** (testado no Node 24).

```bash
npm install
npm start
```

Depois acesse:
- Página pública: `http://localhost:3000`
- Painel admin: `http://localhost:3000/admin` (na primeira visita, você criará sua senha de acesso)

Para desenvolvimento com recarregamento automático:
```bash
npm run dev
```

## Como hospedar (Render / Railway / Fly.io)

1. Suba o projeto para um repositório no GitHub.
2. Crie um serviço Web Node.js apontando para `npm install` e `npm start`.
3. **(Importante para persistência)** Anexe um **Persistent Disk / Volume** (ex.: `/var/data`) e configure as variáveis de ambiente:
   - `DATA_DIR=/var/data/db`
   - `UPLOADS_DIR=/var/data/uploads`
   - `ADMIN_PASSWORD=sua-senha-forte` *(opcional — se não definir, você cria na tela `/admin` no primeiro acesso)*
