// Pluggable transactional email sender for password recovery.
// Supports Resend (RESEND_API_KEY), Brevo (BREVO_API_KEY), or local dev preview mode.

export async function sendPasswordResetEmail({ to, username, resetUrl, expiresMinutes = 30 }) {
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

  const resendKey = process.env.RESEND_API_KEY?.trim();
  const brevoKey = process.env.BREVO_API_KEY?.trim();
  const fromEmail = process.env.EMAIL_FROM?.trim() || 'DevLinks Pro <onboarding@resend.dev>';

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
      throw new Error(`Falha ao enviar e-mail via Resend (${res.status}): ${detail}`);
    }
    return { delivered: true, provider: 'resend' };
  }

  if (brevoKey) {
    const senderEmail = process.env.EMAIL_FROM_ADDRESS?.trim() || fromEmail;
    const senderName = process.env.EMAIL_FROM_NAME?.trim() || 'DevLinks Pro';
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
      throw new Error(`Falha ao enviar e-mail via Brevo (${res.status}): ${detail}`);
    }
    return { delivered: true, provider: 'brevo' };
  }

  // Local dev preview fallback (no email API key configured)
  console.log('\n📧 [MODO PROTÓTIPO LOCAL - E-MAIL DE RECUPERAÇÃO]');
  console.log(`   Para: ${to} (@${username})`);
  console.log(`   Link: ${resetUrl}`);
  console.log(`   Expira em: ${expiresMinutes} minutos\n`);

  return {
    delivered: false,
    provider: 'dev-preview',
    previewUrl: resetUrl,
  };
}
