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
    ? "Ton rendez-vous est confirmé — CD Beauty Lash"
    : "Mise à jour de ta demande — CD Beauty Lash";
  const htmlTemplate = accepted
    ? `<div style="font-family: system-ui, sans-serif, Arial; font-size: 16px;">
<p>Bonjour {{nom}},</p>
<p>✨ Nous avons le plaisir de vous confirmer votre rendez-vous chez <strong>CD Beauty Lash</strong>.</p>
<p>📅 <strong>Date :</strong> {{date}}<br>⏰ <strong>Heure :</strong> {{heure}}</p>
<p>📍 <strong>Adresse du rendez-vous :</strong><br>5 Square Georges Bizet, Rosny-sous-Bois 93110</p>
<p>7ᵉ étage niveau 0, porte 703</p>
<p>Merci de venir démaquillée, avec les cils propres et sans maquillage, afin de garantir un meilleur résultat. Le solde de la prestation sera à régler en espèces après la séance.</p>
<p><em>Merci de vous présenter seule à votre rendez-vous. Merci de votre compréhension.</em></p>
<p>📱 @cdbeautylash<br><a href="https://instagram.com/cdbeautylash">https://instagram.com/cdbeautylash</a></p>
<p>Nous avons hâte de vous accueillir 💕</p>
<p>À très bientôt,</p>
<p><strong>CD Beauty Lash</strong></p>
</div>`
    : `<div style="font-family: system-ui, sans-serif, Arial; font-size: 16px;"><br>
<p>Bonjour {{nom}},</p>
<p>Nous vous remercions pour votre demande de rendez-vous chez CD Beauty Lash.</p>
<p>Malheureusement, nous ne sommes pas en mesure de confirmer votre réservation pour le moment.</p>
<p>Nous vous invitons à sélectionner un autre créneau disponible directement sur notre site.</p>
<p>Pour toute question, vous pouvez nous contacter sur Instagram :<br>@cdbeautylash</p>
<p>Nous vous remercions de votre compréhension et espérons vous accueillir prochainement.</p>
<p>À bientôt,</p>
<p>CD Beauty Lash 💕</p>
</div>`;
  const html = htmlTemplate
    .replaceAll("{{nom}}", escapeHtml(nom.trim()))
    .replaceAll("{{date}}", escapeHtml(date_rdv))
    .replaceAll("{{heure}}", escapeHtml(heure_rdv));
  const text = accepted
    ? `Bonjour ${nom.trim()},\n\nNous avons le plaisir de vous confirmer votre rendez-vous chez CD Beauty Lash.\nDate : ${date_rdv}\nHeure : ${heure_rdv}\n\nAdresse : 5 Square Georges Bizet, Rosny-sous-Bois 93110\n7e étage, niveau 0, porte 703\n\nMerci de venir démaquillée, avec les cils propres et sans maquillage. Le solde est à régler en espèces après la séance. Merci de vous présenter seule.\n\nInstagram : https://instagram.com/cdbeautylash\n\nNous avons hâte de vous accueillir !\nCD Beauty Lash`
    : `Bonjour ${nom.trim()},\n\nNous vous remercions pour votre demande de rendez-vous chez CD Beauty Lash.\n\nMalheureusement, nous ne sommes pas en mesure de confirmer votre réservation pour le moment. Nous vous invitons à sélectionner un autre créneau disponible directement sur notre site.\n\nPour toute question, contactez-nous sur Instagram : @cdbeautylash\n\nNous vous remercions de votre compréhension et espérons vous accueillir prochainement.\n\nÀ bientôt,\nCD Beauty Lash`;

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
