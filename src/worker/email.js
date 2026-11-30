// Pluggable transactional email sender for Cloudflare Workers.
// Supports Brevo (BREVO_API_KEY) and Resend (RESEND_API_KEY), with local dev preview fallback.

export async function sendPasswordResetEmail(env, { to, username, resetUrl, expiresMinutes = 30 }) {
  const subject = 'Recuperação de senha • DevLinks Pro';
  const html = `
    <div style="font-family: system-ui, -apple-system, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; color: #18181b;">
      <h2 style="margin: 0 0 12px;">Redefinir sua senha</h2>
      <p>Olá <strong>@${username}</strong>,</p>
      <p>Recebemos um pedido para redefinir a senha da sua conta no <strong>DevLinks Pro</strong>.</p>
      <p style="margin: 24px 0;">
        <a href="${resetUrl}" style="display: inline-block; padding: 12px 22px; background: #7c3aed; color: #ffffff; text-decoration: none; border-radius: 10px; font-weight: 600;">
          Criar nova senha
        </a>
      </p>
      <p style="font-size: 14px; color: #52525b;">
        Este link expira em ${expiresMinutes} minutos e só pode ser usado uma vez.<br />
        Se você não solicitou isso, pode ignorar este e-mail com segurança.
      </p>
    </div>
  `;

  const resendKey = String(env?.RESEND_API_KEY ?? '').trim();
  const brevoKey = String(env?.BREVO_API_KEY ?? '').trim();
  const fromEmail = String(env?.EMAIL_FROM ?? '').trim() || 'DevLinks Pro <onboarding@resend.dev>';

  if (resendKey) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from: fromEmail, to: [to], subject, html }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Resend API error (${res.status}): ${detail}`);
    }
    return { delivered: true, provider: 'resend' };
  }

  if (brevoKey) {
    const senderEmail = String(env?.EMAIL_FROM_ADDRESS ?? '').trim() || fromEmail;
    const senderName = String(env?.EMAIL_FROM_NAME ?? '').trim() || 'DevLinks Pro';
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': brevoKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: to }],
        subject,
        htmlContent: html,
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Brevo API error (${res.status}): ${detail}`);
    }
    return { delivered: true, provider: 'brevo' };
  }

  return {
    delivered: false,
    provider: 'dev-preview',
    previewUrl: resetUrl,
  };
}
