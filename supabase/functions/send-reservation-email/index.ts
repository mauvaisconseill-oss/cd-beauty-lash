import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

function jsonResponse(body: Record<string, string>, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}

function escapeHtml(value: string) {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  };
  return value.replace(/[&<>"']/g, character => entities[character]);
}

function formatDateFr(value: string) {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("fr-FR", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC"
    });
}

Deno.serve(async request => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Méthode non autorisée." }, 405);
  }

  const authorization = request.headers.get("Authorization");
  if (!authorization) {
    return jsonResponse({ error: "Connecte-toi à l’espace admin avant l’envoi." }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !supabaseKey) {
    console.error("Configuration Supabase manquante pour la fonction d’e-mail.");
    return jsonResponse({ error: "La fonction d’e-mail n’est pas encore configurée." }, 500);
  }

  const supabase = createClient(supabaseUrl, supabaseKey, {
    global: { headers: { Authorization: authorization } }
  });
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return jsonResponse({ error: "Ta session admin a expiré. Reconnecte-toi puis réessaie." }, 401);
  }

  let payload: {
    reservationId?: unknown;
    statut?: unknown;
  };
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: "La demande d’envoi est invalide." }, 400);
  }

  if (!payload || typeof payload !== "object") {
    return jsonResponse({ error: "La demande d’envoi est invalide." }, 400);
  }
  const reservationId = payload.reservationId;
  const statut = payload.statut;
  if (
    (typeof reservationId !== "string" && typeof reservationId !== "number") ||
    (typeof reservationId === "string" && !reservationId.trim()) ||
    (typeof reservationId === "number" && !Number.isFinite(reservationId)) ||
    (statut !== "accepté" && statut !== "refusé")
  ) {
    return jsonResponse({ error: "Les informations du rendez-vous sont incomplètes." }, 400);
  }

  const { data: reservation, error: reservationError } = await supabase
    .from("reservations")
    .select("nom, email, date_rdv, heure_rdv, prestation")
    .eq("id", reservationId)
    .single();
  if (reservationError || !reservation) {
    console.error("La réservation n’est pas accessible pour l’envoi.", reservationError);
    return jsonResponse({ error: "Réservation introuvable ou accès refusé." }, 403);
  }

  const { nom, email, date_rdv, heure_rdv, prestation } = reservation;
  if (
    typeof nom !== "string" || typeof email !== "string" ||
    typeof date_rdv !== "string" || typeof heure_rdv !== "string" ||
    typeof prestation !== "string" || !email.trim() ||
    email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    return jsonResponse({ error: "L’adresse e-mail ou les informations du rendez-vous sont invalides." }, 400);
  }

  const resendApiKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("EMAIL_FROM");
  if (!resendApiKey || !from) {
    console.error("Secrets RESEND_API_KEY ou EMAIL_FROM manquants.");
    return jsonResponse({ error: "Resend n’est pas encore configuré. Vérifie les secrets de la fonction." }, 500);
  }

  const accepted = statut === "accepté";
  const subject = accepted
    ? "Votre rendez-vous est confirmé chez CD Beauty Lash"
    : "Concernant votre demande de rendez-vous chez CD Beauty Lash";
  const safeName = escapeHtml(nom.trim());
  const safePrestation = escapeHtml(prestation);
  const safeDate = escapeHtml(formatDateFr(date_rdv));
  const safeTime = escapeHtml(heure_rdv);
  const appointmentDetails = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:#fbf8f4;border:1px solid #eee5da;border-radius:12px">
<tr><td style="padding:14px 16px;border-bottom:1px solid #eee5da;color:#746d72;font-size:12px;letter-spacing:1px;text-transform:uppercase">Prestation</td><td align="right" style="padding:14px 16px;border-bottom:1px solid #eee5da;color:#29252a;font-size:14px;font-weight:600">${safePrestation}</td></tr>
<tr><td style="padding:14px 16px;border-bottom:1px solid #eee5da;color:#746d72;font-size:12px;letter-spacing:1px;text-transform:uppercase">Date</td><td align="right" style="padding:14px 16px;border-bottom:1px solid #eee5da;color:#29252a;font-size:14px;font-weight:600">${safeDate}</td></tr>
<tr><td style="padding:14px 16px;color:#746d72;font-size:12px;letter-spacing:1px;text-transform:uppercase">Heure</td><td align="right" style="padding:14px 16px;color:#29252a;font-size:14px;font-weight:600">${safeTime}</td></tr>
</table>`;
  const visitDetails = accepted
    ? `<tr><td style="padding:4px 28px 22px;background:#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:#f8f3ec;border-radius:12px">
<tr><td style="padding:18px 20px;color:#80552f;font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase">Votre rendez-vous</td></tr>
<tr><td style="padding:0 20px 18px;color:#29252a;font-size:14px;line-height:1.7"><strong>Adresse</strong><br>5 Square Georges Bizet<br>Rosny-sous-Bois 93110<br>7ᵉ étage, niveau 0, porte 703</td></tr>
</table>
</td></tr>
<tr><td style="padding:0 28px 24px;background:#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:#fff8ed;border-left:3px solid #b9824d">
<tr><td style="padding:17px 18px;color:#51483f;font-size:14px;line-height:1.7"><strong style="color:#80552f">Avant votre rendez-vous</strong><br>Merci de venir démaquillée, avec les cils propres et sans maquillage. Le solde de la prestation sera à régler en espèces après la séance. Merci de vous présenter seule à votre rendez-vous.</td></tr>
</table>
</td></tr>`
    : "";
  const intro = accepted
    ? "✨ Nous avons le plaisir de confirmer votre rendez-vous. Nous avons hâte de vous accueillir."
    : "Nous vous remercions pour votre demande. Malheureusement, nous ne sommes pas en mesure de confirmer ce créneau.";
  const nextStep = accepted
    ? "Retrouvez ci-dessous les informations utiles pour votre venue."
    : "Nous vous invitons à choisir un autre créneau disponible sur notre site. Pour toute question, écrivez-nous sur Instagram.";
  const html = `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f5f0e9;font-family:Arial,Helvetica,sans-serif;color:#29252a">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${accepted ? "Votre rendez-vous CD Beauty Lash est confirmé." : "Une mise à jour concernant votre demande CD Beauty Lash."}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:#f5f0e9">
<tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;border-collapse:separate;border-spacing:0;background:#ffffff;border-radius:16px;overflow:hidden">
<tr><td align="center" style="padding:28px 24px;background:#80552f;color:#ffffff">
<div style="font-family:Georgia,'Times New Roman',serif;font-size:25px;font-weight:700;letter-spacing:2px">CD BEAUTY LASH</div>
<div style="margin-top:7px;color:#f4e8d9;font-size:11px;letter-spacing:2px;text-transform:uppercase">La beauté du regard</div>
</td></tr>
<tr><td style="padding:30px 28px 14px;background:#ffffff">
<p style="margin:0 0 12px;color:#746d72;font-size:15px">Bonjour ${safeName},</p>
<h1 style="margin:0 0 14px;color:#29252a;font-family:Georgia,'Times New Roman',serif;font-size:26px;line-height:1.25">${accepted ? "Votre rendez-vous est confirmé" : "Concernant votre demande"}</h1>
<p style="margin:0 0 10px;color:#51483f;font-size:15px;line-height:1.7">${intro}</p>
<p style="margin:0;color:#746d72;font-size:14px;line-height:1.7">${nextStep}</p>
</td></tr>
<tr><td style="padding:16px 28px 22px;background:#ffffff">${appointmentDetails}</td></tr>
${visitDetails}
<tr><td style="padding:8px 28px 28px;background:#ffffff;color:#51483f;font-size:14px;line-height:1.7">
<p style="margin:0 0 14px">${accepted ? "Une question ?" : "Besoin d’aide pour choisir un autre créneau ?"}</p>
<a href="https://instagram.com/cdbeautylash" style="display:inline-block;padding:11px 18px;border-radius:7px;background:#80552f;color:#ffffff;font-size:13px;font-weight:700;text-decoration:none">Instagram · @cdbeautylash</a>
</td></tr>
<tr><td align="center" style="padding:20px 24px;background:#fbf8f4;color:#746d72;font-size:12px;line-height:1.6">
À très bientôt,<br><strong style="color:#80552f">CD Beauty Lash</strong><br>
<a href="https://instagram.com/cdbeautylash" style="color:#80552f;text-decoration:underline">instagram.com/cdbeautylash</a>
</td></tr>
</table>
</td></tr>
</table>
</body></html>`;
  const text = accepted
    ? `Bonjour ${nom.trim()},\n\nVotre rendez-vous est confirmé chez CD Beauty Lash.\nPrestation : ${prestation}\nDate : ${formatDateFr(date_rdv)}\nHeure : ${heure_rdv}\n\nAdresse : 5 Square Georges Bizet, Rosny-sous-Bois 93110\n7e étage, niveau 0, porte 703\n\nMerci de venir démaquillée, avec les cils propres et sans maquillage. Le solde est à régler en espèces après la séance. Merci de vous présenter seule.\n\nInstagram : https://instagram.com/cdbeautylash\n\nÀ très bientôt,\nCD Beauty Lash`
    : `Bonjour ${nom.trim()},\n\nNous vous remercions pour votre demande de rendez-vous chez CD Beauty Lash.\n\nNous ne sommes malheureusement pas en mesure de confirmer ce créneau.\nPrestation : ${prestation}\nDate demandée : ${formatDateFr(date_rdv)}\nHeure demandée : ${heure_rdv}\n\nNous vous invitons à choisir un autre créneau disponible sur notre site. Pour toute question, contactez-nous sur Instagram : https://instagram.com/cdbeautylash\n\nÀ bientôt,\nCD Beauty Lash`;

  const resendResponse = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${resendApiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ from, to: [email.trim()], subject, text, html })
  });
  if (!resendResponse.ok) {
    const responseBody = await resendResponse.json().catch(() => null);
    const resendMessage = responseBody && typeof responseBody.message === "string"
      ? responseBody.message
      : `Resend a refusé l’envoi (erreur ${resendResponse.status}).`;
    console.error("Échec d’envoi Resend.", resendResponse.status, resendMessage);
    return jsonResponse({ error: resendMessage }, 502);
  }

  return jsonResponse({ status: "sent" }, 200);
});
